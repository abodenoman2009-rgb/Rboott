import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchJsonWithWarmupRetry } from '../shared/safeCodec';
import type { ConnectionHealthState, NetworkTier } from '../shared/types';

interface NetworkInformationLike extends EventTarget {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
}

function readConnectionInfo(): NetworkInformationLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & {
    connection?: NetworkInformationLike;
    mozConnection?: NetworkInformationLike;
    webkitConnection?: NetworkInformationLike;
  };
  return nav.connection || nav.mozConnection || nav.webkitConnection || null;
}

function computeTier(
  isOnline: boolean,
  conn: NetworkInformationLike | null,
  ewmaRttMs: number | null
): NetworkTier {
  if (!isOnline) return 'offline';
  if (conn?.saveData) return 'slow';
  if (conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '2g') {
    return 'slow';
  }
  if (conn?.effectiveType === '3g' || (conn?.downlink !== undefined && conn.downlink < 1.8)) {
    return 'medium';
  }
  if (ewmaRttMs !== null) {
    if (ewmaRttMs > 2800) return 'slow';
    if (ewmaRttMs > 1250) return 'medium';
  }
  if (conn?.rtt !== undefined) {
    if (conn.rtt > 900) return 'slow';
    if (conn.rtt > 350) return 'medium';
  }
  return 'fast';
}

export function useNetworkAdaptive() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const ewmaLatencyRef = useRef<number | null>(null);
  const [networkTier, setNetworkTier] = useState<NetworkTier>(() =>
    computeTier(
      typeof navigator !== 'undefined' ? navigator.onLine : true,
      readConnectionInfo(),
      null
    )
  );
  const [serverWarming, setServerWarming] = useState(false);
  const [health, setHealth] = useState<ConnectionHealthState>({
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    serverReady: false,
    aiReady: null,
    dbReady: null,
    latencyMs: null,
    reconnecting: false,
    lastCheckedAt: null,
  });

  const refreshTier = useCallback((onlineOverride?: boolean) => {
    const online =
      onlineOverride !== undefined
        ? onlineOverride
        : typeof navigator !== 'undefined'
          ? navigator.onLine
          : true;
    setNetworkTier(computeTier(online, readConnectionInfo(), ewmaLatencyRef.current));
  }, []);

  const reportLatencySample = useCallback(
    (ms: number) => {
      if (!Number.isFinite(ms) || ms <= 0) return;
      ewmaLatencyRef.current =
        ewmaLatencyRef.current === null
          ? ms
          : ewmaLatencyRef.current * 0.65 + ms * 0.35;
      refreshTier();
    },
    [refreshTier]
  );

  const probeHealth = useCallback(
    async (signal?: AbortSignal, maxRetries = 4): Promise<boolean> => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setServerWarming(false);
        setHealth((prev) => ({
          ...prev,
          online: false,
          serverReady: false,
          reconnecting: false,
        }));
        return false;
      }

      const started = performance.now();
      try {
        const probe = await fetchJsonWithWarmupRetry<{
          ok?: boolean;
          hasApiKey?: boolean;
          dbReady?: boolean;
        }>(
          '/api/health',
          {
            method: 'GET',
            timeoutMs: 8_000,
            maxRetries,
            retryDelayMs: 1100,
            onWarmupRetry: () => {
              setServerWarming(true);
              setHealth((prev) => ({ ...prev, reconnecting: true }));
            },
          },
          signal
        );

        const rtt = Math.round(performance.now() - started);
        if (probe.ok && probe.data?.ok) {
          reportLatencySample(rtt);
          setServerWarming(false);
          setHealth({
            online: true,
            serverReady: true,
            aiReady: typeof probe.data.hasApiKey === 'boolean' ? probe.data.hasApiKey : null,
            dbReady: typeof probe.data.dbReady === 'boolean' ? probe.data.dbReady : null,
            latencyMs: rtt,
            reconnecting: false,
            lastCheckedAt: Date.now(),
          });
          return true;
        }
      } catch {
        // Handled below
      }

      setServerWarming(false);
      setHealth((prev) => ({
        ...prev,
        online: typeof navigator !== 'undefined' ? navigator.onLine : true,
        serverReady: false,
        reconnecting: false,
        lastCheckedAt: Date.now(),
      }));
      return false;
    },
    [reportLatencySample]
  );

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      refreshTier(true);
      void probeHealth(undefined, 5);
    };
    const onOffline = () => {
      setIsOnline(false);
      setNetworkTier('offline');
      setServerWarming(false);
      setHealth((prev) => ({
        ...prev,
        online: false,
        serverReady: false,
        reconnecting: false,
      }));
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const conn = readConnectionInfo();
    const onConnChange = () => refreshTier();
    conn?.addEventListener?.('change', onConnChange);

    const ctrl = new AbortController();
    void probeHealth(ctrl.signal, 6);

    const heartbeat = window.setInterval(() => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        navigator.onLine
      ) {
        void probeHealth(undefined, 1);
      }
    }, 45_000);

    return () => {
      ctrl.abort();
      window.clearInterval(heartbeat);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      conn?.removeEventListener?.('change', onConnChange);
    };
  }, [probeHealth, refreshTier]);

  return {
    isOnline,
    networkTier,
    serverWarming,
    setServerWarming,
    health,
    refreshConnectionHealth: () => probeHealth(undefined, 3),
    reportLatencySample,
  };
}

export function useOnlineStatus() {
  const { isOnline } = useNetworkAdaptive();
  return isOnline;
}
