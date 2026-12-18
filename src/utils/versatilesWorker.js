// Web worker drawing VersaTiles tiles off the page's main thread (see
// versatiles.js). Drawn tiles are kept in Cache Storage for CACHE_HOURS, so
// a reload or another visit only decodes them.
//
// Message in:  { id, baseUrl, style, z, x, y }
// Message out: { id, bitmap } (ImageBitmap, transferred) or { id, error }

import {
  renderTile,
  STYLES,
  TILE_SIZE,
  vectorTileOrigin,
} from '@/utils/versatilesRender.js'

const CACHE_NAME = 'animet-versatiles'
const CACHE_HOURS = 24 * 7
const MAX_CACHED = 1500 // about 50-100 MB of WebP tiles
// Changes with the bundled styles, so a style update redraws the tiles.
const RENDER_VERSION = `1-${STYLES.colorful.metadata['versatiles-style']}`

let cachePromise = null
function openCache() {
  if (!cachePromise) {
    cachePromise = (
      typeof caches === 'undefined'
        ? Promise.resolve(null)
        : caches.open(CACHE_NAME)
    ).catch(() => null)
  }
  return cachePromise
}

function cacheKey({ baseUrl, style, z, x, y }) {
  const server = encodeURIComponent(vectorTileOrigin(baseUrl))
  return `${self.location.origin}/__versatiles/${RENDER_VERSION}/${server}/${style}/${z}/${x}/${y}`
}

async function fromCache(message) {
  const cache = await openCache()
  const response = await cache?.match(cacheKey(message))
  if (!response) return null
  const age = Date.now() - Number(response.headers.get('x-rendered'))
  if (!(age < CACHE_HOURS * 3600e3)) return null
  return createImageBitmap(await response.blob())
}

let puts = 0
async function toCache(message, canvas) {
  const cache = await openCache()
  if (!cache) return
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })
  await cache.put(
    cacheKey(message),
    new Response(blob, {
      headers: { 'content-type': blob.type, 'x-rendered': String(Date.now()) },
    }),
  )
  // Now and then, drop the oldest tiles beyond MAX_CACHED.
  if (++puts % 100 === 0) {
    const keys = await cache.keys()
    for (const key of keys.slice(0, Math.max(0, keys.length - MAX_CACHED))) {
      await cache.delete(key)
    }
  }
}

self.onmessage = async ({ data: message }) => {
  const { id, baseUrl, style, z, x, y } = message
  try {
    let bitmap = await fromCache(message).catch(() => null)
    if (!bitmap) {
      const canvas = new OffscreenCanvas(TILE_SIZE, TILE_SIZE)
      await renderTile(baseUrl, style, z, x, y, canvas)
      bitmap = await createImageBitmap(canvas)
      toCache(message, canvas).catch(() => {})
    }
    self.postMessage({ id, bitmap }, [bitmap])
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) })
  }
}
