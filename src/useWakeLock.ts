import { useEffect } from 'react';

export const wakeLockSupported =
  typeof navigator !== 'undefined' && 'wakeLock' in navigator;

/**
 * Holds a screen wake lock while `enabled` and the page is visible.
 * The browser silently releases the lock whenever the page hides, so it is
 * re-acquired on visibilitychange back to visible. No-ops where unsupported.
 */
export function useWakeLock(enabled: boolean): void {
  useEffect(() => {
    const supported =
      typeof navigator !== 'undefined' && 'wakeLock' in navigator && !!navigator.wakeLock;
    if (!enabled || !supported) return;

    let sentinel: WakeLockSentinel | null = null;
    let released = false;
    let gen = 0;

    const acquire = async () => {
      if (document.visibilityState !== 'visible') return;
      const myGen = ++gen;
      try {
        const s = await navigator.wakeLock.request('screen');
        // Effect may have cleaned up, a newer request superseded this one,
        // or the page became hidden while the request was in flight.
        if (released || myGen !== gen || document.visibilityState !== 'visible') {
          void s.release();
          return;
        }
        if (sentinel && sentinel !== s) {
          void sentinel.release();
        }
        sentinel = s;
      } catch {
        // request() can reject (e.g. low battery) — scoring works fine without it.
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void acquire();
      } else {
        gen += 1;
        void sentinel?.release();
        sentinel = null;
      }
    };

    void acquire();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      released = true;
      gen += 1;
      document.removeEventListener('visibilitychange', onVisibility);
      void sentinel?.release();
      sentinel = null;
    };
  }, [enabled]);
}
