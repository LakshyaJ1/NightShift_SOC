import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'url'
import { dirname, resolve } from 'path'
import { existsSync } from 'fs'
import { parseAllowedHosts } from './viteAllowedHosts'

// Get __dirname equivalent in ES modules
const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

// The generated Graftcode npm package. It imports node:module / node:url / fs /
// path, so the browser build aliases those to the stubs in src/shims, and keeps
// the package itself out of the dependency optimizer.
const GRAFT_PACKAGE = '@graft/pypi-nightshift-ops'
const GRAFT_MISSING_ID = '\0graft-package-missing'
const shim = (name: string) => resolve(__dirname, 'src', 'shims', name)

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // Load env from repo root (two levels up: clients/web → repo root)
  const env = loadEnv(mode, resolve(__dirname, '..', '..'), '')
  
  // Frontend auth bypass. An explicit VITE_DEV_MODE wins (the desktop app sets
  // it false so its login/bootstrap flow is real); otherwise inherit root .env
  // DEV_MODE for terminal dev. loadEnv('' prefix) also surfaces process.env, so
  // read that first for the explicit override.
  const explicit = process.env.VITE_DEV_MODE ?? env.VITE_DEV_MODE
  const devMode =
    explicit === 'true' || explicit === 'false'
      ? explicit
      : env.DEV_MODE === 'true'
        ? 'true'
        : 'false'

  // Context path (sub-path) the app is served under. Empty = root. In prod the
  // backend injects <meta name="vigil-base-path"> into index.html and the bundle
  // uses relative asset URLs (base './'); in dev we set base to the context
  // path and inject the same meta tag so basePath.ts resolves identically.
  const contextPath = process.env.VIGIL_CONTEXT_PATH || env.VIGIL_CONTEXT_PATH || ''
  const isDev = mode === 'development'
  const base = isDev && contextPath ? `${contextPath}/` : './'

  // Injected as a runtime <meta> so the dev SPA's trust gate reads the same
  // origins the backend uses for the CSP + SSRF guard (mirrors base-path).
  const extensionAllowlist =
    process.env.EXTENSION_CONNECTOR_ALLOWLIST || env.EXTENSION_CONNECTOR_ALLOWLIST || ''

  // Hostnames the dev server accepts besides localhost and IPs, for a host
  // reached by name or through a reverse proxy. Read from the root .env so it
  // survives upgrades; unset leaves Vite's default in place.
  const allowedHosts = parseAllowedHosts(
    process.env.VIGIL_ALLOWED_HOSTS || env.VIGIL_ALLOWED_HOSTS,
  )

  return {
    base,
    plugins: [
      {
        // Until the package is installed, resolve it to a module that throws on
        // load. services/graft/graftClient.ts imports it dynamically inside a
        // try/catch, so the app runs on REST instead of failing to build.
        name: 'graft-package-optional',
        enforce: 'pre',
        resolveId(id) {
          if (id === GRAFT_PACKAGE && !existsSync(resolve(__dirname, 'node_modules', GRAFT_PACKAGE))) {
            return GRAFT_MISSING_ID
          }
          return null
        },
        load(id) {
          if (id === GRAFT_MISSING_ID) {
            return `throw new Error('${GRAFT_PACKAGE} is not installed')`
          }
          return null
        },
      },
      {
        name: 'inject-runtime-config',
        transformIndexHtml(html) {
          const tags: string[] = []
          if (contextPath)
            tags.push(`<meta name="vigil-base-path" content="${contextPath}">`)
          if (extensionAllowlist)
            tags.push(
              `<meta name="vigil-extension-allowlist" content="${extensionAllowlist}">`,
            )
          if (!tags.length) return html
          return html.replace('<head>', `<head>\n    ${tags.join('\n    ')}`)
        },
      },
      react(),
    ],
    server: {
      // tokens.css lives under docs/, outside this package. Setting allow
      // replaces Vite's default (the web root), so both are named. Not the repo
      // root: that would serve logs/ and backend source to anyone who can reach
      // this port, which VIGIL_ALLOWED_HOSTS makes possible through a proxy.
      fs: {
        allow: [__dirname, resolve(__dirname, '..', '..', 'docs', 'design', 'console', 'tokens')],
      },
      port: 6988,
      host: '127.0.0.1', // Use IPv4 explicitly
      ...(allowedHosts !== undefined && { allowedHosts }),
      proxy: {
        // Dev proxy must match the context-path-prefixed API calls.
        [`${contextPath}/api`]: {
          target: 'http://127.0.0.1:6987', // Use IPv4 explicitly instead of localhost
          changeOrigin: true,
        },
      },
    },
    resolve: {
      // Dedupe React so pre-bundled deps share one instance. Without this,
      // react-router-dom gets its own React copy and hook calls throw
      // "Cannot read properties of null (reading 'useRef')".
      dedupe: ['react', 'react-dom'],
      // Node built-ins the Graftcode package imports, mapped to browser stubs.
      // Exact-match only, so no other dependency is redirected.
      alias: [
        { find: /^node:module$/, replacement: shim('node-module.ts') },
        { find: /^node:url$/, replacement: shim('node-url.ts') },
        { find: /^node:fs$/, replacement: shim('node-fs.ts') },
        { find: /^node:path$/, replacement: shim('node-path.ts') },
        { find: /^module$/, replacement: shim('node-module.ts') },
        { find: /^url$/, replacement: shim('node-url.ts') },
        { find: /^fs$/, replacement: shim('node-fs.ts') },
        { find: /^path$/, replacement: shim('node-path.ts') },
      ],
    },
    optimizeDeps: {
      // Pre-bundle these in one Rolldown optimizer pass so React lives in ONE
      // shared chunk instead of being duplicated per dep.
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-router-dom',
        // CommonJS dep of the Graftcode runtime (hypertube-nodejs-sdk imports { Buffer } from 'buffer');
        // pre-bundling gives the browser an ESM build with named exports.
        'buffer',
      ],
      // Not pre-bundled: it may use top-level await, which the optimizer rejects.
      exclude: [GRAFT_PACKAGE],
    },
    build: {
      outDir: 'build',
      // top-level await in the Graftcode package
      target: 'esnext',
    },
    define: {
      // Make DEV_MODE from root .env available as VITE_DEV_MODE in frontend
      'import.meta.env.VITE_DEV_MODE': JSON.stringify(devMode),
      // Node-style dependencies of the Graftcode package expect `global`
      global: 'globalThis',
    },
  }
})

