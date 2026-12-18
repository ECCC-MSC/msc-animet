<template>
  <div class="map-previews">
    <template v-for="section in sections" :key="section.title">
      <v-divider class="my-3"></v-divider>
      <section class="menu-section">
        <div class="menu-section-title">{{ $t(section.title) }}</div>
        <div
          v-for="source in section.sources"
          :key="source"
          class="source-group"
        >
          <div v-if="section.sources.length > 1" class="source-label">
            {{ $t(source) }}
          </div>
          <div
            class="tile-grid"
            :class="{ swatches: sources[source].type === 'background' }"
          >
            <template
              v-for="(colorValue, colorName) in sources[source].colors"
              :key="`${source}-${colorName}`"
            >
              <div
                v-if="Array.isArray(colorValue) || colorValue.displayCondition"
                class="tile"
                :class="{
                  selected: isSelected(source, colorName, sources[source].type),
                }"
                :title="$t(colorName)"
              >
                <div class="tile-frame">
                  <div
                    v-if="source !== 'Others'"
                    :ref="`${source}-${colorName}`"
                    class="tile-map"
                  ></div>
                  <img
                    v-else
                    :src="getPreviewImage()"
                    :alt="$t(colorName)"
                    class="tile-map tile-image"
                    @click="handleOthersSelection(colorName)"
                  />
                  <v-icon
                    v-if="isSelected(source, colorName, sources[source].type)"
                    class="tile-check"
                    color="primary"
                    size="18"
                  >
                    mdi-check-circle
                  </v-icon>
                </div>
                <span class="tile-label">{{ $t(colorName) }}</span>
              </div>
            </template>
          </div>
          <map-details v-if="source === 'Simplified' && showMapDetails" />
        </div>
      </section>
    </template>
  </div>
</template>

<script>
import { apply as olmsApply } from 'ol-mapbox-style'
import { applyTransform } from 'ol/extent.js'
import { get as getProjection, getTransform } from 'ol/proj.js'
import { Circle, Fill, Stroke, Style, Text } from 'ol/style'
import Map from 'ol/Map'
import MVT from 'ol/format/MVT.js'
import TileGrid from 'ol/tilegrid/TileGrid.js'
import VectorTileLayer from 'ol/layer/VectorTile.js'
import VectorTileSource from 'ol/source/VectorTile.js'
import View from 'ol/View'

import {
  createGeometBoundaryLayers,
  createGeometLayers,
  geometTilesAvailable,
  refreshGeometLayers,
} from '@/utils/geometTiles.js'
import {
  attachFocusClip,
  canadaFilter,
  FOCUS_CLIPPED_ROLES,
} from '@/utils/provinceMask.js'
import {
  OSM_VARIANTS,
  osmLayer,
  osmVariantName,
  showOsmVariant,
} from '@/utils/versatiles.js'
import { createPlacesLayer } from '@/utils/versatilesLabels.js'
import { overlayTheme } from '@/utils/overlayTheme.js'

// Last zoom of the Natural Earth tilesets (VITE_SIMPLIFIED_BOUNDARIES); must
// match MAXZOOM in their build script. Closer views overzoom its tiles.
const WORLD_MAX_ZOOM = 8

export default {
  inject: ['store'],
  data() {
    return {
      backgroundColor: null,
      basemapSelection: null,
      defaultZoomLevels: {
        'EPSG:3857': 0.2,
        'EPSG:3978': 3.3,
        'EPSG:3995': 2.95,
        'EPSG:4326': 0.95,
      },
      isMapColored: false,
      isUserInitiated: false,
      maps: {},
      overlay: null,
      previewWaterRGB: null,
      selections: {
        base: null,
        background: null,
        overlays: [],
      },
      styleApplied: false,
      sources: {
        OSM: {
          callback: this.osmInit,
          displayCondition: true,
          title: true,
          type: 'base',
          // VersaTiles styles and satellite imagery (see versatiles.js).
          colors: Object.fromEntries(
            Object.entries(OSM_VARIANTS).map(([name, v]) => [name, v.rgb]),
          ),
        },
        Simplified: {
          callback: this.simplifiedInit,
          displayCondition: import.meta.env.VITE_SIMPLIFIED_BOUNDARIES,
          subtitle: 'Fill',
          title: true,
          type: 'base',
          zIndex: -1,
          colors: {
            Base: [
              new Style({
                stroke: new Stroke({
                  color: 'rgb(0,0,0)',
                  width: 0.6,
                }),
                fill: new Fill({
                  color: 'rgb(255,255,255)',
                }),
              }),
            ],
            Grey: [
              new Style({
                stroke: new Stroke({
                  color: 'rgb(0,0,0)',
                  width: 0.6,
                }),
                fill: new Fill({
                  color: 'rgb(158,158,158)',
                }),
              }),
            ],
            Dark: [
              new Style({
                stroke: new Stroke({
                  color: 'rgb(255,255,255)',
                  width: 0.6,
                }),
                fill: new Fill({
                  color: 'rgb(0,0,0)',
                }),
              }),
            ],
          },
        },
        NoBasemap: {
          callback: this.noBasemapInit,
          displayCondition: true,
          subtitle: 'NoBasemap',
          title: false,
          type: 'background',
          colors: {
            Water: [200, 218, 232],
            White: [255, 255, 255],
            Grey: [158, 158, 158],
            Dark: [0, 0, 0],
          },
        },
        Others: {
          callback: null,
          displayCondition: ['EPSG:3857', 'EPSG:3978'].includes(
            this.store.getCurrentCRS,
          ),
          title: true,
          type: 'base',
          colors: {
            CBMT: [null, null, null],
          },
        },
        Overlay: {
          callback: this.simplifiedInit,
          displayCondition: true,
          title: true,
          type: 'overlays',
          colors: {
            // Halo, then line, by overlay theme (see overlayTheme.js): a
            // black line over light basemaps, a white one over dark ones.
            Boundaries: {
              style: {
                light: [
                  new Style({
                    stroke: new Stroke({ color: 'white', width: 1.6 }),
                    fill: new Fill({ color: 'rgba(255,255,255,0)' }),
                  }),
                  new Style({
                    stroke: new Stroke({ color: 'black', width: 1.2 }),
                  }),
                ],
                dark: [
                  new Style({
                    stroke: new Stroke({
                      color: 'rgba(0,0,0,0.85)',
                      width: 1.6,
                    }),
                    fill: new Fill({ color: 'rgba(0,0,0,0)' }),
                  }),
                  new Style({
                    stroke: new Stroke({ color: 'white', width: 1.2 }),
                  }),
                ],
              },
              displayCondition: import.meta.env.VITE_SIMPLIFIED_BOUNDARIES,
              zIndex: 999,
            },
            // VersaTiles labels (see versatilesLabels.js).
            Places: {
              style: null,
              displayCondition: true,
              zIndex: 1000,
            },
          },
        },
      },
      tilegrids: {
        'EPSG:3857': this.buildTilegrid([
          -20037508.34, -20037508.34, 20037508.34, 20037508.34,
        ]),
        'EPSG:3978': this.buildTilegrid([
          -7192737.96, -3004297.73, 5183275.29, 4484204.83,
        ]),
        'EPSG:3995': this.buildTilegrid([
          -3299207.53, -3333134.03, 3299207.53, 3333134.03,
        ]),
        'EPSG:4326': this.buildTilegrid([-180, -90, 180, 90], 512),
      },
      vectorRefs: [],
    }
  },
  mounted() {
    this.emitter.on('permalinkColor', this.setMapIsColored)
    this.initializeMaps()
  },
  beforeUnmount() {
    this.emitter.off('permalinkColor', this.setMapIsColored)
  },
  computed: {
    activeBasemap() {
      const basemap = this.store.getBasemap
      if (!basemap) {
        this.store.setBasemap('OSM')
        return this.store.getBasemap
      }

      const sources = Object.keys(this.sources).filter(
        (source) => this.sources[source].displayCondition,
      )
      for (const source of sources) {
        if (source === basemap.split('-')[0]) {
          return basemap
        } else if (Object.keys(this.sources[source].colors).includes(basemap)) {
          return basemap
        }
      }
      this.store.setBasemap('OSM')
      return this.store.getBasemap
    },
    activeOverlays() {
      return this.store.getOverlays
    },
    crsList() {
      return this.store.getCrsList
    },
    currentCRS() {
      return this.store.getCurrentCRS
    },
    rgb() {
      return this.store.getRGB
    },
    mapDetails() {
      return this.store.getMapDetails
    },
    // Light or dark Places and Boundaries overlays (see overlayTheme.js).
    overlaysTheme() {
      return overlayTheme(this.store.getBasemap, this.rgb)
    },
    // "Outside Canada: Hidden" on the GeoMet Tiles basemap: the Places and
    // Boundaries overlays leave out what is outside Canada too.
    hiddenOutsideCanada() {
      return (
        this.mapDetails.outside === 'hide' &&
        String(this.store.getBasemap).startsWith('Simplified')
      )
    },
    // What the overlays shown outside Canada depend on (canadaFilter).
    overlaysFilterState() {
      return [
        this.mapDetails.outside,
        this.store.getBasemap,
        this.currentCRS,
      ].join('|')
    },
    // Menu sections, in display order, with the sources that are available.
    sections() {
      return [
        { title: 'Basemap', sources: ['OSM', 'Simplified', 'Others'] },
        { title: 'NoBasemap', sources: ['NoBasemap'] },
        { title: 'Overlay', sources: ['Overlay'] },
      ]
        .map((section) => ({
          ...section,
          sources: section.sources.filter(
            (source) => this.sources[source].displayCondition,
          ),
        }))
        .filter((section) => section.sources.length > 0)
    },
    showMapDetails() {
      return (
        geometTilesAvailable(this.currentCRS) &&
        this.activeBasemap.startsWith('Simplified')
      )
    },
  },
  watch: {
    // Places labels follow the interface language.
    '$i18n.locale'() {
      this.redrawOverlays((l) => l.get('placesLayer'))
    },
    overlaysFilterState() {
      this.redrawOverlays(
        (l) =>
          l.get('placesLayer') || l.get('layerName') === 'Overlay-Boundaries',
      )
    },
    overlaysTheme() {
      this.redrawOverlays(
        (l) =>
          l.get('placesLayer') || l.get('layerName') === 'Overlay-Boundaries',
      )
    },
    rgb() {
      if (Object.keys(this.$mapCanvas.mapObj).length !== 0) {
        refreshGeometLayers(this.$mapCanvas.mapObj)
      }
    },
    mapDetails: {
      deep: true,
      handler(options) {
        if (Object.keys(this.$mapCanvas.mapObj).length !== 0) {
          refreshGeometLayers(this.$mapCanvas.mapObj, options)
        }
        Object.values(this.maps).forEach((map) =>
          refreshGeometLayers(map, options),
        )
      },
    },
    currentCRS() {
      this.sources.Others.displayCondition = [
        'EPSG:3857',
        'EPSG:3978',
      ].includes(this.currentCRS)
      this.updateProjection()
    },
    basemapSelection: {
      deep: true,
      handler(newSel, oldSel) {
        const newSource = newSel.split('-')[0]
        const colorName = newSel.split('-')[1]
        const colors = this.sources[newSource].colors[colorName]
        if (oldSel !== null && oldSel.split('-')[1] === 'CBMT') {
          this.removeCBMTStyle(this.$mapCanvas.mapObj)
        }
        if (newSource === 'Simplified') {
          if (oldSel !== null && oldSel.split('-')[0] === newSource) {
            this.toggleVectorLayerStyle(
              colors,
              newSource,
              oldSel.split('-')[1],
              colorName,
              this.sources[newSource].zIndex,
            )
          } else {
            this.toggleVectorLayer(colors, newSource, colorName)
          }
        } else if (oldSel !== null && oldSel.split('-')[0] === 'Simplified') {
          this.toggleVectorLayer(
            null,
            oldSel.split('-')[0],
            oldSel.split('-')[1],
          )
        }
        if (newSource === 'OSM') {
          if (newSel.split('-')[1] === 'Base') {
            this.coloredBasemapHandler(false)
          } else {
            this.coloredBasemapHandler(true)
          }
        } else if (newSource === 'Others' && colorName === 'CBMT') {
          this.cbmtStyle(this.$mapCanvas.mapObj)
        }
        this.selections.base = newSel
      },
    },
    selections: {
      deep: true,
      handler(newSel) {
        let backgroundColor
        if (newSel.background) {
          const name = newSel.background.split('-')[1]
          if (name === 'other') {
            backgroundColor = this.rgb
          } else {
            backgroundColor =
              this.sources.NoBasemap.colors[newSel.background.split('-')[1]]
          }
        } else {
          if (!newSel.background && !newSel.base) {
            return
          }
          // Base, Satellite and Others have no matching background colour.
          backgroundColor =
            this.sources.NoBasemap.colors[newSel.base.split('-')[1]]
          if (!backgroundColor || newSel.base.split('-')[0] === 'Others') {
            backgroundColor = this.sources.NoBasemap.colors['Water']
          }
        }
        this.vectorRefs.forEach((targetRef) => {
          targetRef.style.backgroundColor = `rgb(${backgroundColor[0]},${backgroundColor[1]},${backgroundColor[2]})`
        })
        this.previewWaterRGB = backgroundColor
        Object.values(this.maps).forEach((map) => refreshGeometLayers(map))

        if (this.isUserInitiated) {
          this.saveUserBasemapPreference(newSel, backgroundColor)
          this.isUserInitiated = false
        }
      },
    },
    '$mapCanvas.mapObj': {
      handler(newVal, oldVal) {
        if (
          Object.keys(oldVal).length === 0 &&
          Object.keys(newVal).length !== 0 &&
          this.activeBasemap === 'OSM'
        ) {
          if (this.isMapColored) {
            for (const [colorName, values] of Object.entries(
              this.sources[this.activeBasemap].colors,
            )) {
              if (values.every((value, index) => value === this.rgb[index])) {
                this.basemapSelection = `${this.activeBasemap}-${colorName}`
                break
              }
            }
            this.coloredBasemapHandler(true)
          } else {
            this.basemapSelection = 'OSM-Base'
          }
        } else {
          const sourceColors = this.sources['NoBasemap'].colors
          const colorName =
            Object.keys(sourceColors).find((color) => {
              return sourceColors[color].every(
                (value, idx) => value === this.rgb[idx],
              )
            }) || 'other'

          if (this.activeBasemap.includes('-')) {
            const [basemap, name] = this.activeBasemap.split('-')
            const backgroundObj = {
              basemap: basemap,
              name: name,
            }
            this.basemapSelection = this.activeBasemap
            this.backgroundColor = {
              name: colorName,
              values: this.rgb,
            }
            this.whiteBasemapHandler(false, backgroundObj)
          } else if (!Object.keys(this.sources).includes(this.activeBasemap)) {
            const backgroundObj = {
              basemap: 'Others',
              name: this.activeBasemap,
            }
            this.basemapSelection = `Others-${this.activeBasemap}`
            this.whiteBasemapHandler(false, backgroundObj)
          } else {
            const backgroundObj = {
              basemap: this.activeBasemap,
              name: colorName,
            }
            this.basemapSelection = `${this.activeBasemap}-${colorName}`
            this.whiteBasemapHandler(false, backgroundObj)
          }
        }
        if (this.activeOverlays.length !== 0) {
          this.activeOverlays.forEach((overlay) => {
            const source = 'Overlay'
            const overlayName = overlay
            const overlayParams = this.sources[source].colors[overlayName]
            const overlayStyle = overlayParams.style
            const overlayCondition = overlayParams.displayCondition
            if (!overlayCondition) {
              return
            }

            this.selections.overlays.push(`Overlay-${overlay}`)
            this.toggleVectorLayer(
              overlayStyle,
              source,
              overlayName,
              overlayCondition,
            )
          })
          this.emitter.emit('updatePermalink')
        }
      },
    },
  },
  methods: {
    buildTilegrid(extent, tileSize = 256) {
      const maxDimension = extent[2] - extent[0]
      const resolutions = Array.from(
        { length: WORLD_MAX_ZOOM + 1 },
        (_, i) => maxDimension / tileSize / Math.pow(2, i),
      )
      const origin = [extent[0], extent[3]]

      return new TileGrid({
        extent,
        origin,
        resolutions,
        tileSize: [tileSize, tileSize],
      })
    },
    // OSM basemap option: flag false is Base, true the option matching
    // the colour code in store.rgb (see OSM_VARIANTS).
    coloredBasemapHandler(flag) {
      const map = this.$mapCanvas.mapObj
      if (!map.getLayers().item(0).get('visible')) {
        this.whiteBasemapHandler(true)
      }
      this.isMapColored = flag
      showOsmVariant(map, flag ? osmVariantName(this.rgb) : 'Base')

      this.store.setRGB(this.isMapColored ? this.rgb : [])
      this.emitter.emit('updatePermalink')
    },
    getPreviewImage() {
      const crsNumber = this.currentCRS.split(':')[1]
      return new URL(
        `../../../assets/previews/CBMT-${crsNumber}.png`,
        import.meta.url,
      ).href
    },
    initializeMaps() {
      Object.entries(this.sources).forEach(([source, params]) => {
        if (params.displayCondition && params.callback) {
          Object.entries(params.colors).forEach(([colorName, value]) => {
            let colorValue = value
            if (source === 'Overlay') {
              if (value.displayCondition) {
                colorValue = value.style
              } else {
                return
              }
            }
            const targetRef = `${source}-${colorName}`
            const color = {
              name: colorName,
              value: colorValue,
            }
            this.maps[`${source}-${colorName}`] = this.initMap(
              targetRef,
              color,
              source,
              params.callback,
            )
          })
        }
      })
    },
    getUserSelectedOverlays() {
      const stored = localStorage.getItem('user-overlays')
      return stored ? JSON.parse(stored) : []
    },
    saveUserBasemapPreference(selections, backgroundColor) {
      let basename
      if (selections.base.includes('NoBasemap')) {
        basename = '0'
      } else if (!selections.base.includes('OSM')) {
        basename = selections.base
      }

      if (selections.base === 'OSM-Base') {
        localStorage.setItem('user-basemap', JSON.stringify(null))
      } else if (selections.base.startsWith('OSM-')) {
        // The option's colour code (see OSM_VARIANTS).
        const variant = OSM_VARIANTS[selections.base.split('-')[1]]
        localStorage.setItem(
          'user-basemap',
          JSON.stringify([basename, variant.rgb.join()]),
        )
      } else if (selections.base === 'Others-CBMT') {
        localStorage.setItem(
          'user-basemap',
          JSON.stringify([basename.split('-')[1], null]),
        )
      } else {
        localStorage.setItem(
          'user-basemap',
          JSON.stringify([basename, backgroundColor.join()]),
        )
      }
    },
    // Redraws the layers matching test, on the map and the menu previews.
    redrawOverlays(test) {
      ;[this.$mapCanvas.mapObj, ...Object.values(this.maps)].forEach((map) =>
        map
          ?.getLayers?.()
          .getArray()
          .filter(test)
          .forEach((l) => l.changed()),
      )
    },
    findLayers(map, layerName) {
      return map
        .getLayers()
        .getArray()
        .filter((l) => l.get('layerName') === layerName)
    },
    // A basemap/overlay entry can map to several map layers (the MSC GeoMet
    // Tiles basemap has one per MVT layer, plus Natural Earth for the rest of
    // the world; the Boundaries overlay has GeoMet outlines plus Natural
    // Earth); they all share the same layerName.
    createBaseLayers(
      colors,
      source,
      colorName,
      displayCondition = undefined,
      forPreview = false,
    ) {
      if (source === 'Overlay' && colorName === 'Places') {
        return [
          createPlacesLayer({
            getLanguage: () => this.$i18n.locale,
            getTheme: () => this.overlaysTheme,
            // With "Outside Canada: Hidden", only labels in Canada.
            getFilter: () =>
              canadaFilter(this.store, () =>
                this.redrawOverlays((l) => l.get('placesLayer')),
              ),
            zIndex: this.sources[source].colors[colorName].zIndex,
            layerName: `${source}-${colorName}`,
          }),
        ]
      }
      const geomet = geometTilesAvailable(this.currentCRS)
      if (source === 'Overlay' && colorName === 'Boundaries' && geomet) {
        const worldUrl =
          displayCondition || this.sources.Simplified.displayCondition
        return createGeometBoundaryLayers({
          crs: this.currentCRS,
          layerName: `${source}-${colorName}`,
          zIndex: this.sources[source].colors[colorName].zIndex,
          world: worldUrl
            ? {
                url: worldUrl.replace('CRS', this.currentCRS.split(':')[1]),
                ...this.vectorTileGrid(),
              }
            : null,
          getStyle: () => colors[this.overlaysTheme],
          getOnlyCanada: () => this.hiddenOutsideCanada,
          forPreview,
        })
      }
      if (source === 'Simplified' && geomet) {
        const worldUrl =
          displayCondition || this.sources[source].displayCondition
        const layers = createGeometLayers({
          crs: this.currentCRS,
          colorName,
          layerName: `${source}-${colorName}`,
          zIndex: this.sources[source].zIndex,
          world: worldUrl
            ? {
                url: worldUrl.replace('CRS', this.currentCRS.split(':')[1]),
                ...this.vectorTileGrid(),
              }
            : null,
          getWaterRGB: forPreview ? () => this.previewWaterRGB : () => this.rgb,
          options: this.mapDetails,
          forPreview,
        })
        // Lakes and rivers are not tied to a province in the tiles: hide
        // them outside the focused province by clipping.
        layers
          .filter((l) => FOCUS_CLIPPED_ROLES.has(l.get('geometRole')))
          .forEach((l) => attachFocusClip(l, this.store))
        return layers
      }
      // Themed styles (Boundaries) are picked at render time.
      const style =
        colors && !Array.isArray(colors) && colors.light
          ? () => colors[this.overlaysTheme]
          : colors
      return [
        this.createVectorLayer(style, source, colorName, displayCondition),
      ]
    },
    toggleVectorLayer(colors, source, colorName, displayCondition = undefined) {
      const map = this.$mapCanvas.mapObj
      const layers = this.findLayers(map, `${source}-${colorName}`)
      if (layers.length === 0) {
        this.createBaseLayers(
          colors,
          source,
          colorName,
          displayCondition,
        ).forEach((l) => map.addLayer(l))
      } else {
        layers.forEach((l) => map.removeLayer(l))
      }
    },
    toggleVectorLayerStyle(colors, source, oldColorName, newColorName, zIndex) {
      const map = this.$mapCanvas.mapObj
      const oldLayers = this.findLayers(map, `${source}-${oldColorName}`)
      if (oldLayers.some((l) => l.get('geometTiles'))) {
        oldLayers.forEach((l) => map.removeLayer(l))
        this.createBaseLayers(colors, source, newColorName).forEach((l) =>
          map.addLayer(l),
        )
        return
      }
      const layer = oldLayers[0]
      layer.setStyle(colors)
      layer.setProperties({
        layerName: `${source}-${newColorName}`,
      })
      layer.setZIndex(zIndex)
    },
    // Tile grid and layer extent of the Natural Earth tilesets
    // (VITE_SIMPLIFIED_BOUNDARIES) in the current CRS.
    vectorTileGrid() {
      let extent
      const tileGrid = this.tilegrids[this.currentCRS]
      if (this.currentCRS === 'EPSG:3995') {
        extent = [-3299207.53, -3333134.03, 3299207.53, 3333134.03]
      } else if (this.currentCRS === 'EPSG:3978') {
        extent = [-7192737.96, -3004297.73, 5183275.29, 4484204.83]
      }
      return { extent, tileGrid }
    },
    createVectorLayer(colors, source, colorName, displayCondition = undefined) {
      displayCondition =
        displayCondition || this.sources[source].displayCondition
      const sourceValues = this.sources[source]
      const zIndex =
        sourceValues.zIndex || sourceValues.colors[colorName].zIndex
      const { extent, tileGrid } = this.vectorTileGrid()
      return new VectorTileLayer({
        source: new VectorTileSource({
          format: new MVT(),
          url: displayCondition.replace('CRS', this.currentCRS.split(':')[1]),
          tileGrid: tileGrid,
          projection: this.currentCRS,
        }),
        extent: extent,
        style: colors,
        layerName: `${source}-${colorName}`,
        zIndex: zIndex,
      })
    },
    noBasemapInit(previewMap, target, color, _) {
      const targetRef = this.$refs[target][0]

      targetRef.style.backgroundColor = `rgb(${color.value[0]},${color.value[1]},${color.value[2]})`

      previewMap.on('click', () => {
        this.isUserInitiated = true
        this.backgroundColor = { name: color.name, values: color.value }
        let background
        if (this.basemapSelection.split('-')[0] !== 'Others') {
          background = {
            basemap: this.basemapSelection.split('-')[0],
            name: this.basemapSelection.split('-')[1],
          }
        } else {
          background = {
            basemap: 'NoBasemap',
            name: color.name,
          }
        }
        this.whiteBasemapHandler(false, background)
      })

      return previewMap
    },
    simplifiedInit(previewMap, target, color, source) {
      const sourceValues = this.sources[source]
      const style = sourceValues.colors[color.name]
      const displayCondition =
        style.displayCondition || sourceValues.displayCondition
      this.createBaseLayers(
        color.value,
        source,
        color.name,
        displayCondition,
        true,
      ).forEach((l) => previewMap.addLayer(l))
      this.vectorRefs.push(this.$refs[target][0])

      const background = {
        basemap: source,
        name: color.name,
      }
      previewMap.on('click', () => {
        const currentBase = this.selections.base
        if (source === 'Overlay') {
          const index = this.selections.overlays.indexOf(
            `${source}-${color.name}`,
          )
          if (index !== -1) {
            this.selections.overlays.splice(index, 1)
          } else {
            this.selections.overlays.push(`${source}-${color.name}`)
          }
          this.toggleVectorLayer(
            color.value,
            source,
            color.name,
            displayCondition,
          )
          this.store.toggleOverlay(color.name)
          const overlayPreferences = this.getUserSelectedOverlays()
          const overlayPreferenceIndex = overlayPreferences.indexOf(color.name)
          if (this.activeOverlays.includes(color.name)) {
            if (overlayPreferenceIndex === -1) {
              overlayPreferences.push(color.name)
            }
          } else {
            if (overlayPreferenceIndex !== -1) {
              overlayPreferences.splice(overlayPreferenceIndex, 1)
            }
          }
          localStorage.setItem(
            'user-overlays',
            JSON.stringify(overlayPreferences),
          )
          this.emitter.emit('updatePermalink')
        } else if (currentBase === `${source}-${color.name}`) {
          this.isUserInitiated = true
          this.selections.base = this.selections.background
          this.basemapSelection = this.selections.background
          this.store.setBasemap('NoBasemap')
          this.emitter.emit('updatePermalink')
        } else {
          this.isUserInitiated = true
          this.whiteBasemapHandler(false, background)
        }
      })

      return previewMap
    },
    osmInit(previewMap, _, color, source) {
      previewMap.addLayer(osmLayer(color.name))
      previewMap.on('click', () => {
        this.isUserInitiated = true
        const newSelection = `${source}-${color.name}`
        if (!color.value.every((item) => item === null)) {
          this.store.setRGB(color.value)
        }
        this.basemapSelection = newSelection
      })
      return previewMap
    },
    cbmtStyle(map) {
      const tileServerUrl =
        this.currentCRS === 'EPSG:3857'
          ? 'https://tiles.arcgis.com/tiles/HsjBaDykC1mjhXz9/arcgis/rest/services/CBMT_CBCT_3857_V_OSM/VectorTileServer'
          : 'https://tiles.arcgis.com/tiles/HsjBaDykC1mjhXz9/arcgis/rest/services/CBMT_CBCT_3978_V_OSM/VectorTileServer'
      const styleURL =
        this.currentCRS === 'EPSG:3857'
          ? 'https://www.arcgis.com/sharing/rest/content/items/800d755712e8415aab301b9d55bc2800/resources/styles/root.json'
          : 'https://www.arcgis.com/sharing/rest/content/items/708e92c1f00941e3af3dd3c092ae4a0a/resources/styles/root.json'

      fetch(tileServerUrl + '?f=json')
        .then((response) => response.json())
        .then((metadata) => {
          const tileInfo = metadata.tileInfo
          const fullExtent = metadata.fullExtent
          const resolutions = tileInfo.lods.map((lod) => lod.resolution)

          const tileGrid = new TileGrid({
            extent: [
              fullExtent.xmin,
              fullExtent.ymin,
              fullExtent.xmax,
              fullExtent.ymax,
            ],
            origin: [tileInfo.origin.x, tileInfo.origin.y],
            resolutions: resolutions,
            tileSize: [tileInfo.rows, tileInfo.cols],
          })

          return fetch(styleURL)
            .then((response) => response.json())
            .then((styleJson) => {
              return olmsApply(map, styleJson, {
                resolutions: tileInfo.lods.map((lod) => lod.resolution),
              }).then((appliedMap) => {
                const layer = this.findCBMTLayer(appliedMap)
                if (layer instanceof VectorTileLayer) {
                  const newSource = new VectorTileSource({
                    format: new MVT(),
                    url: tileServerUrl + '/tile/{z}/{y}/{x}.pbf',
                    tileGrid: tileGrid,
                  })
                  layer.setSource(newSource)
                  layer.setZIndex(-1)
                }
              })
            })
        })
        .catch((error) => {
          console.error('Error loading vector tile style:', error)

          const fallbackLayer = new VectorTileLayer({
            source: new VectorTileSource({
              format: new MVT(),
              url: tileServerUrl + '/tile/{z}/{y}/{x}.pbf',
            }),
          })
          fallbackLayer.setZIndex(-1)
          map.addLayer(fallbackLayer)
        })
      const target = map.getTargetElement()
      target.style.backgroundColor = 'rgb(191,233,255)'
    },
    findCBMTLayer(map) {
      const layers = map.getLayers().getArray()
      return layers.find((layer) => {
        const source = layer.getSource()
        if (source && source.getUrls) {
          const urls = source.getUrls()
          return urls && urls.some((url) => url.includes('CBMT_CBCT'))
        }
        return false
      })
    },
    removeCBMTStyle(map) {
      const layerToRemove = this.findCBMTLayer(map)
      if (layerToRemove) {
        map.removeLayer(layerToRemove)
        this.styleApplied = false
      }
    },
    handleOthersSelection(colorName) {
      if (this.styleApplied) return
      this.isUserInitiated = true
      const newSelection = `Others-${colorName}`
      this.basemapSelection = newSelection

      const background = {
        basemap: 'Others',
        name: colorName,
      }
      this.whiteBasemapHandler(false, background)
      this.styleApplied = true
    },
    initMap(target, color, source, callback) {
      const newProjection = getProjection(this.currentCRS)
      const fromLonLat = getTransform('EPSG:4326', newProjection)
      const worldExtent = this.crsList[this.currentCRS]
      newProjection.setWorldExtent(worldExtent)
      const projExtent = applyTransform(worldExtent, fromLonLat, undefined, 8)
      newProjection.setExtent(projExtent)

      let center
      if (this.currentCRS === 'EPSG:3995') {
        center = [-60000, -500000]
      } else {
        center = fromLonLat([-90, 55])
      }

      let previewMap = new Map({
        target: this.$refs[target][0],
        layers: [],
        view: new View({
          center: center,
          minZoom: this.defaultZoomLevels[this.currentCRS],
          maxZoom: this.defaultZoomLevels[this.currentCRS],
          projection: this.currentCRS,
          zoom: this.defaultZoomLevels[this.currentCRS],
        }),
        pixelRatio: 1,
        controls: [],
        interactions: [],
      })
      previewMap.sourceName = source

      previewMap = callback(previewMap, target, color, source)

      return previewMap
    },
    isSelected(source, colorName, typeSel) {
      const value = `${source}-${colorName}`

      if (typeSel === 'overlays') {
        return this.selections[typeSel].includes(value)
      } else {
        return this.selections[typeSel] === value
      }
    },
    setMapIsColored() {
      this.isMapColored = true
    },
    updateMap(map) {
      // Simplified basemap and Boundaries overlay layers are rebuilt rather
      // than re-sourced: whether they use MSC GeoMet Tiles, and their layer
      // set, depend on the projection.
      const rebuilt = (layerName) =>
        layerName === 'Overlay-Boundaries' ||
        layerName.split('-')[0] === 'Simplified'
      const rebuiltNames = new Set()
      map
        .getLayers()
        .getArray()
        .slice()
        .forEach((layer) => {
          const layerName = layer.get('layerName')
          if (layerName && rebuilt(layerName)) {
            rebuiltNames.add(layerName)
            map.removeLayer(layer)
          }
        })
      rebuiltNames.forEach((layerName) => {
        const [source, colorName] = layerName.split('-')
        const params = this.sources[source].colors[colorName]
        this.createBaseLayers(
          source === 'Overlay' ? params.style : params,
          source,
          colorName,
          source === 'Overlay' ? params.displayCondition : undefined,
          map !== this.$mapCanvas.mapObj,
        ).forEach((l) => map.addLayer(l))
      })

      map
        .getLayers()
        .getArray()
        .forEach((layer) => {
          if (layer instanceof VectorTileLayer) {
            const layerName = layer.get('layerName')
            if (!layerName || rebuilt(layerName)) {
              return
            }
            const [layerSource, layerColor] = layerName.split('-')
            const source = this.sources[layerSource]
            const style = source.colors[layerColor]
            const displayCondition =
              style.displayCondition || source.displayCondition

            const { extent, tileGrid } = this.vectorTileGrid()

            const newSource = new VectorTileSource({
              format: new MVT(),
              url: displayCondition.replace(
                'CRS',
                this.currentCRS.split(':')[1],
              ),
              tileGrid: tileGrid,
              projection: this.currentCRS,
            })

            layer.setSource(newSource)
            layer.setExtent(extent)
          }
        })
    },
    updateProjection() {
      const newProjection = getProjection(this.currentCRS)
      const fromLonLat = getTransform('EPSG:4326', newProjection)
      const worldExtent = this.crsList[this.currentCRS]
      newProjection.setWorldExtent(worldExtent)
      const projExtent = applyTransform(worldExtent, fromLonLat, undefined, 8)
      newProjection.setExtent(projExtent)
      let center
      if (this.currentCRS === 'EPSG:3995') {
        center = [-44261.5, -152711]
      } else {
        center = fromLonLat([-90, 55])
      }

      if (this.selections.base === 'Others-CBMT') {
        this.removeCBMTStyle(this.$mapCanvas.mapObj)
        if (this.sources.Others.displayCondition) {
          this.cbmtStyle(this.$mapCanvas.mapObj)
          this.styleApplied = true
        } else {
          this.emitter.emit('crsBasemapMismatch', 'CBMT')
          this.isUserInitiated = true
          const newSelection = 'OSM-Base'
          this.basemapSelection = newSelection
        }
      }
      Object.values(this.maps).forEach((map) => {
        map.setView(
          new View({
            center: center,
            zoom: this.defaultZoomLevels[this.currentCRS],
            projection: this.currentCRS,
          }),
        )

        this.updateMap(map)
      })

      this.updateMap(this.$mapCanvas.mapObj)
    },
    whiteBasemapHandler(visible, background = null) {
      const basemap = this.$mapCanvas.mapObj.getLayers().getArray()[0]
      basemap.setVisible(visible)
      if (background) {
        if (background.basemap === 'Others') {
          this.store.setBasemap(background.name)
          this.selections.background = null
          this.backgroundColor = null
          this.store.setRGB([])
        } else {
          if (!this.backgroundColor) {
            let currentColor = this.basemapSelection.split('-')[1]
            if (
              !this.sources.NoBasemap.colors[currentColor] ||
              this.basemapSelection.split('-')[0] === 'Others'
            ) {
              currentColor = 'Water'
            }
            this.backgroundColor = {
              name: currentColor,
              values: this.sources.NoBasemap.colors[currentColor],
            }
          }
          const rgb = this.backgroundColor.values
          const cssColor = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`
          document.getElementById('map').style.backgroundColor = cssColor
          if (['NoBasemap', 'OSM'].includes(background.basemap)) {
            this.basemapSelection = `NoBasemap-${this.backgroundColor.name}`
            this.store.setBasemap('NoBasemap')
          } else {
            this.basemapSelection = `${background.basemap}-${background.name}`
            this.store.setBasemap(this.basemapSelection)
          }
          this.store.setRGB(rgb)
          this.selections.background = `NoBasemap-${this.backgroundColor.name}`
        }
      } else {
        this.store.setBasemap('OSM')
        this.selections.background = null
        this.backgroundColor = null
      }
      this.selections.base = this.basemapSelection
      this.emitter.emit('updatePermalink')
      this.emitter.emit('calcFooterPreview')
    },
  },
}
</script>

<style scoped>
.source-group + .source-group {
  margin-top: 10px;
}
.source-label {
  font-size: 0.85rem;
  font-weight: 500;
  margin-bottom: 4px;
}
.tile-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.tile-grid.swatches {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
}
.tile-frame {
  position: relative;
  width: 100%;
  height: 68px;
  border-radius: 6px;
  overflow: hidden;
  cursor: pointer;
  box-shadow: 0 0 0 1px rgba(var(--v-border-color), var(--v-border-opacity));
  transition: box-shadow 0.15s ease;
}
.swatches .tile-frame {
  height: 30px;
}
.tile-frame:hover {
  box-shadow: 0 0 0 1px rgba(var(--v-theme-primary), 0.7);
}
.tile.selected .tile-frame {
  box-shadow: 0 0 0 2px rgb(var(--v-theme-primary));
}
.tile-map {
  width: 100%;
  height: 100%;
}
.tile-image {
  display: block;
  object-fit: cover;
}
.tile-check {
  position: absolute;
  top: 3px;
  right: 3px;
  z-index: 2;
  border-radius: 50%;
  background: rgb(var(--v-theme-surface));
  pointer-events: none;
}
.swatches .tile-check {
  top: 50%;
  right: 50%;
  transform: translate(50%, -50%);
}
.tile-label {
  margin-top: 3px;
  max-width: 100%;
  font-size: 0.8rem;
  line-height: 1.2;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}
.tile.selected .tile-label {
  color: rgb(var(--v-theme-on-surface));
  font-weight: 500;
}
</style>
