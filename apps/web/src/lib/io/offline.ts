/**
 * Service-worker registration and online/offline lifecycle helpers.
 */

export interface OfflineCallbacks {
  onOfflineChange?: (offline: boolean) => void;
  onOfflineReady?: () => void;
  onUpdateAvailable?: (applyUpdate: () => void) => void;
}

export function initOfflineSupport(callbacks: OfflineCallbacks): () => void {
  const updateOnlineStatus = () => {
    callbacks.onOfflineChange?.(!navigator.onLine);
  };

  updateOnlineStatus();
  window.addEventListener('online', updateOnlineStatus);
  window.addEventListener('offline', updateOnlineStatus);

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    const swUrl = `${import.meta.env.BASE_URL}sw.js`;
    void navigator.serviceWorker
      .register(swUrl, { scope: import.meta.env.BASE_URL })
      .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) {
          callbacks.onUpdateAvailable?.(() => {
            reg.waiting?.postMessage({ type: 'SKIP_WAITING' });
          });
        }

        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state !== 'installed') return;
            if (navigator.serviceWorker.controller) {
              callbacks.onUpdateAvailable?.(() => {
                installing.postMessage({ type: 'SKIP_WAITING' });
              });
            } else {
              callbacks.onOfflineReady?.();
            }
          });
        });
      })
      .catch(() => {
        // Service worker registration can be blocked in private browsing; degrade silently.
      });

    const hadController = Boolean(navigator.serviceWorker.controller);
    let refreshing = false;
    const onControllerChange = () => {
      if (!hadController || refreshing) return;
      refreshing = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    return () => {
      window.removeEventListener('online', updateOnlineStatus);
      window.removeEventListener('offline', updateOnlineStatus);
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    };
  }

  return () => {
    window.removeEventListener('online', updateOnlineStatus);
    window.removeEventListener('offline', updateOnlineStatus);
  };
}
