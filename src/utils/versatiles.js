// OSM basemap from VersaTiles (https://versatiles.org): OpenStreetMap
// vector tiles (Shortbread schema) drawn with the VersaTiles styles, and
// satellite imagery.
//
// The vector tiles exist only in Web Mercator, and OpenLayers cannot
// reproject vector tiles. So each 512 px tile is drawn onto a canvas, with
// the bundled style (src/assets/versatiles, from
// scripts/update_versatiles_styles.py), and served as an image tile:
// OpenLayers reprojects image tiles to every projection AniMet supports,
// as it did for the raster OSM tiles. Tiles are drawn in web workers
// (versatilesWorker.js), which keep them in Cache Storage, or on the page
// where workers cannot draw (versatilesRender.js). Labels are not drawn
// (see versatilesLabels.js for the Places overlay).
//
// tiles.versatiles.org is a free public server without guarantees (see
// https://docs.versatiles.org/guides/use_tiles_versatiles_org.html):
// attribution is required, requests are rate-limited per IP, and heavy use
// should go through a CDN or a self-hosted server. VITE_VERSATILES_URL
// points elsewhere, e.g. a self-hosted `versatiles serve`;
// VITE_VERSATILES_PMTILES or VITE_VERSATILES_VECTOR_URL take the vector
// tiles from elsewhere still, e.g. PMTiles archives on static storage or a
// Worker serving them (see versatilesRender.js).

import TileLayer from 'ol/layer/Tile.js'
import TileState from 'ol/TileState.js'
import XYZ from 'ol/source/XYZ.js'
import { createXYZ } from 'ol/tilegrid.js'

import {
  MAX_ZOOM,
  renderTile,
  STYLES,
  TILE_SIZE,
  TILESETS,
  versatilesTileUrl as tileUrl,
} from '@/utils/versatilesRender.js'

export const VERSATILES_URL = (
  import.meta.env.VITE_VERSATILES_URL || 'https://tiles.versatiles.org'
).replace(/\/$/, '')

const OSM_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors'
const VERSATILES_ATTRIBUTION =
  '<a href="https://versatiles.org" target="_blank">VersaTiles</a>'
export const ATTRIBUTIONS = {
  vector: [
    OSM_ATTRIBUTION,
    '<a href="https://esa-worldcover.org/en/data-access" target="_blank">ESA WorldCover 2021</a>',
    VERSATILES_ATTRIBUTION,
  ],
  satellite: [
    'Imagery: <a href="https://versatiles.org/sources/" target="_blank">VersaTiles sources</a> (Sentinel-2 Global Mosaic, CC BY 4.0; NASA Blue Marble)',
    VERSATILES_ATTRIBUTION,
  ],
  labels: [OSM_ATTRIBUTION, VERSATILES_ATTRIBUTION],
}

// The OSM basemap's options. Each keeps the colour code the OSM basemap
// used before (store.rgb, the `color` permalink parameter), so existing
// links and saved preferences select the matching style; Satellite has a
// code of its own.
export const OSM_VARIANTS = {
  Base: { rgb: [null, null, null], style: 'colorful' },
  Grey: { rgb: [255, 255, 255], style: 'gray' },
  Dark: { rgb: [0, 0, 0], style: 'gray-dark' },
  Satellite: { rgb: [0, 0, 1] },
}

// OSM_VARIANTS key for store.rgb ([] or unknown: Base).
export function osmVariantName(rgb) {
  return (
    Object.keys(OSM_VARIANTS).find((name) =>
      OSM_VARIANTS[name].rgb.every((v, i) => (v ?? undefined) === rgb?.[i]),
    ) || 'Base'
  )
}

const HALF_WORLD = 20037508.342789244

// Standard Web Mercator tile grid. Given explicitly: by default, sources
// take it from the EPSG:3857 projection's extent, which AniMet changes at
// times (its 85.06° view limit), and the tiles would be about 11 km off.
function tileGrid(maxZoom) {
  return createXYZ({
    extent: [-HALF_WORLD, -HALF_WORLD, HALF_WORLD, HALF_WORLD],
    tileSize: TILE_SIZE,
    maxZoom,
  })
}
// OpenLayers' reprojection tolerance in pixels (default 0.5). Reprojecting
// draws source tiles in triangles; a larger tolerance means fewer, larger
// triangles, at most this far from exact.
const REPROJECTION_ERROR = 1.5

export function versatilesTileUrl(path, z, x, y) {
  return tileUrl(VERSATILES_URL, path, z, x, y)
}

// Workers drawing tiles; null where they cannot (no OffscreenCanvas) or
// failed to start, in which case tiles are drawn on the page.
let workers
let nextId = 0
function tileWorkers() {
  if (workers !== undefined) return workers
  workers = null
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined')
    return workers
  try {
    const count = Math.min(
      6,
      Math.max(1, (navigator.hardwareConcurrency || 2) - 2),
    )
    workers = Array.from({ length: count }, () => {
      const worker = new Worker(
        new URL('./versatilesWorker.js', import.meta.url),
        { type: 'module' },
      )
      worker.pending = new Map()
      worker.onmessage = ({ data }) => {
        const request = worker.pending.get(data.id)
        worker.pending.delete(data.id)
        if (request) {
          if (data.error) request.reject(new Error(data.error))
          else request.resolve(data.bitmap)
        }
        dispatch()
      }
      return worker
    })
  } catch (error) {
    console.warn('VersaTiles workers unavailable:', error)
    workers = null
  }
  return workers
}

// Tiles waiting for a worker. Downloading a tile takes much longer than
// drawing it, so the workers handle up to MAX_ACTIVE tiles in all at a
// time, whatever their number.
const MAX_ACTIVE = 24
// Requests made within this many ms of each other are one batch:
// OpenLayers asks for a view's tiles together, centre first.
const BATCH_MS = 100
const queue = []

// Starts queued tiles on free workers: the latest batch first, so after a
// zoom or pan the tiles in view are drawn before those requested on the
// way; in request order within it. A tile OpenLayers no longer wants (no
// longer loading: released from its cache) is dropped.
function dispatch() {
  for (;;) {
    for (let i = queue.length - 1; i >= 0; i--) {
      if (!queue[i].wanted()) {
        queue[i].reject(new Error('abandoned'))
        queue.splice(i, 1)
      }
    }
    if (queue.length === 0) return
    const active = workers.reduce((n, w) => n + w.pending.size, 0)
    if (active >= MAX_ACTIVE) return
    const perWorker = Math.ceil(MAX_ACTIVE / workers.length)
    const free = workers.filter((w) => w.pending.size < perWorker)
    const newest = queue[queue.length - 1].time
    const index = queue.findIndex((job) => job.time >= newest - BATCH_MS)
    const [job] = queue.splice(index, 1)
    // Past the landcover tiles' last zoom, tiles drawn from one landcover
    // tile go to the same worker when it is free, which then reuses that
    // tile once parsed (see renderTile); other tiles to the least busy
    // worker.
    const { z, x, y } = job.message
    const dz = z - TILESETS['versatiles-landcover'].maxZoom
    const preferred =
      dz > 0 ? workers[((x >> dz) * 31 + (y >> dz)) % workers.length] : null
    const worker = free.includes(preferred)
      ? preferred
      : free.reduce((a, b) => (b.pending.size < a.pending.size ? b : a))
    const id = ++nextId
    worker.pending.set(id, job)
    worker.postMessage({ id, ...job.message })
  }
}

// Draws tile z/x/y with the named style; resolves to a canvas. wanted()
// tells whether the tile is still needed when its turn comes.
async function drawTile(style, z, x, y, wanted = () => true) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = TILE_SIZE
  const pool = tileWorkers()
  if (!pool) return renderTile(VERSATILES_URL, style, z, x, y, canvas)
  const bitmap = await new Promise((resolve, reject) => {
    queue.push({
      message: { baseUrl: VERSATILES_URL, style, z, x, y },
      time: performance.now(),
      wanted,
      resolve,
      reject,
    })
    dispatch()
  })
  canvas.getContext('2d').drawImage(bitmap, 0, 0)
  bitmap.close()
  return canvas
}

// Colour under the tiles, where there are none (north of Web Mercator's
// 85°N, in the polar projection): the style's ocean, by source.
const oceanColors = new WeakMap()

// The OSM basemap layer, showing variantName (change it with
// showOsmVariant). The tiles one zoom out are loaded too, so zooming out
// shows them at once.
export function osmLayer(variantName = 'Base', options = {}) {
  const layer = new TileLayer({
    source: osmSource(variantName),
    preload: 1,
    ...options,
  })
  layer.on('prerender', (event) => {
    const color = oceanColors.get(layer.getSource())
    if (!color) return
    const context = event.context
    context.save()
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.fillStyle = color
    context.fillRect(0, 0, context.canvas.width, context.canvas.height)
    context.restore()
  })
  return layer
}

// Shows variantName in map's OSM basemap layer (its first layer). The layer
// is replaced rather than given the new source: OpenLayers keeps drawing a
// layer's previous source's tiles where the new ones are not loaded yet,
// so the previous style would flash when zooming.
export function showOsmVariant(map, variantName) {
  const layers = map.getLayers()
  const current = layers.item(0)
  const source = osmSource(variantName)
  if (current.getSource() === source) return
  layers.setAt(0, osmLayer(variantName, { visible: current.getVisible() }))
}

// One source per option, shared by the main map, the menu previews and the
// animation export, so tiles are fetched and drawn once.
const sources = new Map()
export function osmSource(variantName) {
  if (!sources.has(variantName)) {
    const variant = OSM_VARIANTS[variantName] || OSM_VARIANTS.Base
    let source
    if (!variant.style) {
      // Satellite: 512 px WebP tiles, worldwide to z12 (more only in
      // parts of Europe).
      source = new XYZ({
        url: versatilesTileUrl('satellite', '{z}', '{x}', '{y}'),
        tileGrid: tileGrid(12),
        crossOrigin: 'anonymous',
        reprojectionErrorThreshold: REPROJECTION_ERROR,
        attributions: ATTRIBUTIONS.satellite,
      })
    } else {
      source = new XYZ({
        tileGrid: tileGrid(MAX_ZOOM),
        attributions: ATTRIBUTIONS.vector,
        reprojectionErrorThreshold: REPROJECTION_ERROR,
        // The "URL" is only the tile's key; tiles are drawn, not loaded.
        tileUrlFunction: ([z, x, y]) => `${z}/${x}/${y}`,
        tileLoadFunction: (tile, key) => {
          const [z, x, y] = key.split('/').map(Number)
          drawTile(
            variant.style,
            z,
            x,
            y,
            () => tile.getState() === TileState.LOADING,
          )
            .then((canvas) => tile.setImage(canvas))
            .catch((error) => {
              // Released by OpenLayers while queued: nothing to report.
              if (tile.getState() !== TileState.LOADING) return
              console.warn(`VersaTiles tile ${key}:`, error)
              tile.setState(TileState.ERROR)
            })
        },
      })
    }
    const ocean = STYLES[variant.style]?.layers.find(
      (l) => l.id === 'water-ocean',
    )
    oceanColors.set(source, ocean?.paint['fill-color'] || '#000')
    sources.set(variantName, source)
  }
  return sources.get(variantName)
}
