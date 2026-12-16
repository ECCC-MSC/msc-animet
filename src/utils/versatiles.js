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
// points elsewhere, e.g. a self-hosted `versatiles serve`.

import TileLayer from 'ol/layer/Tile.js'
import TileState from 'ol/TileState.js'
import XYZ from 'ol/source/XYZ.js'
import { createXYZ } from 'ol/tilegrid.js'

import {
  MAX_ZOOM,
  renderTile,
  STYLES,
  TILE_SIZE,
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
const pending = new Map()
let nextId = 0
function tileWorkers() {
  if (workers !== undefined) return workers
  workers = null
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined')
    return workers
  try {
    const count = Math.min(
      4,
      Math.max(1, (navigator.hardwareConcurrency || 2) - 1),
    )
    workers = Array.from({ length: count }, () => {
      const worker = new Worker(
        new URL('./versatilesWorker.js', import.meta.url),
        { type: 'module' },
      )
      worker.onmessage = ({ data }) => {
        const request = pending.get(data.id)
        pending.delete(data.id)
        if (!request) return
        if (data.error) request.reject(new Error(data.error))
        else request.resolve(data.bitmap)
      }
      return worker
    })
  } catch (error) {
    console.warn('VersaTiles workers unavailable:', error)
    workers = null
  }
  return workers
}

// Draws tile z/x/y with the named style; resolves to a canvas.
async function drawTile(style, z, x, y) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = TILE_SIZE
  const pool = tileWorkers()
  if (!pool) return renderTile(VERSATILES_URL, style, z, x, y, canvas)
  // Neighbouring tiles go to the same worker, which then reuses the
  // parent landcover tiles it has parsed.
  const worker = pool[((x >> 2) * 31 + (y >> 2)) % pool.length]
  const bitmap = await new Promise((resolve, reject) => {
    const id = ++nextId
    pending.set(id, { resolve, reject })
    worker.postMessage({ id, baseUrl: VERSATILES_URL, style, z, x, y })
  })
  canvas.getContext('2d').drawImage(bitmap, 0, 0)
  bitmap.close()
  return canvas
}

// Colour under the tiles, where there are none (north of Web Mercator's
// 85°N, in the polar projection): the style's ocean, by source.
const oceanColors = new WeakMap()

// The OSM basemap layer, showing variantName (change it with
// showOsmVariant).
export function osmLayer(variantName = 'Base', options = {}) {
  const layer = new TileLayer({ source: osmSource(variantName), ...options })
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
          drawTile(variant.style, z, x, y)
            .then((canvas) => tile.setImage(canvas))
            .catch((error) => {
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
