<template>
  <div id="expandableCustomControl" fluid>
    <v-menu eager class="customize-menu" offset="10" v-model="toggleMenu">
      <template v-slot:activator="{ props: onMenu }">
        <v-tooltip location="bottom">
          <template v-slot:activator="{ props: onTooltip }">
            <v-btn
              size="34"
              class="rounded-circle"
              v-bind="{ ...onMenu, ...onTooltip }"
              elevation="4"
              :disabled="isAnimating"
            >
              <v-icon size="24"> mdi-earth </v-icon>
            </v-btn>
          </template>
          <span>{{ $t('MapCustomizations') }}</span>
        </v-tooltip>
      </template>
      <div @click.stop class="menu-container bg-surface">
        <v-toolbar density="compact" class="menu-toolbar">
          <v-toolbar-title class="menu-title">
            {{ $t('MapCustomizations') }}
          </v-toolbar-title>
          <v-btn
            icon="mdi-close"
            size="small"
            :aria-label="$t('Close')"
            @click="closeFromButton"
          ></v-btn>
        </v-toolbar>
        <div class="menu-body">
          <section class="menu-section">
            <div class="menu-section-title">{{ $t('Projection') }}</div>
            <projection-handler />
            <v-switch
              v-model="graticules"
              :label="$t('ShowGraticules')"
              color="primary"
              density="compact"
              hide-details
              class="grat"
            ></v-switch>
          </section>
          <map-previews></map-previews>
        </div>
      </div>
    </v-menu>
  </div>
</template>

<script>
export default {
  inject: ['store'],
  mounted() {
    window.addEventListener('keydown', this.closeMenu)
  },
  beforeUnmount() {
    window.removeEventListener('keydown', this.closeMenu)
  },
  methods: {
    closeFromButton() {
      if (this.menuOpen) this.toggleMenu = false
    },
    closeMenu(event) {
      if (event.key === 'Escape' && this.menuOpen) {
        this.menuOpen = false
        this.store.setMenusOpen(this.menuOpen)
      }
    },
  },
  computed: {
    isAnimating() {
      return this.store.getIsAnimating
    },
    graticules: {
      get() {
        return this.store.getShowGraticules
      },
      set(isShown) {
        this.store.setShowGraticules(isShown)
        this.emitter.emit('updatePermalink')
      },
    },
    toggleMenu: {
      get() {
        return this.menuOpen
      },
      set() {
        this.menuOpen = !this.menuOpen
        this.store.setMenusOpen(this.menuOpen)
        if (this.menuOpen) {
          this.emitter.emit('collapseMenu')
        }
      },
    },
  },
  data() {
    return {
      menuOpen: false,
    }
  },
}
</script>

<style>
/* Shared by the customization menu sections (MapPreviews, MapDetails). */
.menu-section-title {
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  margin-bottom: 6px;
}
.customize-menu:not(.v-overlay--active) {
  pointer-events: none;
  visibility: hidden;
  opacity: 0;
}
.customize-menu .v-overlay__content {
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
  display: flex !important;
  position: absolute;
  left: auto !important;
  right: calc(48px + 0.5em * 2);
  top: calc(34px + 0.5em * 2) !important;
}
@media (max-width: 959px) {
  .customize-menu .v-overlay__content {
    top: calc(34px + 0.5em * 2 + 42px) !important;
  }
}
@media (max-width: 565px) {
  .customize-menu .v-overlay__content {
    right: unset;
  }
}
</style>

<style scoped>
/* opacity glitches out a bit so it has to be very short */
.customize-menu {
  transition:
    opacity 0.1s ease,
    visibility 0.3s ease;
}
.grat {
  margin-top: 4px;
}
.menu-container {
  width: 340px;
  border-radius: 6px;
  overflow: hidden;
}
.menu-toolbar :deep(.v-toolbar__content) {
  padding-left: 4px;
}
.menu-title {
  font-size: 1rem;
}
.menu-body {
  max-height: calc(100vh - 34px - 1em * 2 - 64px);
  overflow-y: auto;
  padding: 12px 16px 16px;
}
@media (max-width: 959px) {
  .menu-body {
    max-height: calc(100vh - 34px - 1em * 2 - 42px - 64px);
  }
}
#expandableCustomControl {
  max-width: 60px;
  max-height: 400px;
  z-index: 4;
  pointer-events: auto;
}
</style>
