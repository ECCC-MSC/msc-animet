// Theme of the overlays drawn over the basemap (Places labels, Boundaries):
// 'dark' over dark basemaps, so they match them, else 'light'.
//   basemap, rgb: store.getBasemap and store.getRGB

import { osmVariantName } from '@/utils/versatiles.js'

export function overlayTheme(basemap, rgb) {
  if (basemap === 'OSM') {
    return ['Dark', 'Satellite'].includes(osmVariantName(rgb))
      ? 'dark'
      : 'light'
  }
  if (basemap === 'Simplified-Dark') return 'dark'
  // No basemap, on the Dark background colour.
  if (
    basemap === 'NoBasemap' &&
    rgb?.length === 3 &&
    rgb.every((v) => v === 0)
  ) {
    return 'dark'
  }
  return 'light'
}
