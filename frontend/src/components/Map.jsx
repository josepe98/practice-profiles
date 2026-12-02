import React, { useEffect, useRef, useCallback } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";

mapboxgl.accessToken = import.meta.env.VITE_MAPBOX_TOKEN;

const COLORS = {
  origin:   "#e53e3e",
  filtered: "#2563eb",
  wellstar: "#8246AF",
  choa:     "#00A94F",
  piedmont:  "#ec5829",
  zarminali:  "#5D0D3A",
  playground: "#4e8cb7",
  aylo:       "#F26628",
  de_novo:    "#805ad5",
  default:    "#718096",
};

const FONT_SIZE   = 11;   // px — must match layer text-size
const CHAR_WIDTH  = 6.2;  // approximate px per character at FONT_SIZE
const LABEL_H     = 15;   // label height in px
const MAX_LBL_W   = 160;  // cap label width estimate
const PADDING     = 4;    // extra gap between labels in px
const LABEL_GAP   = 3;    // gap between a label and its own dot
const NEAR_REACH  = 28;   // px — how far an "all on screen" label may drift from its dot
const DOT_R       = 10;   // space reserved around each dot centre

// Build per-label candidates. Right/left use edge-anchored dx so a wide label
// never extends back over its own dot — the left edge starts at x + DOT_R + LABEL_GAP
// (right) or the right edge ends at x - DOT_R - LABEL_GAP (left).
function buildCandidates(w, h, reach = 210) {
  const gap  = DOT_R + LABEL_GAP;
  const Rdx  = w / 2 + gap;    // right: left edge clears dot
  const Ldx  = -(w / 2 + gap); // left: right edge clears dot
  const mid  = -h / 2;         // dy to vertically centre label on dot

  // [dx, dy, anchor] — anchor is the label edge that faces the dot, so the gap
  // stays exact even when the estimated w/h differ from the rendered text
  const cands = [];
  for (let d = 0; d <= reach; d += 14) {
    cands.push(
      // Below centre, then shifted right / left
      [0,          gap + d, "top"],
      [ d * 0.45,  gap + d, "top"],
      [-d * 0.45,  gap + d, "top"],
      // Above centre, then shifted right / left
      [0,          -(gap + d + h), "bottom"],
      [ d * 0.45,  -(gap + d + h), "bottom"],
      [-d * 0.45,  -(gap + d + h), "bottom"],
      // Right side, varying vertically
      [Rdx,  mid, "left"],
      [Rdx,  mid - d * 0.35, "left"],
      [Rdx,  mid + d * 0.35, "left"],
      // Left side, varying vertically
      [Ldx,  mid, "right"],
      [Ldx,  mid - d * 0.35, "right"],
      [Ldx,  mid + d * 0.35, "right"],
    );
  }
  return cands;
}

function computeLabelFeatures(map, practices, filteredIds, originId, hiddenAffiliations, labelMode, labelIds) {
  const hasFiltered = filteredIds && filteredIds.size > 0;
  const hasOrigin   = originId != null;
  const isAll       = labelMode === "all";
  const picked      = labelMode === "selected" ? labelIds : new Set();
  if (!hasFiltered && !hasOrigin && !isAll && picked.size === 0) return [];

  // Lower rank is placed first: origin, then hand-picked, then in-range, then the rest
  const rank = (p) =>
    p.id === originId ? 0 : picked.has(p.id) ? 1 : hasFiltered && filteredIds.has(p.id) ? 2 : 3;
  const { clientWidth: mapW, clientHeight: mapH } = map.getContainer();

  const items = practices
    .filter((p) => p.lat != null && p.lng != null && !hiddenAffiliations.has(p.affiliation ?? ""))
    .map((p) => {
      const { x, y } = map.project([p.lng, p.lat]);
      const textW = p.name.length * CHAR_WIDTH;
      const w = Math.min(textW, MAX_LBL_W);
      const h = LABEL_H * Math.ceil(textW / MAX_LBL_W); // long names wrap
      return { p, x, y, w, h, rank: rank(p) };
    })
    .filter(({ x, y, rank }) =>
      rank < 3 || (isAll && x >= 0 && y >= 0 && x <= mapW && y <= mapH))
    .sort((a, b) => a.rank - b.rank);

  // Pre-reserve a box around every dot so labels never land on a marker
  const placed = items.map(({ p, x, y }) => ({
    dotId: p.id, lx: x - DOT_R, ly: y - DOT_R, rx: x + DOT_R, ry: y + DOT_R,
  }));

  const hits = (id, lx, ly, w, h) =>
    placed.some((b) =>
      b.dotId !== id && // candidates already clear their own dot
      lx < b.rx + PADDING && (lx + w) > b.lx - PADDING &&
      ly < b.ry + PADDING && (ly + h) > b.ly - PADDING
    );

  const features = [];

  for (const { p, x, y, w, h, rank } of items) {
    const cands = buildCandidates(w, h, rank === 3 ? NEAR_REACH : undefined);
    let chosen = null;

    for (const cand of cands) {
      const [dx, dy] = cand;
      const lx = x + dx - w / 2;
      const ly = y + dy;
      if (!hits(p.id, lx, ly, w, h)) {
        chosen = cand;
        placed.push({ lx, ly, rx: lx + w, ry: ly + h });
        break;
      }
    }

    if (!chosen) {
      if (!picked.has(p.id)) continue; // skip rather than pile on
      chosen = cands[0]; // hand-picked labels always show
    }

    const [dx, dy, anchor] = chosen;
    const ax = x + dx + (anchor === "left" ? -w / 2 : anchor === "right" ? w / 2 : 0);
    const ay = y + dy + (anchor === "top" ? 0 : anchor === "bottom" ? h : h / 2);
    const offsetPt = map.unproject([ax, ay]);
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [offsetPt.lng, offsetPt.lat] },
      properties: { name: p.name, anchor },
    });
  }

  return features;
}

function pickColor(id, originId, filteredIds, practiceMap) {
  if (id === originId) return COLORS.origin;
  const p = practiceMap?.[id];
  if (p?.is_de_novo) return COLORS.de_novo;
  const affiliation = (p?.affiliation ?? "").toLowerCase();
  const isWellstar   = affiliation === "wellstar";
  const isChoa       = affiliation === "children's";
  const isPiedmont   = affiliation === "piedmont";
  const isZarminali  = affiliation === "zarminali";
  const isPlayground = affiliation.includes("playground");
  const isAylo       = affiliation === "aylo health";
  if (filteredIds != null && filteredIds.has(id)) {
    if (isWellstar)    return COLORS.wellstar;
    if (isChoa)        return COLORS.choa;
    if (isPiedmont)    return COLORS.piedmont;
    if (isZarminali)   return COLORS.zarminali;
    if (isPlayground)  return COLORS.playground;
    if (isAylo)        return COLORS.aylo;
    return COLORS.filtered;
  }
  if (isWellstar)    return COLORS.wellstar;
  if (isChoa)        return COLORS.choa;
  if (isPiedmont)    return COLORS.piedmont;
  if (isZarminali)   return COLORS.zarminali;
  if (isPlayground)  return COLORS.playground;
  if (isAylo)        return COLORS.aylo;
  return COLORS.default;
}

// While picking labels, ring every dot and ring the labelled ones more strongly
function dotShadow(picking, selected) {
  const base = "0 1px 4px rgba(0,0,0,0.3)";
  if (!picking) return base;
  return `0 0 0 ${selected ? "3px #2d6a4f" : "2px rgba(45,106,79,0.3)"}, ${base}`;
}

export default function Map({ practices, originId, filteredIds, hiddenAffiliations, showHighways, onSelectOrigin, onMapClick, customOrigin, densityGeoJSON, showDensity, isochroneGeoJSON, routesGeoJSON, tractGeoJSON, flyToId, fitAllTrigger, candidatePOIs, showCandidates, showCandidateLabels, onRemoveCandidate, patientOriginsGeoJSON, showPatientOrigins, labelMode, labelIds, pickingLabels, onToggleLabel, onShiftClickPractice, onStopPicking }) {
  const containerRef   = useRef(null);
  const mapRef         = useRef(null);
  const markerMapRef   = useRef({});
  const candidateMarkerMapRef = useRef({});
  // Refs so event listeners always see current values without re-binding
  const filteredIdsRef     = useRef(filteredIds);
  const practicesRef       = useRef(practices);
  const originIdRef        = useRef(originId);
  const isochroneGeoJSONRef = useRef(isochroneGeoJSON);
  const routesGeoJSONRef    = useRef(routesGeoJSON);
  const tractGeoJSONRef        = useRef(tractGeoJSON);
  const hiddenAffiliationsRef  = useRef(hiddenAffiliations);
  const showHighwaysRef        = useRef(showHighways);
  const onMapClickRef          = useRef(onMapClick);
  const densityGeoJSONRef         = useRef(densityGeoJSON);
  const patientOriginsGeoJSONRef  = useRef(patientOriginsGeoJSON);
  const customPinMarkerRef        = useRef(null);
  const onRemoveCandidateRef      = useRef(onRemoveCandidate);
  const showCandidatesRef         = useRef(showCandidates);
  const showCandidateLabelsRef    = useRef(showCandidateLabels);
  const labelModeRef              = useRef(labelMode);
  const labelIdsRef               = useRef(labelIds);
  const pickingLabelsRef          = useRef(pickingLabels);
  const onToggleLabelRef          = useRef(onToggleLabel);
  const onShiftClickPracticeRef   = useRef(onShiftClickPractice);

  useEffect(() => { filteredIdsRef.current      = filteredIds;      }, [filteredIds]);
  useEffect(() => { practicesRef.current        = practices;        }, [practices]);
  useEffect(() => { originIdRef.current         = originId;         }, [originId]);
  useEffect(() => { isochroneGeoJSONRef.current = isochroneGeoJSON; }, [isochroneGeoJSON]);
  useEffect(() => { routesGeoJSONRef.current    = routesGeoJSON;    }, [routesGeoJSON]);
  useEffect(() => { tractGeoJSONRef.current        = tractGeoJSON;        }, [tractGeoJSON]);
  useEffect(() => { hiddenAffiliationsRef.current  = hiddenAffiliations;  }, [hiddenAffiliations]);
  useEffect(() => { showHighwaysRef.current        = showHighways;        }, [showHighways]);
  useEffect(() => { onMapClickRef.current          = onMapClick;          }, [onMapClick]);
  useEffect(() => { densityGeoJSONRef.current         = densityGeoJSON;         }, [densityGeoJSON]);
  useEffect(() => { patientOriginsGeoJSONRef.current  = patientOriginsGeoJSON;  }, [patientOriginsGeoJSON]);
  useEffect(() => { onRemoveCandidateRef.current   = onRemoveCandidate;   }, [onRemoveCandidate]);
  useEffect(() => { showCandidatesRef.current      = showCandidates;      }, [showCandidates]);
  useEffect(() => { showCandidateLabelsRef.current = showCandidateLabels; }, [showCandidateLabels]);
  useEffect(() => { labelModeRef.current           = labelMode;           }, [labelMode]);
  useEffect(() => { labelIdsRef.current            = labelIds;            }, [labelIds]);
  useEffect(() => { pickingLabelsRef.current       = pickingLabels;       }, [pickingLabels]);
  useEffect(() => { onToggleLabelRef.current       = onToggleLabel;       }, [onToggleLabel]);
  useEffect(() => { onShiftClickPracticeRef.current = onShiftClickPractice; }, [onShiftClickPractice]);

  // Stable function — reads from refs, safe to use as map event listener
  const refreshLabels = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const source = map.getSource("labels");
    if (!source) return;
    const features = computeLabelFeatures(map, practicesRef.current, filteredIdsRef.current, originIdRef.current, hiddenAffiliationsRef.current, labelModeRef.current, labelIdsRef.current);
    source.setData({ type: "FeatureCollection", features });
  }, []);

  // Init map once
  useEffect(() => {
    const savedView = (() => { try { const s = sessionStorage.getItem("pf_mapView"); return s ? JSON.parse(s) : null; } catch { return null; } })();
    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: "mapbox://styles/mapbox/light-v11",
      center: savedView?.center ?? [-84.388, 33.749],
      zoom:   savedView?.zoom   ?? 9,
    });

    const style = document.createElement("style");
    style.textContent = `
      .practice-popup .mapboxgl-popup-content {
        background: rgba(255,255,255,0.5);
        padding: 6px 10px;
        font-size: 13px;
        font-weight: 600;
        box-shadow: 0 2px 6px rgba(0,0,0,0.15);
      }
      .practice-popup.mapboxgl-popup-anchor-bottom .mapboxgl-popup-tip { border-top-color: rgba(255,255,255,0.5); }
      .practice-popup.mapboxgl-popup-anchor-top    .mapboxgl-popup-tip { border-bottom-color: rgba(255,255,255,0.5); }
      .practice-popup.mapboxgl-popup-anchor-left   .mapboxgl-popup-tip { border-right-color: rgba(255,255,255,0.5); }
      .practice-popup.mapboxgl-popup-anchor-right  .mapboxgl-popup-tip { border-left-color: rgba(255,255,255,0.5); }
    `;
    document.head.appendChild(style);
    mapRef.current = map;

    map.once("load", () => {
      const empty = { type: "FeatureCollection", features: [] };

      // Highway highlight — sits below all custom layers
      map.addLayer({
        id: "highway-highlight",
        type: "line",
        source: "composite",
        "source-layer": "road",
        filter: ["in", "class", "motorway", "motorway_link", "trunk", "trunk_link"],
        layout: {
          "line-cap": "round",
          "line-join": "round",
          "visibility": showHighwaysRef.current ? "visible" : "none",
        },
        paint: {
          "line-color": "#f59e0b",
          "line-width": ["interpolate", ["linear"], ["zoom"], 8, 2, 14, 6],
          "line-opacity": 0.7,
        },
      });

      // Highway shield labels — visible at metro zoom, tied to highway toggle
      map.addLayer({
        id: "highway-labels",
        type: "symbol",
        source: "composite",
        "source-layer": "road",
        filter: ["in", "class", "motorway", "trunk"],
        minzoom: 8,
        layout: {
          "visibility": showHighwaysRef.current ? "visible" : "none",
          "symbol-placement": "line",
          "text-field": ["coalesce", ["get", "ref"], ["get", "name_en"]],
          "text-font": ["DIN Pro Bold", "Arial Unicode MS Bold"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 8, 12, 14, 16],
          "text-rotation-alignment": "viewport",
          "text-allow-overlap": false,
          "symbol-spacing": 500,
          "text-max-angle": 40,
        },
        paint: {
          "text-color": "#1a202c",
          "text-halo-color": "#fff",
          "text-halo-width": 2,
        },
      });

      map.addSource("patient-origins", { type: "geojson", data: empty });
      map.addLayer({
        id: "patient-origins-fill", type: "fill", source: "patient-origins",
        layout: { "visibility": "none" },
        paint: {
          "fill-color": [
            "interpolate", ["linear"], ["get", "normalized"],
            0, "#f7fcf5", 0.25, "#c7e9c0", 0.5, "#74c476", 0.75, "#238b45", 1, "#00441b",
          ],
          "fill-opacity": 0.65,
        },
      }, "highway-highlight");
      map.addLayer({
        id: "patient-origins-outline", type: "line", source: "patient-origins",
        layout: { "visibility": "none" },
        paint: { "line-color": "#004d00", "line-width": 0.8, "line-opacity": 0.6 },
      }, "highway-highlight");

      map.addSource("density", { type: "geojson", data: empty });
      map.addLayer({
        id: "density-fill", type: "fill", source: "density",
        layout: { "visibility": "none" },
        paint: {
          "fill-color": [
            "interpolate", ["linear"], ["get", "kids_per_sqmi"],
            0,    "#f7fbff",
            200,  "#c6dbef",
            500,  "#6baed6",
            1000, "#2171b5",
            2000, "#08306b",
          ],
          "fill-opacity": 0.55,
        },
      });
      map.addLayer({
        id: "density-outline", type: "line", source: "density",
        layout: { "visibility": "none" },
        paint: { "line-color": "#4a5568", "line-width": 0.5, "line-opacity": 0.5 },
      });

      map.addSource("isochrone", { type: "geojson", data: empty });
      map.addLayer({ id: "isochrone-fill", type: "fill", source: "isochrone",
        paint: { "fill-color": "#4f8ef7", "fill-opacity": 0.18 } });
      map.addLayer({ id: "isochrone-line", type: "line", source: "isochrone",
        paint: { "line-color": "#4f8ef7", "line-width": 2, "line-opacity": 0.7 } });

      map.addSource("routes", { type: "geojson", data: empty });
      map.addLayer({ id: "routes-line", type: "line", source: "routes",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#00A94F", "line-width": 2, "line-opacity": 0.5 } });

      map.addSource("tracts", { type: "geojson", data: empty });
      map.addLayer({ id: "tracts-line", type: "line", source: "tracts",
        paint: { "line-color": "#6b46c1", "line-width": 1, "line-opacity": 0.7 } });

      // Labels: collision handled by us, not Mapbox
      map.addSource("labels", { type: "geojson", data: empty });
      map.addLayer({
        id: "practice-labels",
        type: "symbol",
        source: "labels",
        layout: {
          "text-field": ["get", "name"],
          "text-size": FONT_SIZE,
          "text-anchor": ["get", "anchor"],  // geometry point is the label edge facing the dot
          "text-justify": "auto",
          "text-max-width": MAX_LBL_W / FONT_SIZE,
          "text-allow-overlap": true,
          "text-ignore-placement": true,
        },
        paint: {
          "text-color": "#2d3748",
          "text-halo-color": "rgba(255,255,255,0.9)",
          "text-halo-width": 1.5,
        },
      });

      // Recompute label positions after every pan/zoom
      map.on("moveend", () => {
        try {
          const c = map.getCenter();
          sessionStorage.setItem("pf_mapView", JSON.stringify({ center: [c.lng, c.lat], zoom: map.getZoom() }));
        } catch {}
        refreshLabels();
      });
      map.on("zoomend", refreshLabels);

      // Click on empty map space: set custom origin pin
      map.on("click", (e) => {
        if (pickingLabelsRef.current) return; // a near-miss shouldn't move the origin
        onMapClickRef.current?.(e.lngLat);
      });

      // Re-add sources/layers and re-apply data after WebGL context loss + restoration.
      // After context recovery Mapbox clears programmatically-added sources, so we
      // must re-add them before calling setData.
      map.on("style.load", () => {
        const empty = { type: "FeatureCollection", features: [] };

        if (!map.getLayer("highway-highlight")) {
          map.addLayer({
            id: "highway-highlight",
            type: "line",
            source: "composite",
            "source-layer": "road",
            filter: ["in", "class", "motorway", "motorway_link", "trunk", "trunk_link"],
            layout: {
              "line-cap": "round",
              "line-join": "round",
              "visibility": showHighwaysRef.current ? "visible" : "none",
            },
            paint: {
              "line-color": "#f59e0b",
              "line-width": ["interpolate", ["linear"], ["zoom"], 8, 2, 14, 6],
              "line-opacity": 0.7,
            },
          });
        }

        if (!map.getLayer("highway-labels")) {
          map.addLayer({
            id: "highway-labels",
            type: "symbol",
            source: "composite",
            "source-layer": "road",
            filter: ["in", "class", "motorway", "trunk"],
            minzoom: 8,
            layout: {
              "visibility": showHighwaysRef.current ? "visible" : "none",
              "symbol-placement": "line",
              "text-field": ["coalesce", ["get", "ref"], ["get", "name_en"]],
              "text-font": ["DIN Pro Bold", "Arial Unicode MS Bold"],
              "text-size": ["interpolate", ["linear"], ["zoom"], 8, 12, 14, 16],
              "text-rotation-alignment": "viewport",
              "text-allow-overlap": false,
              "symbol-spacing": 500,
              "text-max-angle": 40,
            },
            paint: {
              "text-color": "#1a202c",
              "text-halo-color": "#fff",
              "text-halo-width": 2,
            },
          });
        }

        if (!map.getSource("patient-origins")) {
          map.addSource("patient-origins", { type: "geojson", data: empty });
          map.addLayer({
            id: "patient-origins-fill", type: "fill", source: "patient-origins",
            layout: { "visibility": "none" },
            paint: {
              "fill-color": [
                "interpolate", ["linear"], ["get", "normalized"],
                0, "#f7fcf5", 0.25, "#c7e9c0", 0.5, "#74c476", 0.75, "#238b45", 1, "#00441b",
              ],
              "fill-opacity": 0.65,
            },
          }, "highway-highlight");
          map.addLayer({
            id: "patient-origins-outline", type: "line", source: "patient-origins",
            layout: { "visibility": "none" },
            paint: { "line-color": "#004d00", "line-width": 0.8, "line-opacity": 0.6 },
          }, "highway-highlight");
        }

        if (!map.getSource("density")) {
          map.addSource("density", { type: "geojson", data: empty });
          map.addLayer({
            id: "density-fill", type: "fill", source: "density",
            layout: { "visibility": "none" },
            paint: {
              "fill-color": [
                "interpolate", ["linear"], ["get", "kids_per_sqmi"],
                0, "#f7fbff", 200, "#c6dbef", 500, "#6baed6", 1000, "#2171b5", 2000, "#08306b",
              ],
              "fill-opacity": 0.55,
            },
          });
          map.addLayer({
            id: "density-outline", type: "line", source: "density",
            layout: { "visibility": "none" },
            paint: { "line-color": "#4a5568", "line-width": 0.5, "line-opacity": 0.5 },
          });
        }

        if (!map.getSource("isochrone")) {
          map.addSource("isochrone", { type: "geojson", data: empty });
          map.addLayer({ id: "isochrone-fill", type: "fill", source: "isochrone",
            paint: { "fill-color": "#4f8ef7", "fill-opacity": 0.18 } });
          map.addLayer({ id: "isochrone-line", type: "line", source: "isochrone",
            paint: { "line-color": "#4f8ef7", "line-width": 2, "line-opacity": 0.7 } });
        }

        if (!map.getSource("routes")) {
          map.addSource("routes", { type: "geojson", data: empty });
          map.addLayer({ id: "routes-line", type: "line", source: "routes",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: { "line-color": "#00A94F", "line-width": 2, "line-opacity": 0.5 } });
        }

        if (!map.getSource("tracts")) {
          map.addSource("tracts", { type: "geojson", data: empty });
          map.addLayer({ id: "tracts-line", type: "line", source: "tracts",
            paint: { "line-color": "#6b46c1", "line-width": 1, "line-opacity": 0.7 } });
        }

        if (!map.getSource("labels")) {
          map.addSource("labels", { type: "geojson", data: empty });
          map.addLayer({
            id: "practice-labels", type: "symbol", source: "labels",
            layout: {
              "text-field": ["get", "name"], "text-size": FONT_SIZE,
              "text-anchor": ["get", "anchor"], "text-justify": "auto", "text-max-width": MAX_LBL_W / FONT_SIZE,
              "text-allow-overlap": true, "text-ignore-placement": true,
            },
            paint: {
              "text-color": "#2d3748",
              "text-halo-color": "rgba(255,255,255,0.9)", "text-halo-width": 1.5,
            },
          });
        }

        const den = map.getSource("density");
        const iso = map.getSource("isochrone");
        const rts = map.getSource("routes");
        const trc = map.getSource("tracts");
        const poi = map.getSource("patient-origins");
        if (den) den.setData(densityGeoJSONRef.current ?? empty);
        if (iso) iso.setData(isochroneGeoJSONRef.current ?? empty);
        if (rts) rts.setData(routesGeoJSONRef.current  ?? empty);
        if (trc) trc.setData(tractGeoJSONRef.current   ?? empty);
        if (poi) poi.setData(patientOriginsGeoJSONRef.current ?? empty);
        refreshLabels();
      });
    });

    return () => {
      map.remove();
      markerMapRef.current = {};
    };
  }, [refreshLabels]);

  // Add / remove markers when practices list changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const syncMarkers = () => {
      const existing = markerMapRef.current;
      const newIds = new Set(practices.filter((p) => p.lat != null).map((p) => p.id));

      for (const id of Object.keys(existing)) {
        if (!newIds.has(Number(id))) { existing[id].marker.remove(); delete existing[id]; }
      }

      const practiceMap = Object.fromEntries(practices.map((p) => [p.id, p]));

      for (const p of practices) {
        if (p.lat == null || p.lng == null || existing[p.id]) continue;

        const el = document.createElement("div");
        const aff = p.affiliation ?? "";
        const isAyloMarker = aff.toLowerCase() === "aylo health";
        const markerSize = isAyloMarker ? 18 : 14;
        el.style.cssText = `width:${markerSize}px;height:${markerSize}px;cursor:pointer;${hiddenAffiliationsRef.current.has(aff) ? "display:none;" : ""}`;

        const isDeNovo = p.is_de_novo === true;
        const dot = document.createElement("div");
        dot.style.cssText = `
          width:${markerSize}px; height:${markerSize}px;
          background:${pickColor(p.id, originIdRef.current, filteredIdsRef.current, practiceMap)};
          border-radius:${isDeNovo ? "3px" : "50%"};
          border:2px solid #fff;
          box-shadow:${dotShadow(pickingLabelsRef.current, labelIdsRef.current.has(p.id))};
          transition:transform 0.15s;
          ${isAyloMarker ? "display:flex;align-items:center;justify-content:center;" : ""}
        `;
        if (isAyloMarker) {
          const label = document.createElement("span");
          label.textContent = "a";
          label.style.cssText = "color:#fff;font-size:10px;font-weight:700;font-family:serif;line-height:1;margin-top:1px;pointer-events:none;";
          dot.appendChild(label);
        }
        el.appendChild(dot);

        el.addEventListener("mouseenter", () => {
          dot.style.transform = "scale(1.4)";
          if (!marker.getPopup()?.isOpen()) marker.togglePopup();
        });
        el.addEventListener("mouseleave", () => {
          dot.style.transform = "";
          if (marker.getPopup()?.isOpen()) marker.togglePopup();
        });
        // Keep Mapbox's Shift-drag box zoom from swallowing a Shift-click on a marker
        el.addEventListener("mousedown", (e) => { if (e.shiftKey) e.stopPropagation(); });
        el.addEventListener("click",      (e) => {
          e.stopPropagation();
          if (pickingLabelsRef.current) onToggleLabelRef.current?.(p.id);
          else if (e.shiftKey) onShiftClickPracticeRef.current?.(p.id);
          else onSelectOrigin(p.id);
        });

        const marker = new mapboxgl.Marker({ element: el })
          .setLngLat([p.lng, p.lat])
          .setPopup(
            new mapboxgl.Popup({ offset: 12, closeButton: false, className: "practice-popup" })
              .setHTML(p.name)
          )
          .addTo(map);

        existing[p.id] = { marker, dot };
      }
    };

    if (map.isStyleLoaded()) syncMarkers();
    else map.once("load", syncMarkers);
  }, [practices, onSelectOrigin]);

  // Update marker colours in-place
  useEffect(() => {
    const practiceMap = Object.fromEntries(practicesRef.current.map((p) => [p.id, p]));
    for (const [idStr, { dot }] of Object.entries(markerMapRef.current)) {
      dot.style.background = pickColor(Number(idStr), originId, filteredIds, practiceMap);
    }
  }, [originId, filteredIds, practices]);

  // Show label-picking state on the dots and cursor
  useEffect(() => {
    for (const [idStr, { dot }] of Object.entries(markerMapRef.current)) {
      dot.style.boxShadow = dotShadow(pickingLabels, labelIds.has(Number(idStr)));
    }
    const canvas = mapRef.current?.getCanvas();
    if (canvas) canvas.style.cursor = pickingLabels ? "crosshair" : "";
  }, [pickingLabels, labelIds, practices]);

  // Show/hide markers based on affiliation visibility toggles
  useEffect(() => {
    const practiceMap = Object.fromEntries(practicesRef.current.map((p) => [p.id, p]));
    for (const [idStr, { marker }] of Object.entries(markerMapRef.current)) {
      const aff = practiceMap[Number(idStr)]?.affiliation ?? "";
      marker.getElement().style.display = hiddenAffiliations.has(aff) ? "none" : "";
    }
  }, [hiddenAffiliations, practices]);

  // Toggle highway highlight layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const vis = showHighways ? "visible" : "none";
    const update = () => {
      if (map.getLayer("highway-highlight"))
        map.setLayoutProperty("highway-highlight", "visibility", vis);
      if (map.getLayer("highway-labels"))
        map.setLayoutProperty("highway-labels", "visibility", vis);
    };
    if (map.getLayer("highway-highlight")) update();
    else map.once("load", update);
  }, [showHighways]);

  // Recompute labels whenever anything that decides which ones show changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.getSource("labels")) refreshLabels();
    else map.once("load", refreshLabels);
  }, [filteredIds, originId, practices, hiddenAffiliations, labelMode, labelIds, refreshLabels]);

  // Update driving routes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const empty = { type: "FeatureCollection", features: [] };
    const update = () => { const s = map.getSource("routes"); if (s) s.setData(routesGeoJSON ?? empty); };
    if (map.getSource("routes")) update(); else map.once("load", update);
  }, [routesGeoJSON]);

  // Fly to practice selected via search
  useEffect(() => {
    if (!flyToId) return;
    const map = mapRef.current;
    const p = practices.find((p) => p.id === flyToId);
    if (!map || !p?.lat) return;
    map.flyTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 12), duration: 800 });
  }, [flyToId, practices]);

  // Fit map to all practice markers
  useEffect(() => {
    if (!fitAllTrigger) return;
    const map = mapRef.current;
    if (!map) return;
    const bounds = new mapboxgl.LngLatBounds();
    practicesRef.current.forEach(p => {
      if (p.lat != null && p.lng != null) bounds.extend([p.lng, p.lat]);
    });
    if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 60, duration: 800 });
  }, [fitAllTrigger]);

  // Update isochrone and fit map to its bounds
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const empty = { type: "FeatureCollection", features: [] };
    const update = () => {
      const s = map.getSource("isochrone");
      if (!s) return;
      s.setData(isochroneGeoJSON ?? empty);
      if (isochroneGeoJSON?.features?.length) {
        const geom = isochroneGeoJSON.features[0]?.geometry;
        if (geom) {
          const bounds = new mapboxgl.LngLatBounds();
          const rings = geom.type === "Polygon" ? geom.coordinates
            : geom.type === "MultiPolygon" ? geom.coordinates.flatMap((p) => p)
            : [];
          rings.forEach((ring) => ring.forEach((pt) => bounds.extend(pt)));
          if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 60, duration: 800 });
        }
      }
    };
    if (map.getSource("isochrone")) update(); else map.once("load", update);
  }, [isochroneGeoJSON]);

  // Update census tract overlay
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const empty = { type: "FeatureCollection", features: [] };
    const update = () => { const s = map.getSource("tracts"); if (s) s.setData(tractGeoJSON ?? empty); };
    if (map.getSource("tracts")) update(); else map.once("load", update);
  }, [tractGeoJSON]);

  // Update density choropleth data
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const empty = { type: "FeatureCollection", features: [] };
    const update = () => { const s = map.getSource("density"); if (s) s.setData(densityGeoJSON ?? empty); };
    if (map.getSource("density")) update(); else map.once("load", update);
  }, [densityGeoJSON]);

  // Toggle density layer visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const vis = showDensity ? "visible" : "none";
    const update = () => {
      if (map.getLayer("density-fill")) map.setLayoutProperty("density-fill", "visibility", vis);
      if (map.getLayer("density-outline")) map.setLayoutProperty("density-outline", "visibility", vis);
    };
    if (map.getLayer("density-fill")) update(); else map.once("load", update);
  }, [showDensity]);

  // Manage custom pin marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (customOrigin) {
      if (customPinMarkerRef.current) {
        customPinMarkerRef.current.setLngLat([customOrigin.lng, customOrigin.lat]);
      } else {
        const el = document.createElement("div");
        el.style.cssText = "width:24px;height:24px;cursor:pointer;";
        const dot = document.createElement("div");
        dot.style.cssText = `
          width:24px; height:24px;
          background:#e53e3e; border:3px solid #fff;
          border-radius:50%; box-shadow:0 2px 8px rgba(0,0,0,0.3);
        `;
        el.appendChild(dot);
        el.addEventListener("click", (e) => e.stopPropagation());
        customPinMarkerRef.current = new mapboxgl.Marker({ element: el })
          .setLngLat([customOrigin.lng, customOrigin.lat])
          .addTo(map);
      }
    } else if (customPinMarkerRef.current) {
      customPinMarkerRef.current.remove();
      customPinMarkerRef.current = null;
    }
  }, [customOrigin]);

  // Update patient origins choropleth data
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const empty = { type: "FeatureCollection", features: [] };
    const update = () => { const s = map.getSource("patient-origins"); if (s) s.setData(patientOriginsGeoJSON ?? empty); };
    if (map.getSource("patient-origins")) update(); else map.once("load", update);
  }, [patientOriginsGeoJSON]);

  // Toggle patient origins layer visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const vis = showPatientOrigins && patientOriginsGeoJSON ? "visible" : "none";
    const update = () => {
      if (map.getLayer("patient-origins-fill")) map.setLayoutProperty("patient-origins-fill", "visibility", vis);
      if (map.getLayer("patient-origins-outline")) map.setLayoutProperty("patient-origins-outline", "visibility", vis);
    };
    if (map.getLayer("patient-origins-fill")) update(); else map.once("load", update);
  }, [showPatientOrigins, patientOriginsGeoJSON]);

  // Sync candidate POI markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const sync = () => {
      const existing = candidateMarkerMapRef.current;
      const currentIds = new Set((candidatePOIs ?? []).map((c) => c.id));

      for (const id of Object.keys(existing)) {
        if (!currentIds.has(id)) { existing[id].marker.remove(); delete existing[id]; }
      }

      for (const c of (candidatePOIs ?? [])) {
        if (existing[c.id]) continue;

        const el = document.createElement("div");
        el.style.cssText = "width:20px;height:20px;cursor:pointer;display:flex;align-items:center;justify-content:center;position:absolute;overflow:visible;";

        const diamond = document.createElement("div");
        diamond.style.cssText = `
          width:12px;height:12px;
          background:#d69e2e;
          border:2px solid #fff;
          transform:rotate(45deg);
          box-shadow:0 1px 4px rgba(0,0,0,0.35);
          flex-shrink:0;
          pointer-events:none;
        `;
        el.appendChild(diamond);

        const practice = practicesRef.current.find((p) => p.id === c.practice_id);

        const popupEl = document.createElement("div");
        popupEl.style.cssText = "display:flex;flex-direction:column;gap:4px;min-width:140px;max-width:220px;";

        const nameEl = document.createElement("strong");
        nameEl.textContent = c.name;
        nameEl.style.cssText = "font-size:13px;color:#1a202c;";
        popupEl.appendChild(nameEl);

        const addrEl = document.createElement("div");
        addrEl.textContent = c.address;
        addrEl.style.cssText = "font-size:11px;color:#718096;";
        popupEl.appendChild(addrEl);

        if (practice) {
          const practiceEl = document.createElement("div");
          practiceEl.textContent = `⬡ ${practice.name}`;
          practiceEl.style.cssText = "font-size:11px;color:#4a5568;font-weight:500;margin-top:2px;";
          popupEl.appendChild(practiceEl);
        }

        if (c.notes) {
          const notesEl = document.createElement("div");
          notesEl.textContent = c.notes;
          notesEl.style.cssText = "font-size:11px;color:#4a5568;border-top:1px solid #e2e8f0;padding-top:4px;margin-top:2px;";
          popupEl.appendChild(notesEl);
        }

        if (c.url) {
          const linkEl = document.createElement("a");
          linkEl.textContent = "View listing ↗";
          linkEl.href = c.url;
          linkEl.target = "_blank";
          linkEl.rel = "noopener noreferrer";
          linkEl.style.cssText = "font-size:11px;color:#3182ce;text-decoration:none;";
          popupEl.appendChild(linkEl);
        }

        const capturedId = c.id;
        const removeBtn = document.createElement("button");
        removeBtn.textContent = "Remove";
        removeBtn.style.cssText = "padding:3px 8px;font-size:11px;cursor:pointer;background:#e53e3e;color:#fff;border:none;border-radius:3px;margin-top:4px;align-self:flex-start;";
        removeBtn.onclick = () => onRemoveCandidateRef.current?.(capturedId);
        popupEl.appendChild(removeBtn);

        el.addEventListener("click", (e) => {
          e.stopPropagation();
          if (!marker.getPopup()?.isOpen()) marker.togglePopup();
        });

        const marker = new mapboxgl.Marker({ element: el })
          .setLngLat([c.lng, c.lat])
          .setPopup(new mapboxgl.Popup({ offset: 15, closeButton: true, className: "practice-popup" }).setDOMContent(popupEl))
          .addTo(map);

        const hoverLabel = document.createElement("div");
        hoverLabel.textContent = c.name;
        hoverLabel.style.cssText = `
          position:absolute;left:22px;top:50%;transform:translateY(-50%);
          background:rgba(255,255,255,0.93);color:#2d3748;
          font-size:11px;font-weight:600;padding:2px 7px;border-radius:3px;
          white-space:nowrap;pointer-events:none;
          box-shadow:0 1px 4px rgba(0,0,0,0.15);display:none;z-index:10;
        `;
        el.appendChild(hoverLabel);
        el.addEventListener("mouseenter", () => { hoverLabel.style.display = "block"; });
        el.addEventListener("mouseleave", () => {
          if (!showCandidateLabelsRef.current) hoverLabel.style.display = "none";
        });

        existing[c.id] = { marker, el, hoverLabel };
      }

      const display = showCandidatesRef.current ? "flex" : "none";
      for (const { el } of Object.values(existing)) {
        el.style.display = display;
      }
    };

    if (map.isStyleLoaded()) sync(); else map.once("load", sync);
  }, [candidatePOIs]);

  // Toggle candidate marker visibility
  useEffect(() => {
    const display = showCandidates ? "flex" : "none";
    for (const { el } of Object.values(candidateMarkerMapRef.current)) {
      el.style.display = display;
    }
  }, [showCandidates]);

  // Toggle always-on labels
  useEffect(() => {
    for (const { hoverLabel } of Object.values(candidateMarkerMapRef.current)) {
      if (hoverLabel) hoverLabel.style.display = showCandidateLabels ? "block" : "none";
    }
  }, [showCandidateLabels]);

  const zoom = (delta) => {
    const map = mapRef.current;
    if (map) map.zoomTo(map.getZoom() + delta, { duration: 200 });
  };

  const btnStyle = {
    width: 30, height: 30,
    background: "#fff",
    border: "1px solid rgba(0,0,0,0.2)",
    borderRadius: 4,
    cursor: "pointer",
    fontSize: 18,
    lineHeight: "28px",
    textAlign: "center",
    boxShadow: "0 1px 4px rgba(0,0,0,0.15)",
    userSelect: "none",
  };

  return (
    <div style={{ position: "relative", flex: 1, height: "100%", minWidth: 0 }}>
      <div ref={containerRef} style={{ width: "100%", height: "100%" }} />
      {pickingLabels && (
        <div style={{
          position: "absolute", top: 10, left: "50%", transform: "translateX(-50%)",
          display: "flex", alignItems: "center", gap: 10, padding: "6px 8px 6px 12px",
          background: "#fff", borderRadius: 6, boxShadow: "0 2px 8px rgba(0,0,0,0.2)",
          fontSize: 12, color: "#2d3748", whiteSpace: "nowrap",
        }}>
          Click practices to add or remove labels
          <button
            onClick={onStopPicking}
            style={{ padding: "3px 10px", fontSize: 12, border: "none", borderRadius: 4, background: "#2d6a4f", color: "#fff", cursor: "pointer" }}
          >
            Done
          </button>
        </div>
      )}
      <div style={{ position: "absolute", top: 10, right: 10, display: "flex", flexDirection: "column", gap: 4 }}>
        <button style={btnStyle} onClick={() => zoom(0.5)} title="Zoom in">+</button>
        <button style={btnStyle} onClick={() => zoom(-0.5)} title="Zoom out">−</button>
      </div>
    </div>
  );
}
