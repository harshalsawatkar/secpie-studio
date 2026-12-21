import { useEffect, useState } from "preact/hooks";
import {
  detectHardware,
  getEvalScorecard,
  launchZed,
  listAgents,
  listAuditAndProvenance,
  listFindings,
  listFixAttempts,
  listMemory,
} from "../lib/ipc";
import type {
  AgentDescriptor,
  AuditAndProvenance,
  DashboardTabId,
  EvalScorecard,
  Finding,
  FixAttempt,
  HardwareProfileId,
  HardwareReport,
  MemoryEntry,
} from "../lib/types";
import {
  ActivityIcon,
  AlertIcon,
  DatabaseIcon,
  FileCheckIcon,
  LayersIcon,
  ShieldIcon,
} from "./Icons";
import { AgentsTab } from "./tabs/AgentsTab";
import { AuditTab } from "./tabs/AuditTab";
import { EvalsTab } from "./tabs/EvalsTab";
import { FindingsTab } from "./tabs/FindingsTab";
import { MemoryLoopTab } from "./tabs/MemoryLoopTab";
import { OverviewTab } from "./tabs/OverviewTab";

interface DashboardProps {
  profile: HardwareProfileId;
  workspaceRoot: string;
  onHardwareDetected?: (recommended: HardwareProfileId) => void;
}

const TABS: { id: DashboardTabId; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "agents", label: "Agents" },
  { id: "findings", label: "Security Findings" },
  { id: "evals", label: "Evals Scorecard" },
  { id: "memory", label: "Memory & Self-Fix" },
  { id: "audit", label: "Audit & Provenance" },
];

function TabIcon({ id }: { id: DashboardTabId }) {
  switch (id) {
    case "overview":
      return <ShieldIcon size={15} />;
    case "agents":
      return <LayersIcon size={15} />;
    case "findings":
      return <AlertIcon size={15} />;
    case "evals":
      return <ActivityIcon size={15} />;
    case "memory":
      return <DatabaseIcon size={15} />;
    case "audit":
      return <FileCheckIcon size={15} />;
  }
}

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function Dashboard({ profile, workspaceRoot, onHardwareDetected }: DashboardProps) {
  const [activeTab, setActiveTab] = useState<DashboardTabId>("overview");
  const [hardware, setHardware] = useState<HardwareReport | null>(null);
  const [agents, setAgents] = useState<AgentDescriptor[]>([]);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [evals, setEvals] = useState<EvalScorecard | null>(null);
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [attempts, setAttempts] = useState<FixAttempt[]>([]);
  const [auditData, setAuditData] = useState<AuditAndProvenance | null>(null);
  const [shaderPaused, setShaderPaused] = useState(false);
  const [inferenceActive, setInferenceActive] = useState(false);
  const [launchMessage, setLaunchMessage] = useState<string | null>(null);
  const [loadErrors, setLoadErrors] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    void Promise.allSettled([
      detectHardware(),
      listAgents(),
      listFindings(),
      getEvalScorecard(),
      listMemory(),
      listFixAttempts(),
      listAuditAndProvenance(),
    ]).then(([hw, ag, fi, ev, mem, fx, au]) => {
      if (!active) return;
      const errors: string[] = [];
      if (hw.status === "fulfilled") {
        setHardware(hw.value);
        onHardwareDetected?.(hw.value.recommendedProfile);
      } else errors.push(`hardware: ${toErrorMessage(hw.reason)}`);
      if (ag.status === "fulfilled") setAgents(ag.value);
      else errors.push(`agents: ${toErrorMessage(ag.reason)}`);
      if (fi.status === "fulfilled") setFindings(fi.value);
      else errors.push(`findings: ${toErrorMessage(fi.reason)}`);
      if (ev.status === "fulfilled") {
        if (ev.value.kind === "ready") {
          setEvals(ev.value.scorecard);
        }
      } else {
        errors.push(`evals: ${toErrorMessage(ev.reason)}`);
      }
      if (mem.status === "fulfilled") setMemories(mem.value);
      else errors.push(`memory: ${toErrorMessage(mem.reason)}`);
      if (fx.status === "fulfilled") setAttempts(fx.value);
      else errors.push(`autofix: ${toErrorMessage(fx.reason)}`);
      if (au.status === "fulfilled") setAuditData(au.value);
      else errors.push(`audit: ${toErrorMessage(au.reason)}`);
      setLoadErrors(errors);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleLaunchZed = async () => {
    try {
      const result = await launchZed(workspaceRoot);
      setLaunchMessage(result.message);
    } catch (err) {
      setLaunchMessage(`Failed launching stock Zed: ${toErrorMessage(err)}`);
    }
  };

  return (
    <section aria-label="SecPie Studio Control Center">
      <nav className="tabs-nav" role="tablist" aria-label="Control Center Sections">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`tab-pill ${activeTab === tab.id ? "active" : ""}`}
            onClick={() => setActiveTab(tab.id)}
          >
            <TabIcon id={tab.id} />
            <span>{tab.label}</span>
          </button>
        ))}
      </nav>

      {loadErrors.length > 0 && (
        <div
          className="callout row-between text-xs"
          role="alert"
          style={{
            marginBottom: "16px",
            borderColor: "rgba(239, 68, 68, 0.45)",
            background: "var(--red-soft)",
          }}
        >
          <span className="row text-red mono" style={{ gap: "8px" }}>
            <AlertIcon size={14} />
            <span>{loadErrors.join(" | ")}</span>
          </span>
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            onClick={() => setLoadErrors([])}
          >
            Dismiss
          </button>
        </div>
      )}

      {activeTab === "overview" && hardware && (
        <OverviewTab
          profile={profile}
          hardware={hardware}
          evals={evals}
          findingCount={findings.length}
          shaderPaused={shaderPaused}
          inferenceActive={inferenceActive}
          launchMessage={launchMessage}
          onToggleShaderPause={() => setShaderPaused((v) => !v)}
          onToggleInferenceActive={() => setInferenceActive((v) => !v)}
          onLaunchZed={() => void handleLaunchZed()}
        />
      )}
      {activeTab === "agents" && <AgentsTab agents={agents} />}
      {activeTab === "findings" && <FindingsTab findings={findings} />}
      {activeTab === "evals" && (
        evals ? (
          <EvalsTab evals={evals} />
        ) : (
          <div className="callout callout-amber text-sm">
            Evals are unavailable until <code>secpie.exe</code> is built (run{" "}
            <code>cargo build --release --bin secpie</code> in <code>secpie-core</code>).
          </div>
        )
      )}
      {activeTab === "memory" && <MemoryLoopTab memories={memories} attempts={attempts} />}
      {activeTab === "audit" && auditData && <AuditTab data={auditData} />}
    </section>
  );
}
