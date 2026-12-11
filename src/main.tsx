import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

// Clean up any stale dev/legacy Service Workers that might intercept API requests or serve outdated HTML
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((registrations) => {
      for (const reg of registrations) {
        const scriptUrl =
          reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
        if (import.meta.env.DEV || scriptUrl.includes('dev-sw')) {
          void reg.unregister();
        }
      }
    })
    .catch(() => {
      // Ignore browser restrictions on SW enumeration
    });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
