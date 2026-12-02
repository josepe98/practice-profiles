import React from "react";

const MODES = [
  ["off", "Off"],
  ["all", "All on screen"],
  ["selected", "Selected"],
];

const smallBtn = {
  padding: "4px 10px", fontSize: 12, fontWeight: 500, borderRadius: 4,
  border: "1px solid #cbd5e0", background: "#fff", color: "#4a5568", cursor: "pointer",
};

const hint = { fontSize: 11, color: "#718096", marginTop: 6 };

export default function LabelControls({ mode, onModeChange, selectedCount, onClear, picking }) {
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

      {mode === "all" && <div style={hint}>Labels that don't fit are left out. Zoom in to see more.</div>}

      {mode === "selected" && (
        <>
          <div style={{ display: "flex", alignItems: "center", marginTop: 8 }}>
            <span style={{ fontSize: 12, color: "#4a5568" }}>{selectedCount} selected</span>
            {selectedCount > 0 && <button onClick={onClear} style={{ ...smallBtn, marginLeft: "auto" }}>Clear</button>}
          </div>
          <div style={hint}>
            {picking
              ? "Click practices on the map. Press Done or Esc to finish."
              : "Click Selected again to change labels, or Shift-click a practice."}
          </div>
        </>
      )}
    </div>
  );
}
