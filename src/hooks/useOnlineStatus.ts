import { useCallback, useEffect, useRef, useState } from 'react';
import type { NetworkTier } from '../shared/types';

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

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      refreshTier(true);
    };
    const onOffline = () => {
      setIsOnline(false);
      setNetworkTier('offline');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const conn = readConnectionInfo();
    const onConnChange = () => refreshTier();
    conn?.addEventListener?.('change', onConnChange);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      conn?.removeEventListener?.('change', onConnChange);
    };
  }, [refreshTier]);

  return {
    isOnline,
    networkTier,
    reportLatencySample,
  };
}

export function useOnlineStatus() {
  const { isOnline } = useNetworkAdaptive();
  return isOnline;
}
