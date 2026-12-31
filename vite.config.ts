/// <reference types="vitest/config" />
import { defineConfig, runnerImport, type Plugin, type ViteDevServer } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Read rather than `import pkg from './package.json'`: tsconfig.node.json does
// not enable resolveJsonModule, and import attributes would tie this config to
// a specific Node JSON-parsing mode.
const pkg = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8')
) as { version: string }

/**
 * What the site plugin takes from src/site/build.ts.
 *
 * Typed here rather than imported. Importing src/ into this file would have
 * Node load every game engine with Node's module rules — which the app's
 * extensionless imports do not follow, and Vite warns about on every run —
 * and would put those files under this config's tsconfig too. So the plugin
 * loads the module through Vite instead (below), and src/site/build.test.ts
 * keeps this shape and the module's exports in step.
 */
interface SiteBuild {
  renderSite(opts?: { sideCalcScript?: string }): Map<string, string>
  fillCalculatorHtml(html: string): string
  sitemapXml(): string
}

const SITE_BUILD = fileURLToPath(new URL('./src/site/build.ts', import.meta.url))

/**
 * The rules pages (/games/…) and the sitemap, written into the build.
 *
 * They are made from the app's own rules text and scored by its own engines
 * (src/site/), so they are generated rather than committed: a page cannot
 * drift from the game it explains, and nothing under public/ has to be kept
 * in step by hand. This plugin only moves strings — every page is built by
 * `renderSite()`, which the tests call too.
 *
 * Emitted as plain assets, so dist/games/wolf/index.html is a real file:
 * Netlify serves it ahead of the SPA catch-all in netlify.toml, which is not
 * forced, and `vite preview` serves it as it is. The service worker is told
 * to leave them alone below. The calculator is a real Vite entry instead
 * (calculator/index.html, it has a script to bundle); this only fills in the
 * head, header and footer it shares with the rules pages.
 *
 * The dev server answers the same paths, loading src/site/ through itself so
 * an edit to the copy or an engine shows on the next reload.
 */
function sitePages(): Plugin {
  let server: ViteDevServer | undefined
  let built: Promise<SiteBuild> | undefined
  const site = (): Promise<SiteBuild> =>
    server
      ? (server.ssrLoadModule(SITE_BUILD) as Promise<unknown> as Promise<SiteBuild>)
      : (built ??= runnerImport<SiteBuild>(SITE_BUILD, { logLevel: 'error' }).then((r) => r.module))
  const css = () => readFileSync(new URL('./src/site/site.css', import.meta.url), 'utf8')
  const files = (s: SiteBuild, sideCalcScript?: string): Map<string, string> => {
    const out = new Map<string, string>()
    // `/games/wolf/` is served from `games/wolf/index.html`.
    for (const [path, html] of s.renderSite(sideCalcScript ? { sideCalcScript } : undefined)) {
      out.set(`${path.slice(1)}index.html`, html)
    }
    out.set('games/site.css', css())
    out.set('sitemap.xml', s.sitemapXml())
    return out
  }
  return {
    name: 'trunk-site-pages',
    transformIndexHtml: {
      order: 'pre',
      handler: async (html) =>
        html.includes('<!-- site:head -->') ? (await site()).fillCalculatorHtml(html) : html,
    },
    configureServer(devServer) {
      server = devServer
      devServer.middlewares.use((req, res, next) => {
        const path = (req.url ?? '/').split(/[?#]/)[0]
        if (path !== '/sitemap.xml' && !path.startsWith('/games')) return next()
        site()
          .then((s) => {
            const pages = files(s)
            if (pages.has(`${path.slice(1)}/index.html`)) {
              res.writeHead(301, { Location: `${path}/` }).end()
              return
            }
            const file = path.endsWith('/') ? `${path.slice(1)}index.html` : path.slice(1)
            const body = pages.get(file)
            if (body === undefined) return next()
            const type = file.endsWith('.css') ? 'text/css' : file.endsWith('.xml') ? 'application/xml' : 'text/html'
            res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(body)
          })
          .catch(next)
      })
    },
    async generateBundle(_options, bundle) {
      const sideCalcChunk = Object.values(bundle).find(
        (item) => item.type === 'chunk' && item.isEntry && item.name === 'side-calc'
      )
      if (!sideCalcChunk) {
        throw new Error('Expected built side-calc entry chunk in Vite bundle')
      }
      for (const [fileName, source] of files(await site(), `/${sideCalcChunk.fileName}`)) {
        this.emitFile({ type: 'asset', fileName, source })
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    // Which build, not which release. The version only moves when somebody
    // bumps package.json, so it cannot answer "did my phone take the update?"
    // — and on an installed app that is the first question worth asking about
    // any bug report. Minutes, UTC: enough to tell two builds apart, short
    // enough to read off a screenshot.
    __BUILD_STAMP__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ')),
  },
  build: {
    rolldownOptions: {
      // Three entries: the app, the settle-up calculator at /calculator/
      // (calculator/index.html), and the hashed side-game calculator script
      // embedded on /games/nassau/ and /games/wolf/ (src/site/sideCalcEntry.ts).
      input: {
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
        calculator: fileURLToPath(new URL('./calculator/index.html', import.meta.url)),
        'side-calc': fileURLToPath(new URL('./src/site/sideCalcEntry.ts', import.meta.url)),
      },
      output: {
        // The lazy screens (src/lazyScreens.ts) share most of the app with the
        // main bundle — storage, the game engines, settlement — and left to
        // itself the bundler cut that shared code into twenty-odd chunks the
        // first screen then had to request one by one. Anything used by more
        // than one chunk goes into a single `app` chunk instead, so a launch is
        // the entry, that chunk, and React; a lazy chunk holds only what is
        // its own.
        //
        // What the app shares with the calculator pages is the exception:
        // games/payments.ts, games/moneyModels.ts, and Vite's modulepreload
        // polyfill. In `app` they would make the calculators download the whole
        // app for a few hundred lines, so they live in `shared`. Likewise,
        // src/site/calculator.ts is shared only between the settle-up
        // calculator and the side-game calculators (not the main app), so it is
        // pinned to `calculator-core` before `app` and excluded from the PWA
        // precache along with `calculator-*` and `side-calc-*`.
        //
        // `app` requires the `$initial` tag so modules shared only between
        // lazy screens (e.g. qr.ts, shareCanvas.ts) stay in async shared
        // chunks instead of being hoisted into the eager launch bundle.
        codeSplitting: {
          groups: [
            {
              name: 'shared',
              test: /[\\/]src[\\/]games[\\/](?:payments|moneyModels)\.ts$|modulepreload-polyfill/,
            },
            {
              name: 'calculator-core',
              test: /[\\/]src[\\/]site[\\/]calculator\.ts$/,
            },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'app', test: /[\\/]src[\\/]/, tags: ['$initial'], minShareCount: 2 },
          ],
        },
      },
    },
  },
  test: {
    globals: true,
    // The scoring engines are pure and run fastest with no DOM at all, so node
    // stays the default. A suite that needs one opts in with a
    // `// @vitest-environment happy-dom` docblock at the top of the file —
    // Vitest 4 dropped environmentMatchGlobs, and the docblock says which
    // environment a file runs in where somebody reading that file will see it.
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'netlify/**/*.test.ts'],
    // Puts happy-dom's localStorage back where Node 25+ defines its own — see the file.
    setupFiles: ['./src/testSetup.ts'],
  },
  plugins: [
    react(),
    sitePages(),
    VitePWA({
      // 'prompt', not 'autoUpdate'. autoUpdate bakes skipWaiting() into the
      // generated worker, so a new build takes over the moment it installs —
      // but nothing reloads the open page, and the navigation route below
      // serves the *precached* index.html. The result was a release that
      // showed the previous build on first launch, every time, with no signal.
      //
      // 'prompt' holds the new worker in `waiting` until the user accepts.
      // Trunk is a scorekeeper used mid-round with no signal; a silent reload
      // while someone is entering a score on the 14th is worse than the
      // staleness it fixes. App.tsx starts at view 'home' with round null and
      // has no restore-on-mount, so any reload bounces the user to Home, and
      // an in-progress Setup (component state, never persisted) is lost
      // outright. So the refresh is the user's tap, except where a reload
      // costs nothing: on Home with nothing open, and on "Updating Trunk…"
      // for a link only the new build can read (UpdatePrompt.tsx applies it
      // there, and each tab decides for itself whether to reload).
      registerType: 'prompt',
      // We register from UpdatePrompt.tsx via virtual:pwa-register/react.
      // Leaving this at its 'auto' default would ALSO emit registerSW.js and
      // register a second time.
      injectRegister: null,
      // Install-only icons stay out of the precache; runtime art (.webp) and
      // favicon.svg are picked up once via workbox.globPatterns below.
      includeManifestIcons: false,
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,webp,woff2}'],
        // A build artifact for Netlify's form scanner, the link-unfurl card
        // (which only crawlers fetch), and install-only home-screen icons:
        // none are runtime app assets.
        //
        // The landing page (public/welcome/) is for people who have not opened
        // the app yet, so it stays out of every install's precache — and
        // because navigateFallback is left at the plugin's 'index.html', its
        // URL is denied below: otherwise an installed worker would answer
        // /welcome/ with the app shell instead of the page. `search` is part
        // of what the denylist sees, hence the `?` (a link with a UTM tag).
        //
        // The rules pages (/games/…, with their stylesheet), the settle-up
        // calculator (/calculator/ and its script and stylesheet, which Vite
        // names after the entry: assets/calculator-*) and the sitemap are the
        // same kind of page, for the same people, and are left out the same
        // way: not precached, and their URLs denied to the app shell. One
        // pattern for all three page paths, so /games is not /gamesomething.
        globIgnores: [
          '**/__forms.html',
          '**/og.png',
          '**/icon-192.png',
          '**/icon-512.png',
          '**/icon-maskable-192.png',
          '**/icon-maskable-512.png',
          '**/apple-touch-icon.png',
          '**/app-icon.svg',
          '**/welcome/**',
          '**/games/**',
          '**/calculator/**',
          '**/courses/**',
          '**/assets/calculator-*',
          '**/assets/calculator-core-*',
          '**/assets/side-calc-*',
          // Google Search Console's ownership file: for Google, not the app.
          '**/google*.html',
        ],
        navigateFallbackDenylist: [/^\/(?:welcome|games|calculator|courses)(?:[/?]|$)/],
        // The offline course list (public/courses/, ~1.6 MB raw, ~430 KB
        // gzipped) is deliberately not in the precache above — `json` is not
        // in globPatterns, and `**/courses/**` is ignored as well so nothing
        // under public/courses/ is ever precached; `/courses/` is also denied
        // to navigateFallback so opening the published JSON URL in an
        // installed PWA serves the file instead of index.html. It is fetched
        // only when live course search fails or comes back empty
        // (src/courses/findCourses.ts), and this keeps the copy that fetch got:
        // the next search with no signal at all still has it, and a newer list
        // replaces it in the background when there is one.
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin && url.pathname.startsWith('/courses/'),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'trunk-course-list',
              expiration: { maxEntries: 2 },
            },
          },
        ],
      },
      manifest: {
        name: 'Trunk — Golf Side Games',
        short_name: 'Trunk',
        description: 'Track golf side games: match play, skins, Stableford, Wolf and more.',
        theme_color: '#14694e',
        background_color: '#0b3d2e',
        display: 'standalone',
        // 'portrait' locked the installed app so it would not rotate at all,
        // regardless of CSS. Landscape is supported now — see the landscape
        // media query in index.css.
        orientation: 'any',
        start_url: '/',
        // PNGs only. app-icon.svg used to lead this list as a `sizes: any`
        // icon, and some browsers installed that vector (or a flattening of
        // it) instead of the photographic take-A art. It stays in public/ for
        // the docs and the flyer, but it is not an install icon.
        icons: [
          // Full-square art for 'any'; the maskable pair is full-bleed felt
          // with the mark inside the central safe circle, so a launcher can
          // crop it to any shape. One file cannot be both.
          {
            src: 'icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icon-maskable-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: 'icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
    }),
  ],
})
