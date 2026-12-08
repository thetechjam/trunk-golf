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
const loaders = {
  Setup: () => import('./screens/Setup'),
  Play: () => import('./screens/Play'),
  Results: () => import('./screens/Results'),
  Walkthrough: () => import('./components/Walkthrough'),
  Stats: () => import('./screens/Stats'),
  History: () => import('./screens/History'),
  LeagueSetup: () => import('./screens/LeagueSetup'),
  LeagueStandings: () => import('./screens/LeagueStandings'),
  ScrambleSetup: () => import('./screens/ScrambleSetup'),
  TripScreen: () => import('./screens/TripScreen'),
  Arrival: () => import('./screens/Arrival'),
  ArrivingCourse: () => import('./screens/ArrivingCourse'),
  ArrivingLeague: () => import('./screens/ArrivingLeague'),
  ShareSheet: () => import('./components/ShareSheet'),
  SendRound: () => import('./components/SendRound'),
  LiveRoomSheet: () => import('./components/LiveRoomSheet'),
  LiveViewer: () => import('./screens/LiveViewer'),
  WrappedSheet: () => import('./components/WrappedSheet'),
  EventSetup: () => import('./screens/EventSetup'),
  EventBoard: () => import('./screens/EventBoard'),
};

/**
 * A lazy screen. A file missing because a newer build took over reloads the
 * page into it; any other failure, and a reload refused (see
 * `reloadForNewBuild`), goes on to the error screen as before.
 */
function screen<M, P extends object>(
  load: () => Promise<M>,
  pick: (m: M) => ComponentType<P>
) {
  return lazy(() =>
    load()
      .then((m) => ({ default: pick(m) }))
      .catch((err: unknown) => {
        if (isMissingModuleError(err) && reloadForNewBuild()) {
          return new Promise<never>(() => {});
        }
        throw err;
      })
  );
}

export const Setup = screen(loaders.Setup, (m) => m.Setup);
export const Play = screen(loaders.Play, (m) => m.Play);
export const Results = screen(loaders.Results, (m) => m.Results);
export const Walkthrough = screen(loaders.Walkthrough, (m) => m.Walkthrough);
export const Stats = screen(loaders.Stats, (m) => m.Stats);
export const History = screen(loaders.History, (m) => m.History);
export const LeagueSetup = screen(loaders.LeagueSetup, (m) => m.LeagueSetup);
export const LeagueStandings = screen(loaders.LeagueStandings, (m) => m.LeagueStandings);
export const ScrambleSetup = screen(loaders.ScrambleSetup, (m) => m.ScrambleSetup);
export const TripScreen = screen(loaders.TripScreen, (m) => m.TripScreen);
export const Arrival = screen(loaders.Arrival, (m) => m.Arrival);
export const ArrivingCourse = screen(loaders.ArrivingCourse, (m) => m.ArrivingCourse);
export const ArrivingLeague = screen(loaders.ArrivingLeague, (m) => m.ArrivingLeague);
export const ShareSheet = screen(loaders.ShareSheet, (m) => m.ShareSheet);
export const SendRound = screen(loaders.SendRound, (m) => m.SendRound);
export const LiveRoomSheet = screen(loaders.LiveRoomSheet, (m) => m.LiveRoomSheet);
export const LiveViewer = screen(loaders.LiveViewer, (m) => m.LiveViewer);

export const WrappedSheet = screen(loaders.WrappedSheet, (m) => m.WrappedSheet);
export const EventSetup = screen(loaders.EventSetup, (m) => m.EventSetup);
export const EventBoard = screen(loaders.EventBoard, (m) => m.EventBoard);

/**
 * Warms only the likeliest next screen (`Play` when an active round exists,
 * otherwise `Setup`) once the browser is idle. A failure is ignored: the same
 * import runs again when the screen is opened, and that is the one whose
 * failure matters.
 */
export function preloadScreens(hasActiveRound = false): () => void {
  const run = () => {
    const load = hasActiveRound ? loaders.Play : loaders.Setup;
    load().catch(() => {});
  };
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 2000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(run, 1200);
  return () => window.clearTimeout(id);
}
