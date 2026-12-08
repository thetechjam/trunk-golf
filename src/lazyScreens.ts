import { lazy, type ComponentType } from 'react';
import { isMissingModuleError, reloadForNewBuild } from './staleBuild';

/**
 * Screens and heavy sheets split out of the initial Home bundle.
 *
 * Offline is unaffected: the service worker precaches every chunk, so a lazy
 * screen loads from the cache with no signal exactly as the main bundle does.
 * `preloadScreens` warms only the likeliest next screen once the first screen
 * is idle (`Play` when an active round exists, otherwise `Setup`), avoiding a
 * blanket 16-chunk download competing with launch and SW install.
 *
 * The exception is a tab left on an old build after another tab took the
 * update: the new worker deletes the old build's files, so a screen not yet
 * loaded is gone. Opening it reloads into the new build (see staleBuild.ts)
 * rather than failing; the promise handed to `lazy` then never settles, and
 * Suspense keeps its fallback until the page goes.
 */
const files = {
  Setup: () => import('./screens/Setup').then((m) => m.Setup),
  Play: () => import('./screens/Play').then((m) => m.Play),
  Results: () => import('./screens/Results').then((m) => m.Results),
  Walkthrough: () => import('./components/Walkthrough').then((m) => m.Walkthrough),
  Stats: () => import('./screens/Stats').then((m) => m.Stats),
  History: () => import('./screens/History').then((m) => m.History),
  LeagueSetup: () => import('./screens/LeagueSetup').then((m) => m.LeagueSetup),
  LeagueStandings: () => import('./screens/LeagueStandings').then((m) => m.LeagueStandings),
  ScrambleSetup: () => import('./screens/ScrambleSetup').then((m) => m.ScrambleSetup),
  TripScreen: () => import('./screens/TripScreen').then((m) => m.TripScreen),
  Arrival: () => import('./screens/Arrival').then((m) => m.Arrival),
  ArrivingCourse: () => import('./screens/ArrivingCourse').then((m) => m.ArrivingCourse),
  ArrivingLeague: () => import('./screens/ArrivingLeague').then((m) => m.ArrivingLeague),
  ShareSheet: () => import('./components/ShareSheet').then((m) => m.ShareSheet),
  SendRound: () => import('./components/SendRound').then((m) => m.SendRound),
  LiveRoomSheet: () => import('./components/LiveRoomSheet').then((m) => m.LiveRoomSheet),
  LiveViewer: () => import('./screens/LiveViewer').then((m) => m.LiveViewer),
  WrappedSheet: () => import('./components/WrappedSheet').then((m) => m.WrappedSheet),
  EventSetup: () => import('./screens/EventSetup').then((m) => m.EventSetup),
  EventBoard: () => import('./screens/EventBoard').then((m) => m.EventBoard),
};

/** A screen or sheet in a file of its own. */
export type ScreenFile = keyof typeof files;

/**
 * Loads a screen's file without showing it, settling with its component. An
 * arriving link loads the screen it opens this way while the link is still in
 * hand: a file gone because a newer build took over is then a link to reload
 * for (see App.tsx), not a screen that reloads after the link has left the
 * address bar. The same file loaded again by the screen comes from the
 * browser's module map.
 */
export function loadScreen(name: ScreenFile): Promise<unknown> {
  return files[name]();
}

/**
 * A lazy screen. A file missing because a newer build took over reloads the
 * page into it; any other failure, and a reload refused (see
 * `reloadForNewBuild`), goes on to the error screen as before.
 */
function screen<P extends object>(load: () => Promise<ComponentType<P>>) {
  return lazy(() =>
    load()
      .then((component) => ({ default: component }))
      .catch((err: unknown) => {
        if (isMissingModuleError(err) && reloadForNewBuild()) {
          return new Promise<never>(() => {});
        }
        throw err;
      })
  );
}

export const Setup = screen(files.Setup);
export const Play = screen(files.Play);
export const Results = screen(files.Results);
export const Walkthrough = screen(files.Walkthrough);
export const Stats = screen(files.Stats);
export const History = screen(files.History);
export const LeagueSetup = screen(files.LeagueSetup);
export const LeagueStandings = screen(files.LeagueStandings);
export const ScrambleSetup = screen(files.ScrambleSetup);
export const TripScreen = screen(files.TripScreen);
export const Arrival = screen(files.Arrival);
export const ArrivingCourse = screen(files.ArrivingCourse);
export const ArrivingLeague = screen(files.ArrivingLeague);
export const ShareSheet = screen(files.ShareSheet);
export const SendRound = screen(files.SendRound);
export const LiveRoomSheet = screen(files.LiveRoomSheet);
export const LiveViewer = screen(files.LiveViewer);

export const WrappedSheet = screen(files.WrappedSheet);
export const EventSetup = screen(files.EventSetup);
export const EventBoard = screen(files.EventBoard);

/**
 * Warms only the likeliest next screen (`Play` when an active round exists,
 * otherwise `Setup`) once the browser is idle. A failure is ignored, a file
 * gone with an old build included — no reload for a screen nobody asked for:
 * the same import runs again when the screen is opened, and that is the one
 * whose failure matters.
 */
export function preloadScreens(hasActiveRound = false): () => void {
  const run = () => {
    const load = hasActiveRound ? files.Play : files.Setup;
    load().catch(() => {});
  };
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 2000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(run, 1200);
  return () => window.clearTimeout(id);
}
