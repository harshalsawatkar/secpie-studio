import type {
  PreviewHardwarePreset,
  PreviewOllamaPreset,
  PreviewScenarioPreset,
} from "../../lib/previewSimulator";

interface PreviewModeBarProps {
  scenario: PreviewScenarioPreset;
  onChangeScenario: (next: PreviewScenarioPreset) => void;
}

const BAR_STYLE = {
  height: "28px",
  flexShrink: 0,
  background: "var(--surface)",
  borderBottom: "1px solid var(--border)",
  padding: "0 12px",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  fontSize: "0.74rem",
  color: "var(--muted)",
};

const SELECT_STYLE = {
  height: "20px",
  padding: "0 6px",
  borderRadius: "4px",
  border: "1px solid var(--border)",
  background: "var(--bg)",
  color: "var(--text)",
  fontSize: "0.72rem",
  cursor: "pointer",
};

export function PreviewModeBar({ scenario, onChangeScenario }: PreviewModeBarProps) {
  return (
    <div data-testid="preview-mode-bar" style={BAR_STYLE}>
      <style>{".preview-ide-slot > .ide-root { height: 100%; }"}</style>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
        <span style={{ width: "6px", height: "6px", borderRadius: "999px", background: "var(--accent)", flexShrink: 0 }} />
        <span style={{ color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          Cloud UI Preview · Simulated Hardware &amp; Ollama (No Model Downloads)
        </span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
        <select
          aria-label="Preview Hardware"
          style={SELECT_STYLE}
          value={scenario.hardware}
          onChange={(e) =>
            onChangeScenario({ ...scenario, hardware: e.currentTarget.value as PreviewHardwarePreset })
          }
        >
          <option value="rtx3080">RTX 3080 10 GB</option>
          <option value="laptop-cpu">CPU Laptop 16 GB</option>
          <option value="workstation24">Workstation 24 GB</option>
        </select>
        <select
          aria-label="Preview Ollama State"
          style={SELECT_STYLE}
          value={scenario.ollama}
          onChange={(e) =>
            onChangeScenario({ ...scenario, ollama: e.currentTarget.value as PreviewOllamaPreset })
          }
        >
          <option value="ready">Ready</option>
          <option value="no_models">Running (No Models)</option>
          <option value="stopped">Stopped</option>
          <option value="not_installed">Not Installed</option>
        </select>
      </div>
    </div>
  );
}
