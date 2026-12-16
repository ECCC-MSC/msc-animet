<template>
  <div class="Home">
    <v-container fluid>
      <map-canvas id="mapComponent" />
    </v-container>
  </div>
</template>

<script>
import localeData from '../locales/importLocaleFiles'
import proj4 from 'proj4'
import { BASE62, POS_STEPS, W_STEPS } from '@/utils/legendScale'
import { Duration } from 'luxon'
import { register } from 'ol/proj/proj4'
import { decodeMapDetails, LEGACY_MAP_DETAILS } from '@/utils/geometTiles.js'

export default {
  inject: ['store'],
  name: 'Home',
  props: [
    'layers',
    'extent',
    'color',
    'basemap',
    'overlays',
    'proj',
    'grat',
    'play',
    'range',
    'lang',
    'details',
  ],
  data() {
    return {
      allPropsUndefined: false,
      layerCount: null,
      layerSnapped: false,
      userCRS: undefined,
    }
  },
  created() {
    proj4.defs(
      'EPSG:3978',
      '+proj=lcc +lat_0=49 +lon_0=-95 +lat_1=49 +lat_2=77 +x_0=0 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
    )
    proj4.defs(
      'EPSG:3995',
      '+proj=stere +lat_0=90 +lat_ts=71 +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs +type=crs',
    )
    register(proj4)

    this.allPropsUndefined = Object.keys(this.$props).every(
      (prop) => this[prop] === undefined,
    )

    this.userCRS = (this.allPropsUndefined && this.getCRS()) || undefined
    const proj = this.proj || this.userCRS

    if (proj !== undefined) {
      const foundCode = Object.keys(this.crsList).find((code) =>
        code.includes(proj),
      )
      if (foundCode) {
        this.store.setCurrentCRS(foundCode)
      }
    }

    if (this.grat === '1') {
      this.store.setShowGraticules(true)
    }

    // Map details of the MSC GeoMet Tiles basemap: from the permalink, else
    // lakes only for permalinks made before map details existed (the
    // Simplified basemap was country/province fills only), else the user's
    // last settings when no permalink is used.
    let mapDetails = decodeMapDetails(this.details)
    if (!mapDetails && this.basemap?.startsWith('Simplified')) {
      mapDetails = LEGACY_MAP_DETAILS
    }
    if (!mapDetails && this.allPropsUndefined) {
      mapDetails = decodeMapDetails(localStorage.getItem('user-map-details'))
    }
    if (mapDetails) {
      this.store.setMapDetails(mapDetails)
    }
  },
  async mounted() {
    let userBasemap, userColor, userOverlays
    if (this.allPropsUndefined) {
      ;[userBasemap, userColor] = this.getBase() || []
      userOverlays = this.getUserSelectedOverlays() || undefined
    }

    const basemap = this.basemap || userBasemap
    const color = this.color || userColor

    if (this.layers !== undefined) {
      const layersPassed = this.layers.split(',')
      this.layerCount = layersPassed.length
      layersPassed.forEach((layer, index) => {
        const layerParams = layer.split(';')
        const [lastValue, sourceSpecified] = layerParams.pop().split(':')
        const [
          layerName,
          opacity,
          isSnapped,
          isVisible,
          style,
          styleInfo,
          modelRun,
        ] = [...layerParams, lastValue]

        this.layerCount--

        const params = {
          layerName,
          opacity,
          isSnapped,
          isVisible,
          style,
          styleInfo,
          modelRun,
        }
        this.addLayerEvent({ index, ...params, source: sourceSpecified })
      })
    }
    if (this.extent !== undefined) {
      let extentPassed = this.extent.split(',')
      let castExtent = []
      extentPassed.forEach((element) => {
        castExtent.push(parseFloat(element))
      })
      if (basemap === '0') {
        let rotation = 0
        if (castExtent.length === 5) {
          rotation = castExtent.pop()
        }
        this.store.setExtent([castExtent, rotation])
      }
      this.emitter.emit('goToExtent', castExtent)
    } else {
      const crs = this.proj || this.userCRS || 'EPSG:3857'

      const foundCode = Object.keys(this.crsList).find((code) =>
        code.includes(crs),
      )
      if (foundCode) {
        let extent
        if (foundCode === 'EPSG:3857') {
          extent = [-19416707, 2902733, -620801, 11820999]
        } else if (foundCode === 'EPSG:3995') {
          extent = [-3249458, -3332154, 3287315, 3112652]
        } else if (foundCode === 'EPSG:3978') {
          extent = [-3844382, -2769810, 5183413, 4476288]
        } else if (foundCode === 'EPSG:4326') {
          extent = [-135, 15, -56, 79]
        }
        if (extent) {
          this.store.setExtent([extent, 0])
          this.emitter.emit('goToExtent', extent)
        }
      }
    }
    if (basemap !== undefined) {
      if (basemap === '0') {
        this.store.setBasemap('NoBasemap')
      } else {
        this.store.setBasemap(basemap)
      }
    }
    if (this.overlays !== undefined) {
      if (this.overlays !== '0') {
        this.overlays.split(',').forEach((overlay) => {
          this.store.toggleOverlay(overlay)
        })
      }
    } else if (userOverlays !== undefined) {
      userOverlays.forEach((overlay) => {
        this.store.toggleOverlay(overlay)
      })
    } else {
      this.store.toggleOverlay('Boundaries')
    }
    if (color !== undefined) {
      let matchColor = /((\d{1,3}),(\d{1,3}),(\d{1,3}))/
      let match = matchColor.exec(color)
      if (match !== null) {
        this.store.setRGB([
          Number(match[2]),
          Number(match[3]),
          Number(match[4]),
        ])
        this.emitter.emit('permalinkColor', true)
      }
    }
    if (this.lang !== undefined) {
      if (this.lang === 'fr' || this.lang === 'en') {
        this.store.setLang(this.lang)
        this.$i18n.locale = this.lang
      }
    }
  },
  methods: {
    async addLayerEvent({
      index,
      layerName,
      opacity,
      isSnapped,
      isVisible,
      style,
      styleInfo,
      modelRun,
      source,
    } = {}) {
      let baseURL
      if (source) {
        if (Object.keys(this.wmsSources).includes(source)) {
          baseURL = this.wmsSources[source]['urls'][0]
        }
      }
      if (!baseURL) {
        const [sourceContainingLayerName, wmsSourceUrl] =
          this.findKeyInLocaleFiles(layerName)
        if (wmsSourceUrl) {
          baseURL = wmsSourceUrl
        } else if (sourceContainingLayerName) {
          const configName = Object.keys(this.wmsSources).find(
            (key) => key.toLowerCase() === sourceContainingLayerName,
          )
          baseURL = this.wmsSources[configName]['urls'][0]
        } else {
          return
        }
      }
      const snapped = isSnapped === '1' ? true : false
      if (snapped) {
        this.layerSnapped = true
      }
      let rangeValues
      if (this.layerCount === 0) {
        this.emitter.emit('changeTab', true)
        if (window.innerWidth < 960) {
          this.emitter.emit('collapseMenu')
        }
        if (this.range !== undefined && !this.layerSnapped) {
          let [range, current, last, step] = this.range.split(',')
          step = step.trim()

          const isValidIndex = (value) => {
            if (value === 'l') return true
            const num = Number(value)
            return Number.isInteger(num) && num >= 0
          }
          const parseIndex = (value) => {
            return value === 'l' ? 'l' : Number(value)
          }

          if (
            isValidIndex(range) &&
            isValidIndex(current) &&
            isValidIndex(last)
          ) {
            range = parseIndex(range)
            current = parseIndex(current)
            last = parseIndex(last)

            if (range === 'l') {
              range = 0
            }

            rangeValues = [range, current, last, step]
            try {
              // Attempt Duration.fromISO to make sure the step is valid
              Duration.fromISO(step)
            } catch {
              rangeValues = undefined
            }
          } else {
            rangeValues = undefined
          }
        }
      }
      let layer = {}
      layer.Name = layerName
      layer.isLeaf = true
      layer.zIndex = index
      layer.wmsSource = baseURL
      layer.isSnapped = snapped
      let op = parseFloat(opacity)
      layer.opacity = isNaN(op) || op > 1 || op < 0 ? 0.75 : op
      layer.visible = isVisible === '0' ? false : true
      if (styleInfo && styleInfo.length > 0) {
        const [flags, posToken] = styleInfo.split('_')
        layer.legendDisplayed = flags[0] === '1'
        if (flags.length > 1 && flags[1] === '1') {
          layer.layerInterpolated = true
        }
        if (posToken) {
          const { x: cx, y: cy, w } = this.decodePos(posToken)
          layer.legendPosition = { cx, cy, w }
        }
      } else {
        layer.legendDisplayed = true
      }
      if (style && style !== '0') {
        layer.currentStyle = style
      }
      if (modelRun !== undefined) {
        layer.currentMR = modelRun
      }
      const autoPlay = this.play && this.layerCount === 0
      this.emitter.emit('permaLinkLayer', {
        layer,
        autoPlay,
        rangeValues,
      })
    },
    decodePos(s) {
      let n = 0
      for (const c of s) n = n * 62 + BASE62.indexOf(c)
      const w = (n % W_STEPS) / 100
      n = Math.floor(n / W_STEPS)
      const y = (n % POS_STEPS) / 100
      n = Math.floor(n / POS_STEPS)
      const x = n / 100
      return { x, y, w }
    },
    findInTree(items, key) {
      for (const item of items) {
        if (item.Name === key) {
          return item
        }
        if (item.children && item.children.length > 0) {
          const found = this.findInTree(item.children, key)
          if (found) {
            return found
          }
        }
      }
      return null
    },
    findKeyInLocaleFiles(key) {
      for (const sourceName in localeData['enLocaleData']) {
        if (Object.hasOwn(localeData['enLocaleData'][sourceName], key)) {
          const sourceConfigName = Object.keys(this.layerTreeItems).find(
            (originalName) => originalName.toLowerCase() === sourceName,
          )
          if (this.wmsSources[sourceConfigName]['urls'].length > 1) {
            const layerFound = this.findInTree(
              this.layerTreeItems[sourceConfigName],
              key,
            )
            return [sourceName, layerFound?.wmsSource]
          } else {
            return [sourceName, null]
          }
        }
      }
      return [null, null] // Key not found in any file
    },
    getBase() {
      return JSON.parse(localStorage.getItem('user-basemap'))
    },
    getCRS() {
      return localStorage.getItem('user-crs')
    },
    getUserSelectedOverlays() {
      return JSON.parse(localStorage.getItem('user-overlays'))
    },
  },
  computed: {
    crsList() {
      return this.store.getCrsList
    },
    layerTreeItems() {
      return this.store.getLayerTreeItems
    },
    wmsSources() {
      return this.store.getWmsSources
    },
  },
}
</script>

<style scoped>
.Home,
.main {
  height: 100%;
}
</style>
