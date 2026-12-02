import React, { useMemo, useState } from "react";

const MODES = [
  ["off", "Off"],
  ["all", "All on screen"],
  ["selected", "Selected"],
];

const smallBtn = {
  padding: "4px 10px", fontSize: 12, fontWeight: 500, borderRadius: 4,
  border: "1px solid #cbd5e0", background: "#fff", color: "#4a5568", cursor: "pointer",
};

export default function LabelControls({
  practices, hiddenAffiliations, mode, onModeChange,
  selectedIds, onToggleId, onClear, picking, onTogglePicking,
}) {
  const [query, setQuery] = useState("");

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return practices
      .filter((p) => p.lat != null && p.lng != null && !hiddenAffiliations.has(p.affiliation ?? ""))
      .filter((p) => !q || p.name.toLowerCase().includes(q) || (p.affiliation ?? "").toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [practices, hiddenAffiliations, query]);

  return (
    <div>
      <div role="group" aria-label="Practice labels" style={{ display: "flex" }}>
        {MODES.map(([value, text], i) => {
          const active = mode === value;
          return (
            <button
              key={value}
              aria-pressed={active}
              onClick={() => onModeChange(value)}
              style={{
                ...smallBtn, flex: 1, padding: "5px 4px",
                borderRadius: i === 0 ? "4px 0 0 4px" : i === MODES.length - 1 ? "0 4px 4px 0" : 0,
                marginLeft: i ? -1 : 0,
                background: active ? "#2d6a4f" : "#fff",
                color: active ? "#fff" : "#4a5568",
              }}
            >
              {text}
            </button>
          );
        })}
      </div>

      {mode === "all" && (
        <div style={{ fontSize: 11, color: "#718096", marginTop: 6 }}>
          Labels that don't fit are left out. Zoom in to see more.
        </div>
      )}

      {mode === "selected" && (
        <div style={{ marginTop: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
            <button
              aria-pressed={picking}
              onClick={onTogglePicking}
              style={{
                ...smallBtn,
                borderColor: "#2d6a4f",
                background: picking ? "#2d6a4f" : "#fff",
                color: picking ? "#fff" : "#2d6a4f",
              }}
            >
              {picking ? "Done picking" : "Pick on map"}
            </button>
            {selectedIds.size > 0 && <button onClick={onClear} style={smallBtn}>Clear</button>}
            <span style={{ marginLeft: "auto", fontSize: 11, color: "#718096" }}>{selectedIds.size} selected</span>
          </div>
          <input
            placeholder="Filter by name or affiliation"
            aria-label="Filter practices to label"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: "100%", boxSizing: "border-box", padding: "4px 7px", fontSize: 12, borderRadius: 4, border: "1px solid #cbd5e0", marginBottom: 4 }}
          />
          <div style={{ maxHeight: 180, overflowY: "auto" }}>
            {rows.map((p) => (
              <label key={p.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "2px 0", cursor: "pointer", fontSize: 12, color: "#4a5568" }}>
                <input
                  type="checkbox"
                  checked={selectedIds.has(p.id)}
                  onChange={() => onToggleId(p.id)}
                  style={{ accentColor: "#2d6a4f", width: 13, height: 13, flexShrink: 0, cursor: "pointer" }}
                />
                <span title={p.name} style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.name}</span>
              </label>
            ))}
            {rows.length === 0 && (
              <div style={{ fontSize: 12, color: "#a0aec0", padding: "6px 0" }}>No matching practices.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
