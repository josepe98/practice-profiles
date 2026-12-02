export const DEFAULT_FILTER = { maxMinutes: 10 };

// Last applied filter this session, or null
export function getSavedFilter() {
  try { const s = sessionStorage.getItem("pf_filter"); return s ? JSON.parse(s) : null; } catch { return null; }
}

// Describe the radius of a Mapbox isochrone from the response itself, so the
// text always matches the area drawn. e.g. "10-minute drive", "6-mile drive"
export function describeCatchment(isochroneGeoJSON) {
  const props = isochroneGeoJSON?.features?.[0]?.properties;
  if (props?.contour == null) return null;
  if (props.metric === "distance") return `${+(props.contour / 1609.344).toFixed(1)}-mile drive`;
  return `${props.contour}-minute drive`;
}
