#!/usr/bin/env python3
"""Bundle the VersaTiles map styles used by the OSM basemap.

VersaTiles recommends bundling its styles rather than loading them from
tiles.versatiles.org, where they can change without notice. This downloads
the no-label versions of the colorful, gray and gray-dark styles (CC0)
to src/assets/versatiles/<name>.json, keeping only what AniMet draws:
fills and lines. Any remaining symbol layers and patterns (*-pattern) are
removed, so no fonts or sprites are needed.

The Places overlay uses the label layers for water bodies, cities, towns,
countries and provinces/states (LABEL_LAYERS, in the style's order) of the
colorful style, written to src/assets/versatiles/labels.json, and of the
gray-dark style, for dark basemaps, to labels-dark.json (LABEL_STYLES).

Tile URLs are dropped: AniMet builds them from VITE_VERSATILES_URL
(src/utils/versatiles.js).

Usage: python3 scripts/update_versatiles_styles.py [version]
  version: a versatiles-style release tag, e.g. v9.1.0 (default: latest)
"""

import io
import json
import sys
import tarfile
import urllib.request
from pathlib import Path

STYLES = ["colorful", "gray", "gray-dark"]
LABEL_STYLES = {"labels": "colorful", "labels-dark": "gray-dark"}
LABEL_LAYERS = [
    "label-water-area-major",
    "label-water-area-large",
    "label-water-area-medium",
    "label-water-area-small",
    "label-place-town",
    "label-boundary-state",
    "label-place-city",
    "label-place-statecapital",
    "label-place-capital",
    "label-boundary-country-small",
    "label-boundary-country-medium",
    "label-boundary-country-large",
]
OUT = Path(__file__).resolve().parent.parent / "src/assets/versatiles"


def fetch(url):
    with urllib.request.urlopen(url, timeout=60) as r:
        return r.read()


def latest_version():
    data = fetch(
        "https://api.github.com/repos/versatiles-org/versatiles-style/releases/latest"
    )
    return json.loads(data)["tag_name"]


def trim(style, version):
    def keep(layer):
        if layer["type"] == "symbol":
            return False
        if layer["id"].startswith("slot-"):  # empty placeholder layers
            return False
        props = {**layer.get("paint", {}), **layer.get("layout", {})}
        return not any(k.endswith("-pattern") for k in props)

    return {
        "version": 8,
        "name": style["name"],
        "metadata": {
            "license": style.get("metadata", {}).get("license"),
            "versatiles-style": version,
        },
        "sources": {
            name: {"type": src["type"], "attribution": src.get("attribution")}
            for name, src in style["sources"].items()
        },
        "layers": [layer for layer in style["layers"] if keep(layer)],
    }


def main():
    version = sys.argv[1] if len(sys.argv) > 1 else latest_version()
    base = (
        "https://github.com/versatiles-org/versatiles-style/releases/download/"
        f"{version}/styles.tar.gz"
    )
    with tarfile.open(fileobj=io.BytesIO(fetch(base))) as tar:
        OUT.mkdir(parents=True, exist_ok=True)
        for name in STYLES:
            style = json.load(tar.extractfile(f"{name}/nolabel.json"))
            trimmed = trim(style, version)
            path = OUT / f"{name}.json"
            path.write_text(json.dumps(trimmed, separators=(",", ":")) + "\n")
            print(f"{path}: {len(trimmed['layers'])} layers")

        for out_name, name in LABEL_STYLES.items():
            style = json.load(tar.extractfile(f"{name}/style.json"))
            layers = {layer["id"]: layer for layer in style["layers"]}
            labels = {
                "version": 8,
                "name": f"{style['name']}-labels",
                "metadata": {
                    "license": style.get("metadata", {}).get("license"),
                    "versatiles-style": version,
                },
                "sources": {"versatiles-shortbread": {"type": "vector"}},
                "layers": [layers[name] for name in LABEL_LAYERS],
            }
            path = OUT / f"{out_name}.json"
            path.write_text(json.dumps(labels, separators=(",", ":")) + "\n")
            print(f"{path}: {len(labels['layers'])} layers")


if __name__ == "__main__":
    main()
