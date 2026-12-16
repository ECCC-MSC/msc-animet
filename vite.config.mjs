// Plugins
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import Layouts from 'vite-plugin-vue-layouts'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import Vue from '@vitejs/plugin-vue'
import VueRouter from 'unplugin-vue-router/vite'
import Vuetify, { transformAssetUrls } from 'vite-plugin-vuetify'

// Utilities
import { defineConfig, loadEnv } from 'vite'
import { fileURLToPath, URL } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'

// Dev only: serve /basemap-tiles/* from a local copy of the tilesets (e.g.
// /data/geomet/local/tiles) when the file exists there, so new tilesets can
// be tested before they are deployed; other requests fall through to the
// geo.weather.gc.ca proxy below. Set in .env.local:
//   LOCAL_TILES_DIR=/data/geomet/local/tiles
function localTiles(prefix, dir) {
  return {
    name: 'local-tiles',
    configureServer(server) {
      if (!dir) return
      const root = path.resolve(dir)
      server.middlewares.use(prefix, (req, res, next) => {
        const file = path.join(root, decodeURIComponent(req.url.split('?')[0]))
        if (
          !file.startsWith(root + path.sep) ||
          !fs.statSync(file, { throwIfNoEntry: false })?.isFile()
        ) {
          return next()
        }
        res.setHeader(
          'Content-Type',
          file.endsWith('.pbf') ? 'application/x-protobuf' : 'application/json',
        )
        res.setHeader('Cache-Control', 'max-age=3600')
        fs.createReadStream(file).pipe(res)
      })
    },
  }
}

// https://vitejs.dev/config/
export default ({ mode }) => {
  process.env = { ...process.env, ...loadEnv(mode, process.cwd()) }

  return defineConfig({
    base: process.env.VITE_BASE_URL,
    transpileDependencies: true,
    plugins: [
      localTiles(
        '/basemap-tiles',
        loadEnv(mode, process.cwd(), 'LOCAL_').LOCAL_TILES_DIR,
      ),
      nodePolyfills(),
      VueRouter(),
      Layouts(),
      Vue({
        template: { transformAssetUrls },
      }),
      // https://github.com/vuetifyjs/vuetify-loader/tree/master/packages/vite-plugin#readme
      Vuetify({
        autoImport: true,
      }),
      Components(),
      AutoImport({
        imports: ['vue', 'vue-router'],
        eslintrc: {
          enabled: true,
        },
        vueTemplate: true,
      }),
    ],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
      extensions: ['.js', '.json', '.jsx', '.mjs', '.ts', '.tsx', '.vue'],
    },
    server: {
      port: 3000,
      // geo.weather.gc.ca/basemap-tiles sends no CORS headers; proxy it in
      // dev so VITE_SIMPLIFIED_BOUNDARIES and VITE_GEOMET_TILES can be
      // same-origin paths.
      proxy: {
        '/basemap-tiles': {
          target: 'https://geo.weather.gc.ca',
          changeOrigin: true,
        },
      },
    },
  })
}
