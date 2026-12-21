import type { FactoryModelSlots } from "../../lib/types";

interface FactoryPreviewPaneProps {
  slots: FactoryModelSlots;
  onOpenModelsSetup: () => void;
  onSwitchToCode: () => void;
}

export function FactoryPreviewPane({
  slots,
  onOpenModelsSetup,
  onSwitchToCode,
}: FactoryPreviewPaneProps) {
  return (
    <section
      className="ide-editor-host"
      style={{ padding: "24px", overflowY: "auto" }}
      aria-label="Software Factory Preview"
    >
      <div className="glass-panel stack" style={{ maxWidth: "760px", margin: "auto", padding: "24px" }}>
        <div className="row-between">
          <div>
            <h2 className="heading-md">
              Software Factory (<code>v0.4.0</code> Preview — Configure Ollama 3-Slot Models Ready)
            </h2>
            <p className="muted text-sm">
              Your open CodeMirror 6 tabs, dirty buffers, and cursor positions remain live under the Code tab.
            </p>
          </div>
          <span className="pill pill-cyan">{slots.swapPolicy}</span>
        </div>

        <div className="grid-3">
          <div className="callout stack-sm">
            <span className="text-xs muted">Coding / Builder Slot</span>
            <strong className="mono text-sm">{slots.codingModel}</strong>
          </div>
          <div className="callout stack-sm">
            <span className="text-xs muted">Reviewer Reasoning Slot</span>
            <strong className="mono text-sm">{slots.reviewerModel}</strong>
          </div>
          <div className="callout stack-sm">
            <span className="text-xs muted">Approver Reasoning Slot</span>
            <strong className="mono text-sm">{slots.approverModel}</strong>
          </div>
        </div>

        <div className="row" style={{ gap: "10px" }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={onOpenModelsSetup}>
            Configure Ollama 3-Slot Models
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onSwitchToCode}>
            Return to Code Editor
          </button>
        </div>
      </div>
    </section>
  );
}
