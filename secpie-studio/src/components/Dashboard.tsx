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

export function Dashboard({ profile, workspaceRoot }: DashboardProps) {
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

  useEffect(() => {
    let active = true;
    void Promise.all([
      detectHardware(),
      listAgents(),
      listFindings(),
      getEvalScorecard(),
      listMemory(),
      listFixAttempts(),
      listAuditAndProvenance(),
    ]).then(([hw, ag, fi, ev, mem, fx, au]) => {
      if (!active) return;
      setHardware(hw);
      setAgents(ag);
      setFindings(fi);
      setEvals(ev);
      setMemories(mem);
      setAttempts(fx);
      setAuditData(au);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleLaunchZed = async () => {
    const result = await launchZed(workspaceRoot);
    setLaunchMessage(result.message);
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

      {activeTab === "overview" && hardware && evals && (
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
      {activeTab === "evals" && evals && <EvalsTab evals={evals} />}
      {activeTab === "memory" && <MemoryLoopTab memories={memories} attempts={attempts} />}
      {activeTab === "audit" && auditData && <AuditTab data={auditData} />}
    </section>
  );
}
