// Freeway overlay and place-name density for the light-v11 base style.

const FREEWAY_LAYERS = ["freeway-trunk", "freeway-case", "freeway-line", "freeway-shields"];
export const FREEWAY_BOTTOM_LAYER = FREEWAY_LAYERS[0];
const FIRST_LABEL_LAYER = "road-label-simple"; // base style's lowest text layer

// light-v11 ships no route shields, so draw plain ones (2x for sharpness).
const PX = 2;
const SHIELD_H = 20;
function shieldImage(kind, chars) {
  const w = chars > 2 ? 27 : 21, h = SHIELD_H;
  const canvas = document.createElement("canvas");
  canvas.width = w * PX;
  canvas.height = h * PX;
  const c = canvas.getContext("2d");
  c.scale(PX, PX);
  c.lineJoin = "round";
  c.beginPath();
  if (kind === "state") {
    c.ellipse(w / 2, h / 2, w / 2 - 1.5, h / 2 - 3, 0, 0, Math.PI * 2);
  } else {
    c.moveTo(3, 2);
    c.quadraticCurveTo(w / 2, 4.5, w - 3, 2);
    c.bezierCurveTo(w + 0.5, 9, w - 2, 15, w / 2, h - 1.5);
    c.bezierCurveTo(2, 15, -0.5, 9, 3, 2);
  }
  c.closePath();
  if (kind === "interstate") {
    c.save();
    c.clip();
    c.fillStyle = "#4a6591";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#b4564f";
    c.fillRect(0, 0, w, 5.5);
    c.restore();
    c.strokeStyle = "#fff";
  } else {
    c.fillStyle = "#fff";
    c.fill();
    c.strokeStyle = "#8491a3";
  }
  c.lineWidth = 1.25;
  c.stroke();
  return c.getImageData(0, 0, canvas.width, canvas.height);
}

export function addFreewayLayers(map, visible) {
  for (const kind of ["interstate", "us", "state"]) {
    for (const size of ["s", "l"]) {
      const id = `shield-${kind}-${size}`;
      if (!map.hasImage(id)) map.addImage(id, shieldImage(kind, size === "l" ? 3 : 2), { pixelRatio: PX });
    }
  }

  const visibility = visible ? "visible" : "none";
  const line = (id, roadClass, color, stops) => {
    if (map.getLayer(id)) return;
    map.addLayer({
      id, type: "line", source: "composite", "source-layer": "road",
      // Ramps (*_link) are left out: they pile up into blobs at interchanges
      filter: ["==", ["get", "class"], roadClass],
      layout: { "line-cap": "round", "line-join": "round", visibility },
      paint: {
        "line-color": color,
        "line-width": ["interpolate", ["exponential", 1.4], ["zoom"], ...stops],
      },
    }, map.getLayer(FIRST_LABEL_LAYER) ? FIRST_LABEL_LAYER : undefined);
  };
  line("freeway-trunk", "trunk", "#c3cddb", [7, 0.6, 10, 1.5, 14, 4]);
  line("freeway-case", "motorway", "#ffffff", [7, 2.2, 10, 4.2, 14, 9]);
  line("freeway-line", "motorway", "#8c9db5", [7, 1.2, 10, 2.6, 14, 6]);

  if (!map.getLayer("freeway-shields")) {
    const kind = ["match", ["get", "shield"], "us-interstate", "interstate", "us-highway", "us", "state"];
    map.addLayer({
      id: "freeway-shields", type: "symbol", source: "composite", "source-layer": "road",
      minzoom: 8,
      filter: ["all",
        ["has", "ref"], ["<=", ["get", "reflen"], 3],
        ["any",
          ["==", ["get", "class"], "motorway"],
          ["all", ["==", ["get", "class"], "trunk"], [">=", ["zoom"], 11]],
        ],
      ],
      layout: {
        visibility,
        "symbol-placement": ["step", ["zoom"], "point", 11, "line"], // "line" finds no room on low-zoom segments
        "symbol-spacing": ["interpolate", ["linear"], ["zoom"], 11, 250, 14, 450],
        "symbol-sort-key": ["match", ["get", "shield"], "us-interstate", 0, "us-highway", 1, 2],
        "icon-image": ["concat", "shield-", kind, ["case", [">", ["get", "reflen"], 2], "-l", "-s"]],
        "icon-rotation-alignment": "viewport",
        "icon-padding": ["step", ["zoom"], 40, 11, 24], // keeps the two carriageways from each getting a shield
        "text-field": ["get", "ref"],
        "text-font": ["DIN Pro Bold", "Arial Unicode MS Bold"],
        "text-size": 10,
        "text-offset": [0, 0.1],
        "text-rotation-alignment": "viewport",
      },
      paint: {
        "text-color": ["match", ["get", "shield"], "us-interstate", "#ffffff", "#3d4a5c"],
      },
    });
  }
}

export function setFreewaysVisible(map, visible) {
  for (const id of FREEWAY_LAYERS) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
  }
}

export const PLACE_NAME_LEVELS = [
  ["all", "All"],
  ["towns", "Towns"],
  ["cities", "Cities"],
  ["none", "None"],
];

const SETTLEMENT_LAYERS = ["settlement-minor-label", "settlement-major-label"];
const DETAIL_LAYERS = [
  "settlement-subdivision-label", "poi-label", "airport-label", "road-label-simple",
  "waterway-label", "natural-line-label", "natural-point-label", "water-line-label", "water-point-label",
];
const originalFilters = new WeakMap();

// all: everything · towns: cities and towns only · cities: larger cities only · none
export function applyPlaceNames(map, level) {
  if (!originalFilters.has(map)) {
    originalFilters.set(map, Object.fromEntries(
      SETTLEMENT_LAYERS.filter((id) => map.getLayer(id)).map((id) => [id, map.getFilter(id)])
    ));
  }
  const originals = originalFilters.get(map);
  const show = (id, on) => {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  };
  DETAIL_LAYERS.forEach((id) => show(id, level === "all"));
  for (const id of SETTLEMENT_LAYERS) {
    show(id, level !== "none");
    if (!map.getLayer(id) || !originals[id]) continue;
    const types = level === "towns" ? ["city", "town"] : level === "cities" ? ["city"] : null;
    map.setFilter(id, types
      ? ["all", originals[id], ["match", ["get", "type"], types, true, false]]
      : originals[id]);
  }
}
