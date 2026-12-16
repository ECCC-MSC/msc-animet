// Places overlay: water body, city, town, country and province/state names
// from the VersaTiles OpenStreetMap vector tiles (see versatiles.js), drawn
// with the VersaTiles colorful style's label layers (src/assets/versatiles/
// labels.json), in French when the interface is in French and the name
// exists, else in English.
//
// The tiles are in Web Mercator only. Labels are points, so they are read
// from the tiles at the zoom matching the view, converted to the map's
// projection and drawn by OpenLayers (upright, without overlaps), in every
// projection.

import Feature from 'ol/Feature.js'
import MVT from 'ol/format/MVT.js'
import Point from 'ol/geom/Point.js'
import VectorLayer from 'ol/layer/Vector.js'
import VectorSource from 'ol/source/Vector.js'
import { getPointResolution, transform } from 'ol/proj.js'
import { stylefunction } from 'ol-mapbox-style'
// The label style's font, bundled (only the character subsets a page uses
// are downloaded).
import '@fontsource/noto-sans/400.css'

import labelStyle from '@/assets/versatiles/labels.json'
import labelStyleDark from '@/assets/versatiles/labels-dark.json'
import { ATTRIBUTIONS, versatilesTileUrl } from '@/utils/versatiles.js'

const RESOLUTION_Z0 = 78271.51696402048 // 512 px Web Mercator tiles
const HALF_WORLD = 20037508.342789244
const MAX_ZOOM = 14 // last zoom of the tiles
// Per view; a coarser zoom is used beyond (only reached in very wide
// views).
const MAX_TILES = 64

// Features drawn: water bodies (lakes, reservoirs, wide rivers), cities and
// towns, countries and provinces/states. The style's filters and zoom
// ranges pick among them.
const PLACE_KINDS = new Set(['capital', 'state_capital', 'city', 'town'])
function wanted(p) {
  switch (p['mvt:layer']) {
    case 'water_polygons_labels':
      return p.kind !== 'glacier'
    case 'place_labels':
      return PLACE_KINDS.has(p.kind)
    default:
      return [2, 4].includes(Number(p.admin_level))
  }
}

// Parsed label tiles: "<z>/<x>/<y>" -> Promise of [{ properties,
// coordinate (EPSG:3857) }].
const MAX_CACHED_TILES = 300
const tileCache = new Map()
const format = new MVT({
  featureClass: Feature,
  // The property ol-mapbox-style reads the source layer from.
  layerName: 'mvt:layer',
  layers: ['water_polygons_labels', 'place_labels', 'boundary_labels'],
})

function loadTile(z, x, y) {
  const key = `${z}/${x}/${y}`
  let entry = tileCache.get(key)
  if (entry) {
    tileCache.delete(key)
  } else {
    const size = (2 * HALF_WORLD) / 2 ** z
    const extent = [
      -HALF_WORLD + x * size,
      HALF_WORLD - (y + 1) * size,
      -HALF_WORLD + (x + 1) * size,
      HALF_WORLD - y * size,
    ]
    entry = fetch(versatilesTileUrl('osm', z, x, y))
      .then((response) => {
        if (response.status === 404) return null
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.arrayBuffer()
      })
      .then((data) => {
        if (!data) return []
        return format
          .readFeatures(data, { extent, featureProjection: 'EPSG:3857' })
          .map((f) => {
            const { geometry, ...properties } = f.getProperties()
            return { properties, coordinate: geometry.getCoordinates() }
          })
          .filter((label) => label.properties.name && wanted(label.properties))
      })
    entry.catch(() => tileCache.delete(key))
    if (tileCache.size >= MAX_CACHED_TILES) {
      tileCache.delete(tileCache.keys().next().value)
    }
  }
  tileCache.set(key, entry)
  return entry
}

// The view's zoom on VersaTiles' scale (512 px Web Mercator tiles, as in
// MapLibre), and the tiles the view shows: those of the whole zoom below it,
// as MapLibre loads them (at most MAX_TILES). The scale
// is taken at the view's centre, with Web Mercator's stretch at the median
// latitude of the view (not its centre's, e.g. the pole in the polar
// projection). The tiles are found from points every 32 px across the view:
// a view's bounding box in Web Mercator can span every longitude (e.g. a
// Lambert view reaching past the pole).
function tilesForView(view, size) {
  const projection = view.getProjection()
  const center = view.getCenter()
  const resolution = view.getResolution()
  if (!center || !resolution || !size) return null
  const extent = view.calculateExtent(size)
  const step = 32 * resolution
  const points = []
  for (let x = extent[0]; x < extent[2] + step; x += step) {
    for (let y = extent[1]; y < extent[3] + step; y += step) {
      const [mx, my] = transform(
        [Math.min(x, extent[2]), Math.min(y, extent[3])],
        projection,
        'EPSG:3857',
      )
      if (!Number.isFinite(mx) || !Number.isFinite(my)) continue
      // Past Web Mercator's latitude limit: the first or last row.
      points.push([
        Math.max(-HALF_WORLD, Math.min(HALF_WORLD, mx)),
        Math.max(-HALF_WORLD, Math.min(HALF_WORLD, my)),
      ])
    }
  }
  if (points.length === 0) return null

  const ys = points.map(([, y]) => y).sort((a, b) => a - b)
  const latitude = Math.atan(Math.sinh(ys[ys.length >> 1] / 6378137))
  const groundResolution = getPointResolution(
    projection,
    resolution,
    center,
    'm',
  )
  const mercatorResolution = groundResolution / Math.cos(latitude)
  const viewZoom = Math.log2(RESOLUTION_Z0 / mercatorResolution)
  let zoom = Math.max(0, Math.min(MAX_ZOOM, Math.floor(viewZoom)))
  for (; zoom >= 0; zoom--) {
    const tileSize = (2 * HALF_WORLD) / 2 ** zoom
    const last = 2 ** zoom - 1
    const index = (v) => Math.min(last, Math.max(0, Math.floor(v / tileSize)))
    const keys = new Set(
      points.map(
        ([x, y]) => `${index(x + HALF_WORLD)}/${index(HALF_WORLD - y)}`,
      ),
    )
    if (keys.size > MAX_TILES && zoom > 0) continue
    const tiles = [...keys]
      .sort()
      .map((key) => [zoom, ...key.split('/').map(Number)])
    return { zoom: viewZoom, tiles, projection }
  }
  return null
}

// Style functions of the label layers, by language: the name in that
// language, else in English, else the local name. The font is the
// style's, Noto Sans (bundled, see the import above).
const NAMES = {
  en: ['coalesce', ['get', 'name_en'], ['get', 'name']],
  fr: ['coalesce', ['get', 'name_fr'], ['get', 'name_en'], ['get', 'name']],
}
// "noto_sans_regular" -> "Noto Sans Regular", which ol-mapbox-style turns
// into the CSS font 'normal 400 <size> "Noto Sans"'.
const cssFontNames = (fonts) =>
  fonts.map((font) =>
    font
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' '),
  )
// Label styles by theme (see overlayTheme.js): VersaTiles' colorful labels,
// or its gray-dark ones over dark basemaps.
const THEMES = { light: labelStyle, dark: labelStyleDark }
const styleFunctions = {}
function labelStyleFunction(language, theme) {
  const lang = language === 'fr' ? 'fr' : 'en'
  const key = `${lang}|${theme === 'dark' ? 'dark' : 'light'}`
  if (!styleFunctions[key]) {
    const style = structuredClone(theme === 'dark' ? THEMES.dark : THEMES.light)
    style.layers.forEach((l) => (l.layout['text-field'] = NAMES[lang]))
    styleFunctions[key] = stylefunction(
      // stylefunction needs a layer; it is only used to hold the style.
      new VectorLayer(),
      style,
      'versatiles-shortbread',
      undefined,
      undefined,
      undefined,
      cssFontNames,
    )
  }
  return styleFunctions[key]
}

// Returns the Places layer.
//   getLanguage: returns the interface language ('en' or 'fr')
//   getTheme:    returns the overlay theme ('light' or 'dark'); call
//                layer.changed() when it changes
//   getFilter:   returns null, or a function (coordinate, tolerance in
//                metres) telling whether a label at a coordinate (map
//                projection) is drawn, e.g. only in Canada (provinceMask.js
//                canadaFilter); call layer.changed() when it changes
export function createPlacesLayer({
  getLanguage,
  getTheme = () => 'light',
  getFilter = () => null,
  zIndex,
  ...properties
}) {
  // Filter tolerance by source layer: places on a river or coast between
  // provinces, and water bodies, lie just outside the outlines a filter may
  // use; country and province names are well inside them.
  const FILTER_TOLERANCE = {
    place_labels: 2000,
    water_polygons_labels: 25000,
    boundary_labels: 0,
  }
  // Filter results by feature, for the filter they were computed with.
  const filtered = new WeakMap()
  const passesFilter = (feature) => {
    const filter = getFilter()
    if (!filter) return true
    let entry = filtered.get(feature)
    if (entry?.[0] !== filter) {
      entry = [
        filter,
        filter(
          feature.getGeometry().getCoordinates(),
          FILTER_TOLERANCE[feature.get('mvt:layer')] ?? 0,
        ),
      ]
      filtered.set(feature, entry)
    }
    return entry[1]
  }
  const source = new VectorSource({ attributions: ATTRIBUTIONS.labels })
  // The view's zoom; the style's zoom ranges and text sizes use it, so
  // labels show exactly when and as VersaTiles shows them.
  let zoom = 0
  const layer = new VectorLayer({
    source,
    zIndex,
    declutter: true,
    // Bigger places first, so they are kept when labels overlap (the
    // styles' symbol-sort-key).
    renderOrder: (a, b) => b.get('population') - a.get('population'),
    style: (feature) =>
      passesFilter(feature)
        ? labelStyleFunction(getLanguage(), getTheme())(
            feature,
            RESOLUTION_Z0 / 2 ** zoom,
          )
        : null,
    ...properties,
  })
  layer.set('placesLayer', true)
  // Labels drawn before the font has loaded use a fallback font; redraw
  // them once it is ready.
  document.fonts
    ?.load('400 16px "Noto Sans"')
    .then(() => layer.changed())
    .catch(() => {})

  let shown = '' // "<projection>|<zoom>|<tiles>" of the features shown
  let request = 0
  const update = async (map) => {
    const view = tilesForView(map.getView(), map.getSize())
    if (!view) return
    const key = `${view.projection.getCode()}|${view.tiles.join(';')}`
    if (key === shown) return
    const id = ++request
    const results = await Promise.allSettled(
      view.tiles.map(([z, x, y]) => loadTile(z, x, y)),
    )
    if (id !== request) return // a newer view took over
    // Labels near a tile edge are in both tiles' buffers.
    const seen = new Set()
    const features = []
    for (const result of results) {
      if (result.status !== 'fulfilled') continue
      for (const { properties, coordinate } of result.value) {
        const [x, y] = coordinate
        const dedupe = `${properties['mvt:layer']}|${properties.name}|${Math.round(x / 2000)}|${Math.round(y / 2000)}`
        if (seen.has(dedupe)) continue
        seen.add(dedupe)
        features.push(
          new Feature({
            ...properties,
            population: Number(properties.population) || 0,
            geometry: new Point(
              transform(coordinate, 'EPSG:3857', view.projection),
            ),
          }),
        )
      }
    }
    zoom = view.zoom
    source.clear(true)
    source.addFeatures(features)
    shown = key
  }

  let listener = null
  layer.on('change:map', () => {
    const map = layer.getMapInternal()
    if (listener) listener.target.un('moveend', listener.fn)
    listener = null
    if (map) {
      const fn = () => update(map)
      map.on('moveend', fn)
      listener = { target: map, fn }
      update(map)
    }
  })
  return layer
}
