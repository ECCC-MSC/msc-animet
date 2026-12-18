// Area and pixel size of the GetMap request OpenLayers makes for an
// ImageWMS layer (ratio 1) on a map, so that prefetched URLs match it and
// hit the frame cache. Mirrors OpenLayers 10.11 step by step, with its own
// functions:
//   ol/renderer/canvas/ImageLayer#prepareFrame: view extent cut to the
//     layer extent (set while data is clipped to a province)
//   ol/source/Image#getImageInternal and ol/source/wms createLoader: the
//     extent snapped to whole pixels around its centre (twice)
//   ol/source/wms getImageSrc: WIDTH/HEIGHT
// Check these when upgrading OpenLayers.

import { getHeight, getIntersection, getWidth, isEmpty } from 'ol/extent.js'
import { DECIMALS } from 'ol/source/common.js'
import { getRequestExtent } from 'ol/source/Image.js'
import { round } from 'ol/math.js'

// The main map is created with pixelRatio: 1 (MapCanvas.vue).
const PIXEL_RATIO = 1

// Returns { extent, size } in the view projection, or null when the layer
// requests nothing (its extent is outside the view, or empty).
export function getMapRequest(map, layer) {
  const view = map.getView()
  const resolution = view.getResolution()
  let extent = view.calculateExtent(map.getSize())
  const layerExtent = layer.getExtent()
  if (layerExtent) extent = getIntersection(extent, layerExtent)
  if (isEmpty(extent)) return null
  extent = getRequestExtent(extent, resolution, PIXEL_RATIO, 1)
  extent = getRequestExtent(extent, resolution, PIXEL_RATIO, 1)
  return {
    extent,
    size: [
      round(getWidth(extent) / resolution, DECIMALS),
      round(getHeight(extent) / resolution, DECIMALS),
    ],
  }
}
