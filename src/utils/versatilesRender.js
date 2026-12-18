// Draws VersaTiles vector tiles with a bundled style onto a canvas (see
// versatiles.js). Used by the tile workers (versatilesWorker.js) and, where
// workers cannot draw (no OffscreenCanvas), on the page itself.

import MVT from 'ol/format/MVT.js'
import Projection from 'ol/proj/Projection.js'
import VectorTileLayer from 'ol/layer/VectorTile.js'
import CanvasImmediateRenderer from 'ol/render/canvas/Immediate.js'
import { stylefunction } from 'ol-mapbox-style'
import { Compression, PMTiles } from 'pmtiles'

import colorful from '@/assets/versatiles/colorful.json'
import gray from '@/assets/versatiles/gray.json'
import grayDark from '@/assets/versatiles/gray-dark.json'

// Bundled styles, by name.
export const STYLES = { colorful, gray, 'gray-dark': grayDark }

export const TILE_SIZE = 512
// Zoom 0 resolution of 512 px Web Mercator tiles, as in the styles.
const RESOLUTION_Z0 = 78271.51696402048
// Geometry is simplified to this many canvas pixels before drawing.
const SIMPLIFY_PX = 0.5

// Vector tilesets the styles use, by style source name.
export const TILESETS = {
  'versatiles-shortbread': { path: 'osm', maxZoom: 14 },
  'versatiles-landcover': { path: 'landcover-vectors', maxZoom: 10 },
}
export const MAX_ZOOM = Math.max(
  ...Object.values(TILESETS).map((t) => t.maxZoom),
)

export function versatilesTileUrl(baseUrl, path, z, x, y) {
  return `${baseUrl}/tiles/${path}/${z}/${x}/${y}`
}

// Where the vector tilesets (osm, landcover-vectors) come from, first set
// first:
// - VITE_VERSATILES_PMTILES: URL of a folder holding them as PMTiles
//   archives, <path>.pmtiles (osm.pmtiles, landcover-vectors.pmtiles), read
//   with HTTP range requests from plain static storage (e.g. Cloudflare R2);
//   their tiles must be gzip-compressed, as browsers cannot decompress
//   brotli.
// - VITE_VERSATILES_VECTOR_URL: a server with the same tile URLs as
//   tiles.versatiles.org, <url>/tiles/<path>/{z}/{x}/{y}, e.g. a Cloudflare
//   Worker serving those PMTiles archives one cached tile per URL, quicker
//   than range requests once tiles are in its cache.
// - The VersaTiles server, VITE_VERSATILES_URL, which also serves the
//   satellite imagery in every case.
const setting = (value) => (value || '').trim().replace(/\/$/, '')
export const PMTILES_URL = setting(import.meta.env.VITE_VERSATILES_PMTILES)
export const VECTOR_URL = setting(import.meta.env.VITE_VERSATILES_VECTOR_URL)

// Where vector tiles come from, for caches of drawn tiles.
export function vectorTileOrigin(baseUrl) {
  return PMTILES_URL || VECTOR_URL || baseUrl
}

// Open PMTiles archives, by path: promises of a PMTiles whose header has
// been read and checked.
const archives = new Map()
function pmtilesArchive(path) {
  if (!archives.has(path)) {
    const url = `${PMTILES_URL}/${path}.pmtiles`
    const archive = new PMTiles(url)
    archives.set(
      path,
      archive
        .getHeader()
        .then((header) => {
          if (header.tileCompression === Compression.Brotli) {
            throw new Error(
              `${url}: brotli-compressed tiles; convert with --compress gzip`,
            )
          }
          return archive
        })
        .catch((error) => {
          archives.delete(path) // try again with the next tile
          throw error
        }),
    )
  }
  return archives.get(path)
}

// Vector tile z/x/y of tileset path: its MVT data (an ArrayBuffer), or null
// where there is none (e.g. open ocean).
export async function fetchVectorTile(baseUrl, path, z, x, y) {
  if (PMTILES_URL) {
    const tile = await (await pmtilesArchive(path)).getZxy(z, x, y)
    return tile?.data ?? null
  }
  const response = await fetch(versatilesTileUrl(VECTOR_URL || baseUrl, path, z, x, y))
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.arrayBuffer()
}

// Parsed tiles ("<source>/<z>/<x>/<y>" -> Promise of { features, extent }),
// least recently used dropped first.
const MAX_CACHED_TILES = 400
const tileCache = new Map()
const format = new MVT({ layerName: 'mvt:layer' })

function loadTile(baseUrl, sourceName, z, x, y) {
  const key = `${sourceName}/${z}/${x}/${y}`
  let entry = tileCache.get(key)
  if (entry) {
    tileCache.delete(key)
  } else {
    entry = fetchVectorTile(baseUrl, TILESETS[sourceName].path, z, x, y).then(
      (data) => {
        if (!data) return { features: [], extent: 4096 }
        const features = format.readFeatures(data)
        // Tile pixel extent (4096 in VersaTiles tiles).
        const extent = format.readProjection(data).getExtent()?.[2] || 4096
        // Tile pixels have y down; flip them so OpenLayers tells polygon
        // outlines from holes (it expects y up), as its own vector tile
        // rendering does.
        const yUp = new Projection({
          code: `tile-pixels-${extent}`,
          units: 'tile-pixels',
          extent: [0, 0, extent, extent],
          worldExtent: [0, 0, extent, extent],
        })
        features.forEach((feature) => feature.transform(yUp))
        return { features, extent }
      },
    )
    entry.catch(() => tileCache.delete(key))
    if (tileCache.size >= MAX_CACHED_TILES) {
      tileCache.delete(tileCache.keys().next().value)
    }
  }
  tileCache.set(key, entry)
  return entry
}

// Style functions and background colour for a bundled style.
const renderers = new Map()
function styleRenderer(style) {
  if (!renderers.has(style)) {
    const functions = Object.keys(style.sources).map((sourceName) => [
      sourceName,
      // stylefunction needs a layer; it is only used to hold the style.
      stylefunction(new VectorTileLayer(), style, sourceName),
    ])
    const background = style.layers.find((l) => l.type === 'background')
    renderers.set(style, {
      functions,
      background: background?.paint?.['background-color'],
    })
  }
  return renderers.get(style)
}

// Draws vector tile z/x/y with the named style onto canvas (TILE_SIZE
// square; an HTMLCanvasElement or an OffscreenCanvas).
export async function renderTile(baseUrl, styleName, z, x, y, canvas) {
  const { functions, background } = styleRenderer(STYLES[styleName])
  const tiles = await Promise.all(
    functions.map(([sourceName]) => {
      // Past a tileset's last zoom, draw the matching part of its parent.
      const dz = Math.max(0, z - TILESETS[sourceName].maxZoom)
      return loadTile(baseUrl, sourceName, z - dz, x >> dz, y >> dz).then(
        (tile) => ({ ...tile, dz }),
      )
    }),
  )

  const context = canvas.getContext('2d')
  if (background) {
    context.fillStyle = background
    context.fillRect(0, 0, TILE_SIZE, TILE_SIZE)
  }

  // Styles carry their style layer's position as zIndex; draw everything
  // in that order, across both tilesets.
  const resolution = RESOLUTION_Z0 / 2 ** z
  const items = []
  tiles.forEach(({ features, extent, dz }, i) => {
    const styleFn = functions[i][1]
    // Tile pixels (0..extent, y up) to canvas pixels; with dz, the part
    // of the parent tile this tile covers.
    const k = 2 ** dz
    const scale = (TILE_SIZE * k) / extent
    const ox = (x - (x >> dz) * k) * TILE_SIZE
    const oy = (y - (y >> dz) * k) * TILE_SIZE
    const size = extent / k
    const margin = size * 0.02 // keep lines just outside the tile
    const minX = ox / scale
    const maxY = extent - oy / scale
    const renderer = new CanvasImmediateRenderer(
      context,
      1,
      [
        minX - margin,
        maxY - size - margin,
        minX + size + margin,
        maxY + margin,
      ],
      [scale, 0, 0, -scale, -ox, scale * extent - oy],
      0,
      (SIMPLIFY_PX / scale) ** 2,
    )
    for (const feature of features) {
      const styles = styleFn(feature, resolution)
      if (!styles) continue
      for (const s of Array.isArray(styles) ? styles : [styles]) {
        // Copied: ol-mapbox-style reuses its style objects between calls.
        items.push([
          s.getZIndex() ?? 0,
          items.length,
          renderer,
          feature,
          s.clone(),
        ])
      }
    }
  })
  items.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  for (const [, , renderer, feature, s] of items) {
    renderer.drawFeature(feature, s)
  }
  return canvas
}
