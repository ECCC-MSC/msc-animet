// MSC GeoMet Tiles basemap (the "Simplified" basemap entry).
//
// VITE_GEOMET_TILES is a {z}/{x}/{y}.pbf URL template with a CRS
// placeholder for the EPSG code, e.g.
//   /basemap-tiles/geomet-basemap-CRS/{z}/{x}/{y}.pbf
// One tileset per supported projection (EPSG:3857, 3978, 3995 and 4326),
// each with four MVT layers (admin, water, rivers, roads) covering Canada,
// the USA (with Alaska) and Greenland, plus provinces/<prov>.geojson outlines
// used to clip data layers (see provinceMask.js). Natural Earth countries
// (VITE_SIMPLIFIED_BOUNDARIES) fill in the rest of the world.
//
// Each MVT layer gets its own map layer, all sharing one source, so the draw
// order holds across tile edges. Every map layer carries the same
// `layerName` so MapPreviews can find/remove the whole set, and a
// `geometRole` so display options can toggle a role by visibility.

import MVT from 'ol/format/MVT.js'
import TileGrid from 'ol/tilegrid/TileGrid.js'
import VectorTileLayer from 'ol/layer/VectorTile.js'
import VectorTileSource from 'ol/source/VectorTile.js'
import ViewHint from 'ol/ViewHint.js'
import { Fill, Stroke, Style } from 'ol/style'

const URL_TEMPLATE = import.meta.env.VITE_GEOMET_TILES

// Tile grids of the tilesets; must match TILING_SCHEME, TILE_MAXZOOM and the
// rivers' first zoom (RIVER_PRIO_MINZOOMS + ZOOM_OFFSET) in the tiles' build
// script. 512 px tiles.
const TILE_SIZE = 512
const GRIDS = {
  'EPSG:3857': {
    origin: [-20037508.342789244, 20037508.342789244],
    size: 40075016.685578488,
    maxZoom: 10,
    riversMinZoom: 4,
  },
  'EPSG:3978': {
    origin: [-7192737.96, 4484204.83],
    size: 12376013.25,
    maxZoom: 7,
    riversMinZoom: 3,
  },
  'EPSG:3995': {
    origin: [-3299207.53, 3333134.03],
    size: 6598415.06,
    maxZoom: 7,
    riversMinZoom: 2,
  },
  'EPSG:4326': {
    origin: [-180, 90],
    size: 360,
    maxZoom: 10,
    riversMinZoom: 4,
    extent: [-180, -90, 180, 90],
  },
}

// Natural Earth countries covered by the GeoMet tiles. Drawing them would
// fill the lake holes cut into the GeoMet polygons.
const WORLD_SKIP = new Set(['CAN', 'USA', 'GRL'])

// Code, English/French names and lon/lat extent.
export const PROVINCES = {
  AB: ['Alberta', 'Alberta', [-120.0, 48.99, -110.0, 60.0]],
  BC: [
    'British Columbia',
    'Colombie-Britannique',
    [-139.06, 48.31, -114.05, 60.0],
  ],
  MB: ['Manitoba', 'Manitoba', [-102.01, 49.0, -89.0, 60.0]],
  NB: ['New Brunswick', 'Nouveau-Brunswick', [-69.05, 44.57, -63.78, 48.07]],
  NL: [
    'Newfoundland and Labrador',
    'Terre-Neuve-et-Labrador',
    [-67.82, 46.61, -52.64, 60.45],
  ],
  NS: ['Nova Scotia', 'Nouvelle-Écosse', [-66.39, 43.39, -59.69, 47.23]],
  NT: [
    'Northwest Territories',
    'Territoires du Nord-Ouest',
    [-136.49, 60.0, -102.0, 78.76],
  ],
  NU: ['Nunavut', 'Nunavut', [-120.68, 51.17, -61.13, 83.11]],
  ON: ['Ontario', 'Ontario', [-95.16, 41.72, -74.29, 56.85]],
  PE: [
    'Prince Edward Island',
    'Île-du-Prince-Édouard',
    [-64.42, 45.95, -61.98, 47.06],
  ],
  QC: ['Quebec', 'Québec', [-79.77, 45.0, -57.1, 62.59]],
  SK: ['Saskatchewan', 'Saskatchewan', [-110.01, 49.0, -101.36, 60.0]],
  YT: ['Yukon', 'Yukon', [-141.0, 60.0, -124.0, 69.64]],
}
const CANADIAN = new Set(Object.keys(PROVINCES))

// Map details (display options). The live copy is in the Pinia store
// (store.mapDetails).
//   lakes, rivers, roads: which features are drawn.
//   outside: how USA, Alaska, Greenland and the rest of the world are drawn:
//            'full' (exactly like Canada), 'show' (white with light
//            borders, so Canada stands out), 'muted' (grey) or 'hide'.
//   focus:   province code; every other region is muted and its roads hidden.
//   clip:    with a focus, clip data (WMS) layers to that province.
export const MAP_DETAILS_DEFAULTS = Object.freeze({
  lakes: true,
  rivers: false,
  roads: true,
  outside: 'muted',
  focus: '',
  clip: false,
})

// For permalinks made before map details existed (the Simplified basemap was
// country/province fills only): lakes only.
export const LEGACY_MAP_DETAILS = Object.freeze({
  ...MAP_DETAILS_DEFAULTS,
  roads: false,
})

// Permalink/localStorage encoding: "<flags>.<outside>.<focus>", e.g.
// "ld.m." (defaults) or "lc.h.QC". Flags: l lakes, r rivers, d roads,
// c clip; "_" when none is set.
const OUTSIDE_CODES = { full: 'f', show: 's', muted: 'm', hide: 'h' }

export function encodeMapDetails(o) {
  const flags =
    (o.lakes ? 'l' : '') +
      (o.rivers ? 'r' : '') +
      (o.roads ? 'd' : '') +
      (o.clip ? 'c' : '') || '_'
  return [flags, OUTSIDE_CODES[o.outside] || 'm', o.focus || ''].join('.')
}

// Returns null for anything that is not a string.
export function decodeMapDetails(str) {
  if (typeof str !== 'string') return null
  const [flags = '', outside = '', focus = ''] = str.split('.')
  const outsideName = Object.keys(OUTSIDE_CODES).find(
    (k) => OUTSIDE_CODES[k] === outside,
  )
  return {
    lakes: flags.includes('l'),
    rivers: flags.includes('r'),
    roads: flags.includes('d'),
    outside: outsideName || MAP_DETAILS_DEFAULTS.outside,
    focus: CANADIAN.has(focus) ? focus : '',
    clip: flags.includes('c'),
  }
}

export function geometTilesAvailable(crs) {
  return Boolean(URL_TEMPLATE) && crs in GRIDS
}

// URL of a file next to the tiles of crs's tileset, e.g. provinces/QC.geojson.
export function geometTilesFileUrl(crs, path) {
  if (!geometTilesAvailable(crs)) return null
  const url = URL_TEMPLATE.replace('CRS', crs.split(':')[1])
  const i = url.indexOf('{z}')
  return i === -1 ? null : `${url.slice(0, i)}${path}`
}

export function provinceExtent(code) {
  return PROVINCES[code]?.[2]
}

// Base follows the client's basemap specification:
//   Canada: land #FFFFFF, masked (other provinces when one is focused)
//     #CCCCCC, borders #000000;
//   USA, Greenland and the rest of the world: land #FFFFFF or muted
//     #CCCCCC, borders #CCCCCC;
//   ocean and lakes #C8DAE8 (the "Water" background colour; lake fills use
//     the map background colour so lakes read as holes in the land, like
//     the Great Lakes, which are actual holes in the admin polygons), no
//     outline; rivers in the same colour; roads #999999, 1pt;
//   borders 0.75px (1pt was too heavy at national scale).
// Grey and Dark apply the same scheme to their background (water) colours,
// the Grey (#9e9e9e) and Dark (#000000) background swatches: Canada has
// the most contrast with the water and dark (Grey) or light (Dark)
// borders; muted fills sit between land and water, with borders in the
// fill colour; light outside borders are faint; the focused province's
// border is black (Grey) or white (Dark).
//
//   land/landLine          Canada (and the focused province)
//   masked/maskedLine      other provinces while one is focused
//   outsideLine            USA, Greenland, world, shown light
//   outsideMaskedLine      same, muted
//   (shown exactly like Canada, they use land/landLine)
//   outer/outerLine        outside Canada while a province is focused
//   waterLine              lake outline (null: none)
//   river                  river colour (null: the water colour)
const PT = 4 / 3 // 1pt in CSS pixels
const LINE_ROLES = new Set(['worldBorders', 'rivers', 'roads', 'borders'])

// Drawing while the map moves. Lines are drawn as vectors at the current
// resolution ('vector'): 'hybrid' (the default) draws them into tile
// images, which are scaled and blurry at zoom levels between the tile
// grid's. But 'vector' draws every line again on each frame, and each layer
// draws its own tile images: too slow while the map moves (about 8 frames
// per second with the Boundaries overlay, 6 with the basemap too). So
// while the map moves (animations and interactions), each tile source's
// layers make way for one 'hybrid' layer drawing all their features in
// their order (combinedLayer), and the line layers have a 'hybrid' copy
// for when that cannot be (lineOrFillLayers).
// Layers only shown while the map moves are also drawn, unseen, while it is
// still: no tiles load during a move, so theirs have to be ready before.
// They have canvases of their own (className), as drawing them unseen into
// a canvas shared with other layers would show them.
function isMoving(frameState) {
  const hints = frameState.viewHints
  return hints[ViewHint.ANIMATING] > 0 || hints[ViewHint.INTERACTING] > 0
}

// A layer whose drawWhen(moving) returns 'show', 'prepare' (draw unseen) or
// null (do not draw).
class MotionVectorTileLayer extends VectorTileLayer {
  constructor(options) {
    const { drawWhen, ...rest } = options
    super(rest)
    this.drawWhen_ = drawWhen
  }

  render(frameState, target) {
    const draw = this.drawWhen_(isMoving(frameState))
    if (!draw) return null
    const element = super.render(frameState, target)
    return draw === 'show' ? element : null
  }
}

// Options of the layers only shown while the map moves.
const MOVING_OPTIONS = {
  renderMode: 'hybrid',
  whileMoving: true,
  className: 'ol-layer geomet-while-moving',
  // New tile images for tiles already loaded, e.g. at the next zoom level
  // during a zoom.
  updateWhileAnimating: true,
  updateWhileInteracting: true,
}

// Map layers for options (VectorTileLayer options) when the source's layers
// are combined while the map moves if combined() (see combinedLayer): a
// fill layer, shown while the map is still and while it moves without
// combining; or a line layer, 'vector' while still, and its 'hybrid' copy
// while moving without combining. Menu previews (still: true) never move.
function lineOrFillLayers(options, isLine, combined, still = false) {
  if (still) {
    return [
      new VectorTileLayer({
        ...options,
        renderMode: isLine ? 'vector' : 'hybrid',
      }),
    ]
  }
  if (!isLine) {
    return [
      new MotionVectorTileLayer({
        ...options,
        renderMode: 'hybrid',
        drawWhen: (moving) => (moving && combined() ? null : 'show'),
      }),
    ]
  }
  return [
    new MotionVectorTileLayer({
      ...options,
      renderMode: 'vector',
      drawWhen: (moving) => (moving ? null : 'show'),
    }),
    new MotionVectorTileLayer({
      ...options,
      ...MOVING_OPTIONS,
      drawWhen: (moving) => {
        if (combined()) return null
        return moving ? 'show' : 'prepare'
      },
    }),
  ]
}

// The layer drawing, while the map moves and combined() holds, the
// features of layers (the still ones, sharing one source, bottom to top)
// with their styles, where those layers are visible at the resolution.
// zIndex: that of the bottom layer.
function combinedLayer(layers, options, combined) {
  // Copies of the layers' styles with zIndex set to the layer's position.
  const copies = new WeakMap()
  const placed = (style, i) => {
    let byIndex = copies.get(style)
    if (!byIndex) copies.set(style, (byIndex = new Map()))
    if (!byIndex.has(i)) {
      const copy = style.clone()
      copy.setZIndex(i)
      byIndex.set(i, copy)
    }
    return byIndex.get(i)
  }
  const styleFunctions = layers.map((l) => l.getStyleFunction())
  return new MotionVectorTileLayer({
    ...options,
    ...MOVING_OPTIONS,
    source: layers[0].getSource(),
    extent: layers[0].getExtent(),
    zIndex: layers[0].getZIndex(),
    style: (feature, resolution) => {
      const out = []
      layers.forEach((l, i) => {
        if (
          !l.getVisible() ||
          resolution >= l.getMaxResolution() ||
          resolution < l.getMinResolution()
        )
          return
        const style = styleFunctions[i](feature, resolution)
        if (!style) return
        for (const st of Array.isArray(style) ? style : [style]) {
          out.push(placed(st, i))
        }
      })
      return out
    },
    drawWhen: (moving) => {
      if (!combined()) return null
      return moving ? 'show' : 'prepare'
    },
  })
}

const PALETTES = {
  Base: {
    land: '#ffffff',
    landLine: '#000000',
    masked: '#cccccc',
    maskedLine: '#000000',
    outsideLine: '#cccccc',
    outsideMaskedLine: '#cccccc',
    outer: '#cccccc',
    outerLine: '#cccccc',
    focusLine: '#000000',
    road: '#999999',
    waterLine: null,
    river: null,
    lineWidth: 0.75,
    focusWidth: 1,
    roadWidth: PT,
  },
  Grey: {
    land: '#d6d6d6',
    landLine: '#4d4d4d',
    masked: '#b4b4b4',
    maskedLine: '#4d4d4d',
    outsideLine: '#a6a6a6',
    outsideMaskedLine: '#b4b4b4',
    outer: '#b4b4b4',
    outerLine: '#b4b4b4',
    focusLine: '#000000',
    road: '#8c8c8c',
    waterLine: null,
    river: null,
    lineWidth: 0.75,
    focusWidth: 1,
    roadWidth: PT,
  },
  Dark: {
    land: '#4a4a4a',
    landLine: '#c8c8c8',
    masked: '#222222',
    maskedLine: '#c8c8c8',
    outsideLine: '#6a6a6a',
    outsideMaskedLine: '#222222',
    outer: '#222222',
    outerLine: '#222222',
    focusLine: '#ffffff',
    road: '#808080',
    waterLine: null,
    river: null,
    lineWidth: 0.75,
    focusWidth: 1,
    roadWidth: PT,
  },
}

function gridFor(crs) {
  const g = GRIDS[crs]
  const resolutions = []
  for (let z = 0; z <= g.maxZoom; z++) {
    resolutions.push(g.size / TILE_SIZE / 2 ** z)
  }
  const extent = g.extent || [
    g.origin[0],
    g.origin[1] - g.size,
    g.origin[0] + g.size,
    g.origin[1],
  ]
  return {
    extent,
    tileGrid: new TileGrid({
      extent,
      origin: g.origin,
      resolutions,
      tileSize: TILE_SIZE,
    }),
  }
}

// One source per URL, shared by the main map, the menu previews and every
// sub-layer, so each tile is fetched and parsed once.
const sharedSources = new Map()
function sharedSource(url, crs, tileGrid) {
  if (!sharedSources.has(url)) {
    sharedSources.set(
      url,
      new VectorTileSource({
        format: new MVT(),
        url,
        projection: crs,
        tileGrid,
        // Polygons within each MVT layer do not overlap, which lets the
        // renderer batch fills and strokes.
        overlaps: false,
      }),
    )
  }
  return sharedSources.get(url)
}

function buildStyles(colorName, waterRGB) {
  const p = PALETTES[colorName] || PALETTES.Base
  const water =
    waterRGB && waterRGB.length === 3 ? `rgb(${waterRGB.join(',')})` : '#c8dae8'
  // Each fill is outlined in its own colour: neighbouring polygons'
  // anti-aliased edges would otherwise leave a hairline where the
  // background shows through (e.g. between muted US states on Dark), which
  // the borders, drawn separately as vectors, do not always cover.
  const fill = (color) =>
    new Style({
      fill: new Fill({ color }),
      stroke: new Stroke({ color, width: 1 }),
    })
  // Canadian borders are drawn over the others, so shared borders (e.g.
  // Canada-USA) take the Canadian colour; the focused province's on top.
  const line = (color, width, zIndex = 0) =>
    new Style({ stroke: new Stroke({ color, width }), zIndex })
  return {
    // Fills and borders of the GeoMet admin polygons and of the Natural
    // Earth countries (rest of the world, below everything else). GeoMet
    // borders are drawn on top of lakes, rivers and roads.
    landFill: fill(p.land),
    maskedFill: fill(p.masked),
    outerFill: fill(p.outer),
    landBorder: line(p.landLine, p.lineWidth, 1),
    maskedBorder: line(p.maskedLine, p.lineWidth, 1),
    focusBorder: line(p.focusLine, p.focusWidth, 2),
    outsideFullBorder: line(p.landLine, p.lineWidth),
    outsideLandBorder: line(p.outsideLine, p.lineWidth),
    outsideMaskedBorder: line(p.outsideMaskedLine, p.lineWidth),
    outerBorder: line(p.outerLine, p.lineWidth),
    water: new Style({
      fill: new Fill({ color: water }),
      stroke: p.waterLine
        ? new Stroke({ color: p.waterLine, width: 0.5 })
        : undefined,
    }),
    river: line(p.river || water, 0.8),
    road: line(p.road, p.roadWidth),
  }
}

// Returns the map layers for the GeoMet Tiles basemap in crs, bottom to top.
//   world:       Natural Earth countries for the rest of the world:
//                { url, tileGrid, extent }, or null
//   options:     reactive map details (store.mapDetails); read at render time
//   getWaterRGB: returns the current map background colour ([r, g, b])
//   forPreview:  menu thumbnail; skips rivers and roads
export function createGeometLayers({
  crs,
  colorName,
  layerName,
  zIndex,
  world,
  getWaterRGB,
  options,
  forPreview = false,
}) {
  let cacheKey = null
  let styles = null
  const s = () => {
    const rgb = getWaterRGB()
    const key = `${colorName}|${rgb}`
    if (key !== cacheKey) {
      styles = buildStyles(colorName, rgb)
      cacheKey = key
    }
    return styles
  }
  // 'full' | 'land' | 'masked' | 'outer' (muted, outside Canada while a
  // province is focused); 'hide' is handled by the callers.
  const outsideKind = () => {
    if (options.focus) return 'outer'
    if (options.outside === 'full') return 'full'
    return options.outside === 'show' ? 'land' : 'masked'
  }

  // 'full' | 'land' | 'masked' | 'outer' | 'focused' | null (not drawn) for
  // an admin feature.
  const adminKind = (f) => {
    const prov = f.get('prov')
    if (!CANADIAN.has(prov)) {
      if (options.outside === 'hide') return null
      return outsideKind()
    }
    if (!options.focus) return 'land'
    return prov === options.focus ? 'focused' : 'masked'
  }
  const adminFillStyle = (f) => {
    const kind = adminKind(f)
    if (!kind) return null
    return s()[
      kind === 'focused' || kind === 'full' ? 'landFill' : `${kind}Fill`
    ]
  }
  const OUTSIDE_BORDERS = {
    full: 'outsideFullBorder',
    land: 'outsideLandBorder',
    masked: 'outsideMaskedBorder',
    outer: 'outerBorder',
  }
  const borderStyle = (f) => {
    const kind = adminKind(f)
    if (!kind) return null
    if (!CANADIAN.has(f.get('prov'))) return s()[OUTSIDE_BORDERS[kind]]
    return s()[kind === 'focused' ? 'focusBorder' : `${kind}Border`]
  }
  const roadStyle = (f) => {
    const prov = f.get('prov')
    if (!CANADIAN.has(prov) && options.outside === 'hide') return null
    if (options.focus && prov !== options.focus) return null
    return s().road
  }
  const worldFillStyle = (f) => {
    if (WORLD_SKIP.has(f.get('ADM0_A3'))) return null
    const kind = outsideKind()
    return s()[kind === 'full' ? 'landFill' : `${kind}Fill`]
  }
  const worldBorderStyle = (f) =>
    WORLD_SKIP.has(f.get('ADM0_A3'))
      ? null
      : s()[OUTSIDE_BORDERS[outsideKind()]]

  const { extent, tileGrid } = gridFor(crs)
  const source = sharedSource(
    URL_TEMPLATE.replace('CRS', crs.split(':')[1]),
    crs,
    tileGrid,
  )
  // Fills stay 'hybrid': 'vector' clips each tile at its edge, and at
  // fractional zooms the background shows through 1 px seams between
  // tiles. While the map moves, each source's layers are combined into one
  // (see combinedLayer), except with a province in focus: lakes and rivers
  // are then clipped to it (see provinceMask.js), which a layer drawing
  // everything could not be.
  const combined = () => !options.focus
  const layer = (role, layerSource, layerExtent, style, z, extra = {}) =>
    lineOrFillLayers(
      {
        source: layerSource,
        style,
        extent: layerExtent,
        layerName,
        geometTiles: true,
        geometRole: role,
        zIndex: zIndex + z,
        ...extra,
      },
      LINE_ROLES.has(role),
      combined,
      forPreview,
    )
  const sub = (role, mvtLayer, style, z, extra) =>
    layer(
      role,
      source,
      extent,
      (f) => (f.get('layer') === mvtLayer ? style(f) : null),
      z,
      extra,
    )

  // zIndex stays below 0 for the base (Simplified uses -1); fractions keep
  // the sub-layers ordered without colliding with data layers.
  const layers = []
  if (world?.url) {
    const worldSource = sharedSource(world.url, crs, world.tileGrid)
    // Borders under the GeoMet fills, which cover them where the two
    // sources overlap (e.g. along the USA-Mexico border).
    layers.push(
      ...layer('world', worldSource, world.extent, worldFillStyle, -0.5),
      ...layer(
        'worldBorders',
        worldSource,
        world.extent,
        worldBorderStyle,
        -0.45,
      ),
    )
  }
  // Polygons first, then lines: lake outlines, rivers, roads, and the
  // province/state borders on top so lakes never cover them.
  layers.push(
    ...sub('admin', 'admin', adminFillStyle, 0),
    ...sub('lakes', 'water', () => s().water, 0.1),
  )
  if (!forPreview) {
    layers.push(
      // Rivers are only in the tiles from riversMinZoom on (by importance
      // after that); maxResolution keeps the layer out of the render loop
      // before then.
      ...sub('rivers', 'rivers', () => s().river, 0.2, {
        maxResolution:
          tileGrid.getResolution(GRIDS[crs].riversMinZoom) * Math.SQRT2,
      }),
      ...sub('roads', 'roads', roadStyle, 0.3),
    )
  }
  layers.push(...sub('borders', 'admin', borderStyle, 0.4))
  applyVisibility(layers, options)
  if (!forPreview) {
    // One combined layer per source, of the layers shown while still.
    const still = layers.filter((l) => !l.get('whileMoving'))
    for (const s of new Set(still.map((l) => l.getSource()))) {
      layers.push(
        combinedLayer(
          still.filter((l) => l.getSource() === s),
          { layerName, geometTiles: true, geometRole: 'combined' },
          combined,
        ),
      )
    }
  }
  return layers
}

function applyVisibility(layers, options) {
  for (const l of layers) {
    const role = l.get('geometRole')
    if (role === 'world' || role === 'worldBorders')
      l.setVisible(options.outside !== 'hide')
    else if (role in MAP_DETAILS_DEFAULTS) l.setVisible(Boolean(options[role]))
  }
}

// Apply map details to every GeoMet Tiles layer on a map and re-render.
export function refreshGeometLayers(map, options) {
  const layers = map
    .getLayers()
    .getArray()
    .filter((l) => l.get('geometTiles'))
  if (options) applyVisibility(layers, options)
  layers.forEach((l) => l.changed())
}

// Returns the map layers for the Boundaries overlay in crs: the GeoMet admin
// outlines (Canada, USA and Greenland, so shared borders come from one
// source) over the Natural Earth countries for the rest of the world.
//   world: { url, tileGrid, extent } of the Natural Earth countries, or null
//   getStyle: returns the overlay's current styles (halo, then line; their
//             number must not change), read at render time so a new theme
//             (see overlayTheme.js) only needs layer.changed()
//   getOnlyCanada: returns true to draw only the Canadian provinces and
//             territories (with "Outside Canada: Hidden"); also read at
//             render time
//   forPreview: menu thumbnail, never moving
// Each style gets its own layers, so every halo is under every line: within
// a layer, the shared sources let the renderer batch strokes, and a halo
// would cover neighbouring lines (the combined layers drawn while the map
// moves order them by zIndex instead). The roles differ from the
// basemap's so map details never hide them.
export function createGeometBoundaryLayers({
  crs,
  layerName,
  zIndex,
  world,
  getStyle,
  getOnlyCanada = () => false,
  forPreview = false,
}) {
  const { extent, tileGrid } = gridFor(crs)
  const geometSource = sharedSource(
    URL_TEMPLATE.replace('CRS', crs.split(':')[1]),
    crs,
    tileGrid,
  )
  const worldSource = world?.url
    ? sharedSource(world.url, crs, world.tileGrid)
    : null
  // Lines only, 'vector' while the map is still; while it moves, one
  // combined 'hybrid' layer per source instead (see combinedLayer).
  const layer = (role, source, layerExtent, styleFn, z) => [
    new MotionVectorTileLayer({
      source,
      style: styleFn,
      extent: layerExtent,
      layerName,
      geometTiles: true,
      geometRole: role,
      zIndex: zIndex + z,
      renderMode: 'vector',
      drawWhen: (moving) => (moving ? null : 'show'),
    }),
  ]
  const layers = []
  getStyle().forEach((_, i) => {
    if (worldSource) {
      layers.push(
        ...layer(
          'boundariesWorld',
          worldSource,
          world.extent,
          (f) =>
            WORLD_SKIP.has(f.get('ADM0_A3')) || getOnlyCanada()
              ? null
              : getStyle()[i],
          i * 0.1,
        ),
      )
    }
    layers.push(
      ...layer(
        'boundaries',
        geometSource,
        extent,
        (f) =>
          f.get('layer') === 'admin' &&
          (CANADIAN.has(f.get('prov')) || !getOnlyCanada())
            ? getStyle()[i]
            : null,
        i * 0.1 + 0.05,
      ),
    )
  })
  // Menu previews never move.
  const sources = forPreview ? [] : new Set(layers.map((l) => l.getSource()))
  for (const source of sources) {
    layers.push(
      combinedLayer(
        layers.filter((l) => l.getSource() === source),
        { layerName, geometTiles: true, geometRole: 'boundariesCombined' },
        () => true,
      ),
    )
  }
  return layers
}
