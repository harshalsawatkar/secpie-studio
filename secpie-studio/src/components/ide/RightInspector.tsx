import { useState } from "preact/hooks";
import type {
  AgentDescriptor,
  AuditAndProvenance,
  EvalScorecardResult,
  Finding,
  FixAttempt,
  InspectorTabId,
  MemoryEntry,
  ProfileSyncState,
} from "../../lib/types";
import { PauseIcon, PlayIcon } from "../Icons";
import { ShieldCanvas } from "../ShieldCanvas";
import { AgentsTab } from "../tabs/AgentsTab";
import { AuditTab } from "../tabs/AuditTab";
import { EvalsTab } from "../tabs/EvalsTab";
import { FindingsTab } from "../tabs/FindingsTab";
import { MemoryLoopTab } from "../tabs/MemoryLoopTab";

interface RightInspectorProps {
  activeTab: InspectorTabId;
  profileSync: ProfileSyncState;
  findings: Finding[];
  agents: AgentDescriptor[];
  memories: MemoryEntry[];
  attempts: FixAttempt[];
  auditData: AuditAndProvenance | null;
  evalResult: EvalScorecardResult | null;
  onChangeTab: (tab: InspectorTabId) => void;
  onSelectFinding: (finding: Finding) => void;
}

const INSPECTOR_TABS: { id: InspectorTabId; label: string }[] = [
  { id: "findings", label: "Findings" },
  { id: "agents", label: "Agents" },
  { id: "memory", label: "Memory" },
  { id: "audit", label: "Audit" },
  { id: "evals", label: "Evals" },
];

function EvalsInspectorView({ evalResult }: { evalResult: EvalScorecardResult | null }) {
  if (evalResult?.kind === "ready") {
    return <EvalsTab evals={evalResult.scorecard} />;
  }
  return (
    <div
      className="callout callout-cyan stack-sm"
      role="status"
      data-testid="evals-missing-info-card"
    >
      <strong className="text-sm text-cyan">
        Developer Evals Suite (Source Repository Only)
      </strong>
      <p className="muted text-xs">
        Your bundled offline scanner is active.{" "}
        {evalResult?.message ??
          "Golden eval fixtures (evals/golden) are included in the source repository."}
      </p>
    </div>
  );
}

export function RightInspector(p: RightInspectorProps) {
  const [shaderPaused, setShaderPaused] = useState(false);
  const autoPausedForCpu = p.profileSync.activeProfile === "laptop-cpu";

  return (
    <aside className="ide-inspector" aria-label="Security & Governance Inspector">
      <div className="ide-inspector-tabs" role="tablist" aria-label="Inspector Tabs">
        {INSPECTOR_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={p.activeTab === tab.id}
            data-testid={`inspector-tab-${tab.id}`}
            className={`tab-pill ${p.activeTab === tab.id ? "active" : ""}`}
            style={{ padding: "5px 9px", fontSize: "0.75rem" }}
            onClick={() => p.onChangeTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="ide-inspector-body">
        <div className="callout stack-sm" style={{ padding: "10px" }}>
          <div className="row-between">
            <span className="text-xs mono muted">
              Zero-Egress Monitor · {p.profileSync.activeProfile}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShaderPaused((v) => !v)}
            >
              {shaderPaused || autoPausedForCpu ? <PlayIcon size={12} /> : <PauseIcon size={12} />}
              {shaderPaused || autoPausedForCpu ? "Paused" : "Pause"}
            </button>
          </div>
          <div style={{ maxWidth: "160px", margin: "0 auto", width: "100%" }}>
            <ShieldCanvas paused={shaderPaused || autoPausedForCpu} />
          </div>
        </div>

        {p.activeTab === "findings" && (
          <FindingsTab findings={p.findings} onSelectFinding={p.onSelectFinding} />
        )}
        {p.activeTab === "agents" && <AgentsTab agents={p.agents} />}
        {p.activeTab === "memory" && (
          <MemoryLoopTab memories={p.memories} attempts={p.attempts} />
        )}
        {p.activeTab === "audit" && p.auditData && <AuditTab data={p.auditData} />}
        {p.activeTab === "evals" && <EvalsInspectorView evalResult={p.evalResult} />}
      </div>
    </aside>
  );
}
