import { useSyncExternalStore } from 'react';

/**
 * True while an arriving link is laid over the app's screens (ArrivalLayer
 * in App.tsx). The screens stay mounted under it, out of reach, and a few
 * things in them have to know: a sheet must not open over the link, voice
 * dictation must not go on typing, a board need not poll a screen nobody can
 * see. Written by App alone.
 */
let covered = false;
const watchers = new Set<() => void>();

export function setCovered(next: boolean): void {
  if (covered === next) return;
  covered = next;
  watchers.forEach((fn) => fn());
}

const watch = (fn: () => void) => {
  watchers.add(fn);
  return () => {
    watchers.delete(fn);
  };
};

export function useCovered(): boolean {
  return useSyncExternalStore(
    watch,
    () => covered,
    () => false
  );
}
