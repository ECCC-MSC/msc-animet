<template>
  <div class="map-details">
    <button
      type="button"
      class="details-toggle"
      :aria-expanded="open"
      @click="open = !open"
    >
      <v-icon size="18">mdi-tune-variant</v-icon>
      <span>{{ $t('MapDetails') }}</span>
      <v-spacer></v-spacer>
      <v-icon size="18">{{
        open ? 'mdi-chevron-up' : 'mdi-chevron-down'
      }}</v-icon>
    </button>
    <v-expand-transition>
      <div v-show="open" class="details-body">
        <div class="field-label">{{ $t('MapDetailsShow') }}</div>
        <v-chip-group v-model="features" multiple column class="py-0">
          <v-chip
            v-for="item in featureItems"
            :key="item.value"
            :value="item.value"
            color="primary"
            variant="outlined"
            size="small"
            filter
          >
            {{ $t(item.label) }}
          </v-chip>
        </v-chip-group>
        <div v-if="options.rivers" class="hint">
          {{ $t('MapDetailsRiversHint') }}
        </div>

        <div class="field-label">{{ $t('MapDetailsOutside') }}</div>
        <v-btn-toggle
          v-model="outside"
          class="outside-toggle"
          color="primary"
          density="compact"
          variant="outlined"
          divided
          mandatory
        >
          <v-btn
            v-for="item in outsideItems"
            :key="item.value"
            :value="item.value"
            :title="$t(`${item.label}Tip`)"
            size="small"
          >
            {{ $t(item.label) }}
          </v-btn>
        </v-btn-toggle>

        <div class="field-label">{{ $t('MapDetailsFocus') }}</div>
        <v-select
          v-model="focus"
          :items="provinceItems"
          :placeholder="$t('MapDetailsFocusNone')"
          density="compact"
          variant="outlined"
          clearable
          hide-details
          single-line
        />
        <v-checkbox
          v-model="clip"
          :disabled="!focus"
          :label="$t('MapDetailsClip')"
          class="clip-checkbox"
          color="primary"
          density="compact"
          hide-details
        />
      </div>
    </v-expand-transition>
  </div>
</template>

<script>
import { transformExtent } from 'ol/proj.js'

import {
  encodeMapDetails,
  PROVINCES,
  provinceExtent,
} from '@/utils/geometTiles.js'

const PANEL_KEY = 'map-details-open'

export default {
  inject: ['store'],
  data() {
    let open = false
    try {
      open = localStorage.getItem(PANEL_KEY) === '1'
    } catch {
      // storage unavailable; keep the panel closed
    }
    return {
      open,
      featureItems: [
        { value: 'lakes', label: 'MapDetailsLakes' },
        { value: 'rivers', label: 'MapDetailsRivers' },
        { value: 'roads', label: 'MapDetailsRoads' },
      ],
      outsideItems: [
        { value: 'full', label: 'MapDetailsOutsideFull' },
        { value: 'show', label: 'MapDetailsOutsideShow' },
        { value: 'muted', label: 'MapDetailsOutsideMuted' },
        { value: 'hide', label: 'MapDetailsOutsideHide' },
      ],
    }
  },
  watch: {
    open(value) {
      try {
        localStorage.setItem(PANEL_KEY, value ? '1' : '0')
      } catch {
        // ignore
      }
    },
  },
  computed: {
    options() {
      return this.store.getMapDetails
    },
    provinceItems() {
      const fr = this.$i18n.locale === 'fr'
      return Object.entries(PROVINCES)
        .map(([code, [en, frName]]) => ({
          value: code,
          title: fr ? frName : en,
        }))
        .sort((a, b) => a.title.localeCompare(b.title, this.$i18n.locale))
    },
    features: {
      get() {
        return this.featureItems
          .map((item) => item.value)
          .filter((key) => this.options[key])
      },
      set(selected) {
        this.update({
          lakes: selected.includes('lakes'),
          rivers: selected.includes('rivers'),
          roads: selected.includes('roads'),
        })
      },
    },
    outside: {
      get() {
        return this.options.outside
      },
      set(value) {
        this.update({ outside: value })
      },
    },
    clip: {
      get() {
        return this.options.clip
      },
      set(value) {
        this.update({ clip: Boolean(value) })
      },
    },
    focus: {
      get() {
        return this.options.focus || null
      },
      set(code) {
        code = code || ''
        this.update({ focus: code })
        if (code) this.zoomTo(code)
      },
    },
  },
  methods: {
    update(changes) {
      this.store.setMapDetails(changes)
      try {
        localStorage.setItem('user-map-details', encodeMapDetails(this.options))
      } catch {
        // ignore
      }
      this.emitter.emit('updatePermalink')
    },
    zoomTo(code) {
      const map = this.$mapCanvas.mapObj
      const extent = transformExtent(
        provinceExtent(code),
        'EPSG:4326',
        this.store.getCurrentCRS,
        8,
      )
      map.getView().fit(extent, { padding: [40, 40, 40, 40], duration: 400 })
    },
  },
}
</script>

<style scoped>
.map-details {
  margin-top: 8px;
}
.details-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border-radius: 6px;
  font-size: 0.85rem;
  font-weight: 500;
  color: rgb(var(--v-theme-primary));
  transition: background-color 0.15s ease;
}
.details-toggle:hover,
.details-toggle:focus-visible {
  background: rgba(var(--v-theme-primary), 0.08);
  outline: none;
}
.details-body {
  margin-top: 4px;
  padding: 2px 10px 10px;
  border-radius: 6px;
  background: rgba(var(--v-theme-on-surface), 0.04);
}
.field-label {
  font-size: 0.8rem;
  font-weight: 500;
  margin-top: 8px;
  margin-bottom: 2px;
}
.hint {
  font-size: 0.75rem;
  margin-top: -2px;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}
/* Four options: two rows of two. */
.outside-toggle.v-btn-group {
  display: grid;
  grid-template-columns: 1fr 1fr;
  width: 100%;
  height: auto;
}
.clip-checkbox {
  margin-top: 4px;
}
.clip-checkbox :deep(.v-label) {
  font-size: 0.8rem;
}
.outside-toggle .v-btn {
  /* the group sets an inline height: auto on its buttons */
  min-height: 30px;
  text-transform: none;
  letter-spacing: normal;
}
</style>
