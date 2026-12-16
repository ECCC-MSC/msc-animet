// Clip data (WMS) layers to the focused province of the GeoMet Tiles basemap
// ("Show data only inside this province" in the map details), and the
// basemap's lakes and rivers whenever a province is focused.
//
// Outlines are provinces/<prov>.geojson next to the tiles of the current
// projection's tileset (see geometTiles.js); only the focused province is
// loaded. Clipping is done in the browser: each masked layer clips its
// canvas to the province outline before drawing (prerender) and lifts the
// clip after (postrender). The layer's extent is also set to the outline's
// bounding box, so its GetMap requests cover only that part of the view.
//
// With "Outside Canada: Hidden", all the outlines are loaded to tell which
// Places labels are in Canada (canadaFilter).

import GeoJSON from 'ol/format/GeoJSON.js'
import { buffer, containsCoordinate, createEmpty, equals } from 'ol/extent.js'
import { get as getProjection } from 'ol/proj.js'
import { multiply, create as createTransform } from 'ol/transform.js'

import {
  geometTilesAvailable,
  geometTilesFileUrl,
  PROVINCES,
} from '@/utils/geometTiles.js'

// "<crs>|<prov>" -> { geometry, path } once loaded, a pending Promise, or
// null when the outline could not be loaded.
const outlines = new Map()

function loadOutline(key, url) {
  if (!outlines.has(key)) {
    const pending = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
      .then((json) => {
        const geometry = new GeoJSON().readFeatures(json)[0]?.getGeometry()
        if (!geometry) throw new Error('empty outline')
        outlines.set(key, { geometry, path: toPath(geometry) })
      })
      .catch((err) => {
        console.warn(`Province outline ${url} unavailable:`, err)
        outlines.set(key, null)
      })
    outlines.set(key, pending)
  }
  return outlines.get(key)
}

// Per projection: a function telling whether a coordinate is in Canada,
// once all the outlines are loaded, or the Promise of their loading.
const canadaTests = new Map()
// Per projection: callbacks waiting for the outlines (each once).
const canadaWaiting = new Map()

// While the GeoMet Tiles basemap hides everything outside Canada ("Outside
// Canada: Hidden"), a function (coordinate, tolerance) telling whether a
// coordinate (map projection) is in a province or territory, or within
// tolerance metres of one, else null. The tolerance is for places on
// rivers between provinces (e.g. Ottawa) and for water bodies, which are
// outside the outlines (the Great Lakes, the St. Lawrence are holes or
// gaps). Until the outlines are loaded, it returns false for every
// coordinate, and onLoad is called once they are.
export function canadaFilter(store, onLoad) {
  const crs = store.getCurrentCRS
  if (store.getMapDetails.outside !== 'hide' || !geometTilesAvailable(crs)) {
    return null
  }
  if (!String(store.getBasemap).startsWith('Simplified')) return null
  let test = canadaTests.get(crs)
  if (!test) {
    test = Promise.all(
      Object.keys(PROVINCES).map((prov) =>
        loadOutline(
          `${crs}|${prov}`,
          geometTilesFileUrl(crs, `provinces/${prov}.geojson`),
        ),
      ),
    ).then(() => {
      const waiting = canadaWaiting.get(crs) || new Set()
      canadaWaiting.delete(crs)
      setTimeout(() => waiting.forEach((callback) => callback()))
      const geometries = Object.keys(PROVINCES)
        .map((prov) => outlines.get(`${crs}|${prov}`)?.geometry)
        .filter(Boolean)
      // Metres to map units (about, for geographic coordinates).
      const unit = getProjection(crs)?.getUnits() === 'degrees' ? 1 / 111320 : 1
      const inCanada = (coordinate, tolerance = 0) => {
        if (geometries.some((g) => g.intersectsCoordinate(coordinate))) {
          return true
        }
        const d = tolerance * unit
        if (!d) return false
        return geometries.some((g) => {
          if (!containsCoordinate(buffer(g.getExtent(), d), coordinate)) {
            return false
          }
          const [x, y] = g.getClosestPoint(coordinate)
          return Math.hypot(x - coordinate[0], y - coordinate[1]) <= d
        })
      }
      canadaTests.set(crs, inCanada)
      return inCanada
    })
    canadaTests.set(crs, test)
  }
  if (test instanceof Promise) {
    if (onLoad) {
      if (!canadaWaiting.has(crs)) canadaWaiting.set(crs, new Set())
      canadaWaiting.get(crs).add(onLoad)
    }
    return () => false
  }
  return test
}

// Path2D in map coordinates; the canvas transform maps it to pixels.
function toPath(geometry) {
  const path = new Path2D()
  const flat = geometry.getFlatCoordinates()
  const stride = geometry.getStride()
  const ends =
    geometry.getType() === 'MultiPolygon'
      ? geometry.getEndss().flat()
      : geometry.getEnds()
  let offset = 0
  for (const end of ends) {
    path.moveTo(flat[offset], flat[offset + 1])
    for (let i = offset + stride; i < end; i += stride) {
      path.lineTo(flat[i], flat[i + 1])
    }
    path.closePath()
    offset = end
  }
  return path
}

// The focused province's outline, as { key, url }, or null when no
// province is focused.
function focusTarget(store) {
  const o = store.getMapDetails
  const crs = store.getCurrentCRS
  if (!o.focus || !geometTilesAvailable(crs)) return null
  if (!String(store.getBasemap).startsWith('Simplified')) return null
  const url = geometTilesFileUrl(crs, `provinces/${o.focus}.geojson`)
  return url ? { key: `${crs}|${o.focus}`, url } : null
}

// The outline data layers are clipped to, or null when clipping is off.
function maskTarget(store) {
  return store.getMapDetails.clip ? focusTarget(store) : null
}

// True when coordinate (map projection) is outside the clipped province,
// i.e. the data there is hidden. False while the outline is still loading.
export function isMaskedOut(store, coordinate) {
  const target = maskTarget(store)
  const o = target && outlines.get(target.key)
  return Boolean(o?.geometry) && !o.geometry.intersectsCoordinate(coordinate)
}

// Limit layer's requests to the focused province's bounding box while
// clipping is on: OpenLayers cuts the view to the layer extent before
// building GetMap (see wmsRequest.js for the prefetch). While the outline
// loads, the extent is empty, so nothing is requested until it is known.
// Call again when clipping, the focus, the basemap or the projection
// change.
export function applyClipExtent(layer, store) {
  const target = maskTarget(store)
  let extent
  if (target) {
    const o = outlines.get(target.key)
    if (o?.geometry) {
      extent = o.geometry.getExtent()
    } else if (o !== null) {
      extent = createEmpty()
      loadOutline(target.key, target.url).then(() =>
        applyClipExtent(layer, store),
      )
    }
  }
  const current = layer.getExtent()
  if (extent === current) return
  if (extent && current && equals(extent, current)) return
  layer.setExtent(extent)
}

// Clip layer to the focused province (if clipping is on) at render time.
export function attachProvinceMask(layer, store) {
  applyClipExtent(layer, store)
  clipToOutline(layer, () => maskTarget(store))
}

// Basemap layers (geometRole) clipped by attachFocusClip.
export const FOCUS_CLIPPED_ROLES = new Set(['lakes', 'rivers'])

// Clip layer (the basemap's lakes and rivers, which are not tied to a
// province in the tiles) to the focused province, whether or not data is
// clipped.
export function attachFocusClip(layer, store) {
  clipToOutline(layer, () => focusTarget(store))
}

// Clip layer's canvas to the outline getTarget() returns (none: no clip).
function clipToOutline(layer, getTarget) {
  let clipped = false
  layer.on('prerender', (event) => {
    const target = getTarget()
    if (!target) return
    const ctx = event.context
    const o = outlines.get(target.key)
    if (o === null) return // unavailable: show the data unclipped
    if (!o?.path) {
      // Hide the data until the outline arrives, then redraw.
      loadOutline(target.key, target.url).then(() => layer.changed())
      ctx.save()
      ctx.beginPath()
      ctx.clip()
      clipped = true
      return
    }
    const t = multiply(
      multiply(createTransform(), event.inversePixelTransform),
      event.frameState.coordinateToPixelTransform,
    )
    ctx.save()
    const previous = ctx.getTransform()
    ctx.setTransform(t[0], t[1], t[2], t[3], t[4], t[5])
    ctx.clip(o.path, 'evenodd')
    ctx.setTransform(previous)
    clipped = true
  })
  layer.on('postrender', (event) => {
    if (clipped) {
      event.context.restore()
      clipped = false
    }
  })
}
