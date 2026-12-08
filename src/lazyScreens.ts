import { lazy } from 'react';

/**
 * Screens and heavy sheets split out of the initial Home bundle.
 *
 * Offline is unaffected: the service worker precaches every chunk, so a lazy
 * screen loads from the cache with no signal exactly as the main bundle does.
 * `preloadScreens` warms only the likeliest next screen once the first screen
 * is idle (`Play` when an active round exists, otherwise `Setup`), avoiding a
 * blanket 16-chunk download competing with launch and SW install.
 */
const loaders = {
  Setup: () => import('./screens/Setup'),
  Play: () => import('./screens/Play'),
  Results: () => import('./screens/Results'),
  SettingsSheet: () => import('./components/SettingsSheet'),
  Walkthrough: () => import('./components/Walkthrough'),
  ScanCard: () => import('./components/ScanCard'),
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

export const Setup = lazy(() => loaders.Setup().then((m) => ({ default: m.Setup })));
export const Play = lazy(() => loaders.Play().then((m) => ({ default: m.Play })));
export const Results = lazy(() => loaders.Results().then((m) => ({ default: m.Results })));
export const SettingsSheet = lazy(() =>
  loaders.SettingsSheet().then((m) => ({ default: m.SettingsSheet }))
);
export const Walkthrough = lazy(() =>
  loaders.Walkthrough().then((m) => ({ default: m.Walkthrough }))
);
export const ScanCard = lazy(() => loaders.ScanCard().then((m) => ({ default: m.ScanCard })));
export const Stats = lazy(() => loaders.Stats().then((m) => ({ default: m.Stats })));
export const History = lazy(() => loaders.History().then((m) => ({ default: m.History })));
export const LeagueSetup = lazy(() =>
  loaders.LeagueSetup().then((m) => ({ default: m.LeagueSetup }))
);
export const LeagueStandings = lazy(() =>
  loaders.LeagueStandings().then((m) => ({ default: m.LeagueStandings }))
);
export const ScrambleSetup = lazy(() =>
  loaders.ScrambleSetup().then((m) => ({ default: m.ScrambleSetup }))
);
export const TripScreen = lazy(() => loaders.TripScreen().then((m) => ({ default: m.TripScreen })));
export const Arrival = lazy(() => loaders.Arrival().then((m) => ({ default: m.Arrival })));
export const ArrivingCourse = lazy(() =>
  loaders.ArrivingCourse().then((m) => ({ default: m.ArrivingCourse }))
);
export const ArrivingLeague = lazy(() =>
  loaders.ArrivingLeague().then((m) => ({ default: m.ArrivingLeague }))
);
export const ShareSheet = lazy(() => loaders.ShareSheet().then((m) => ({ default: m.ShareSheet })));
export const SendRound = lazy(() => loaders.SendRound().then((m) => ({ default: m.SendRound })));
export const LiveRoomSheet = lazy(() =>
  loaders.LiveRoomSheet().then((m) => ({ default: m.LiveRoomSheet }))
);
export const LiveViewer = lazy(() =>
  loaders.LiveViewer().then((m) => ({ default: m.LiveViewer }))
);

export const WrappedSheet = lazy(() =>
  loaders.WrappedSheet().then((m) => ({ default: m.WrappedSheet }))
);
export const EventSetup = lazy(() => loaders.EventSetup().then((m) => ({ default: m.EventSetup })));
export const EventBoard = lazy(() => loaders.EventBoard().then((m) => ({ default: m.EventBoard })));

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
