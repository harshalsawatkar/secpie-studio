import type { PreviewScenario } from "../types";

interface PreviewToolbarProps {
  scenario: PreviewScenario;
  onChangeScenario: (next: PreviewScenario) => void;
}

export function PreviewToolbar({ scenario, onChangeScenario }: PreviewToolbarProps) {
  return (
    <div className="preview-toolbar" data-testid="preview-toolbar">
      <span className="preview-caption">
        VS Code Extension UI Preview · Simulated Hardware &amp; Ollama
      </span>
      <div className="preview-toolbar-controls">
        <select
          className="select"
          aria-label="Preview Hardware"
          data-testid="preview-hardware-select"
          value={scenario.hardware}
          onChange={(e) =>
            onChangeScenario({
              ...scenario,
              hardware: (e.currentTarget as HTMLSelectElement).value as PreviewScenario["hardware"],
            })
          }
        >
          <option value="rtx3080">RTX 3080 10 GB</option>
          <option value="laptop-cpu">CPU Laptop 16 GB</option>
          <option value="workstation24">Workstation 24 GB</option>
        </select>
        <select
          className="select"
          aria-label="Preview Ollama State"
          data-testid="preview-ollama-select"
          value={scenario.ollama}
          onChange={(e) =>
            onChangeScenario({
              ...scenario,
              ollama: (e.currentTarget as HTMLSelectElement).value as PreviewScenario["ollama"],
            })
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
