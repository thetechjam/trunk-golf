/**
 * Everything the build takes from src/site/, in one module.
 *
 * vite.config.ts does not import this: Node would have to load it, and
 * through it every game engine, with Node's resolution rather than Vite's.
 * The site plugin loads it through Vite's module runner instead
 * (`runnerImport`, or the dev server's `ssrLoadModule`), and types what it
 * gets with the `SiteBuild` interface there — which the test beside this
 * file checks against these exports.
 */
export { renderSite, fillCalculatorHtml } from './render';
export { sitemapXml } from './pages';
