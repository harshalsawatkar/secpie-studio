import type {
  HardwareProfileId,
  HardwareReport,
  ModelVerificationItem,
  ScanReport,
  WizardConfigResult,
  ZedWireResult,
} from "../lib/types";
import { AlertIcon, CheckIcon, CpuIcon, LaunchIcon, LockIcon, ShieldIcon } from "./Icons";
import { RingMeter } from "./RingMeter";
import { ShieldCanvas } from "./ShieldCanvas";
import { TiltCard } from "./TiltCard";

export function StepWelcome({
  workspaceRoot,
  onWorkspaceChange,
}: {
  workspaceRoot: string;
  onWorkspaceChange: (value: string) => void;
}) {
  return (
    <div className="overview-hero">
      <ShieldCanvas label="Local-Only Air-Gap" />
      <div className="stack">
        <span className="pill pill-emerald" style={{ width: "fit-content" }}>
          <LockIcon size={12} /> Zero-Egress Pledge
        </span>
        <h2 className="heading-lg">Private, local-first security &amp; coding studio.</h2>
        <p className="muted text-sm">
          SecPie Studio coordinates local GGUF inference, offline SAST/secret scanning,
          encrypted agent memory, and stock Zed editing. Source code and prompts never leave
          this workstation.
        </p>
        <div className="grid-2">
          <div className="callout callout-emerald">
            <strong className="text-emerald">0 External Calls</strong>
            <div className="muted text-xs">Strict CSP, no CDN fonts, no telemetry.</div>
          </div>
          <div className="callout callout-cyan">
            <strong className="text-cyan">Rust Native Core</strong>
            <div className="muted text-xs">Zero-Python runtime with path-jailed IPC.</div>
          </div>
        </div>
        <label className="stack-sm text-sm muted">
          <span>Workspace Root Path</span>
          <input
            className="input mono"
            type="text"
            value={workspaceRoot}
            onInput={(e) => onWorkspaceChange((e.currentTarget as HTMLInputElement).value)}
            placeholder="h:\SGH\SecPie"
          />
        </label>
      </div>
    </div>
  );
}

export function StepHardware({
  hardware,
  selectedProfile,
  onSelectProfile,
  onRefresh,
  loading,
}: {
  hardware: HardwareReport;
  selectedProfile: HardwareProfileId;
  onSelectProfile: (profile: HardwareProfileId) => void;
  onRefresh: () => void;
  loading: boolean;
}) {
  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h2 className="heading-md">Hardware Detection</h2>
          <p className="muted text-sm">
            {hardware.gpuName ?? "No discrete GPU detected"} &middot; {hardware.cpuThreads} CPU threads
          </p>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={onRefresh} disabled={loading}>
          <CpuIcon size={14} /> {loading ? "Probing..." : "Re-probe Hardware"}
        </button>
      </div>

      <div className="grid-2">
        <TiltCard accent="emerald">
          <div className="row" style={{ justifyContent: "space-around" }}>
            <RingMeter
              value={hardware.vramUsedGb}
              max={Math.max(hardware.vramTotalGb, 1)}
              label={`${hardware.vramUsedGb.toFixed(1)}G`}
              sublabel={`of ${hardware.vramTotalGb.toFixed(0)}G VRAM`}
              color={hardware.vramTotalGb >= 8 ? "emerald" : "amber"}
            />
            <RingMeter
              value={hardware.totalRamGb - hardware.availableRamGb}
              max={Math.max(hardware.totalRamGb, 1)}
              label={`${hardware.availableRamGb.toFixed(0)}G`}
              sublabel={`RAM free / ${hardware.totalRamGb.toFixed(0)}G`}
              color="cyan"
            />
          </div>
        </TiltCard>

        <div className="stack-sm">
          <button
            className={`callout ${selectedProfile === "rtx3080" ? "callout-emerald" : ""}`}
            style={{ textAlign: "left", cursor: "pointer" }}
            onClick={() => onSelectProfile("rtx3080")}
          >
            <div className="row-between">
              <strong>local-rtx3080</strong>
              {hardware.recommendedProfile === "rtx3080" && (
                <span className="pill pill-emerald">Recommended</span>
              )}
            </div>
            <div className="muted text-xs">Qwen3.5-9B Q4_K_M + Qwen3-Embedding-0.6B (16K ctx)</div>
          </button>
          <button
            className={`callout ${selectedProfile === "laptop-cpu" ? "callout-cyan" : ""}`}
            style={{ textAlign: "left", cursor: "pointer" }}
            onClick={() => onSelectProfile("laptop-cpu")}
          >
            <div className="row-between">
              <strong>local-cpu</strong>
              {hardware.recommendedProfile === "laptop-cpu" && (
                <span className="pill pill-cyan">Recommended</span>
              )}
            </div>
            <div className="muted text-xs">Qwen3.5-4B Q4_K_M + Qwen3-Embedding-0.6B (8K ctx)</div>
          </button>
        </div>
      </div>

      <div className="stack-sm">
        <span className="text-xs muted mono">TOOLCHAIN STATUS</span>
        <div className="row">
          {hardware.tools.map((tool) => (
            <span
              key={tool.name}
              className={`pill ${tool.installed ? "pill-emerald" : "pill-amber"}`}
              title={tool.detail}
            >
              {tool.installed ? <CheckIcon size={12} /> : <AlertIcon size={12} />}
              {tool.name}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function StepModels({
  models,
  selectedProfile,
  highContext,
  onToggleHighContext,
  onSaveConfig,
  savedConfig,
  loading,
}: {
  models: ModelVerificationItem[];
  selectedProfile: HardwareProfileId;
  highContext: boolean;
  onToggleHighContext: () => void;
  onSaveConfig: () => void;
  savedConfig: WizardConfigResult | null;
  loading: boolean;
}) {
  const statusBadge = (status: ModelVerificationItem["status"]) => {
    if (status === "verified") return "pill-emerald";
    if (status === "mismatch") return "pill-red";
    return "pill-amber";
  };

  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h2 className="heading-md">Model Profile &amp; SHA-256 Verification</h2>
          <p className="muted text-sm">
            Apache-2.0 local GGUF weights verified against <code>models.manifest.json</code>.
          </p>
        </div>
        <button className="btn btn-primary btn-sm" onClick={onSaveConfig} disabled={loading}>
          {savedConfig ? "Config Saved" : "Save .env.local & API Key"}
        </button>
      </div>

      <div className="grid-3">
        {models.map((m) => (
          <TiltCard key={m.id} accent={m.status === "verified" ? "emerald" : "cyan"}>
            <div className="stack-sm">
              <div className="row-between">
                <span className="pill pill-cyan">{m.quantization}</span>
                <span className={`pill ${statusBadge(m.status)}`}>
                  {m.status.replace("_", " ")}
                </span>
              </div>
              <strong className="mono text-sm">{m.filename}</strong>
              <span className="muted text-xs">
                {m.role} &middot; {m.approxSizeGb} GB &middot; {m.license}
              </span>
              <span className="muted text-xs mono">repo: {m.sourceSlug}</span>
              <span className="muted text-xs mono">
                sha256: {m.expectedSha256.slice(0, 18)}...
              </span>
            </div>
          </TiltCard>
        ))}
      </div>

      <div className="callout row-between">
        <div>
          <strong>High-Context KV Cache ({selectedProfile === "rtx3080" ? "32K" : "16K"})</strong>
          <div className="muted text-xs">Uses Q8_0 KV quantization to protect local VRAM budget.</div>
        </div>
        <button
          className={`btn btn-sm ${highContext ? "btn-primary" : "btn-ghost"}`}
          onClick={onToggleHighContext}
        >
          {highContext ? "Enabled" : "Standard"}
        </button>
      </div>
      {savedConfig && (
        <div className="callout callout-emerald text-xs mono">
          Saved {savedConfig.envFilePath} &middot; profile={savedConfig.profile} &middot; CSPRNG api_key ready:{" "}
          {String(savedConfig.apiKeyReady)}
        </div>
      )}
    </div>
  );
}

export function StepWireZed({
  zedResult,
  onWireZed,
  loading,
}: {
  zedResult: ZedWireResult | null;
  onWireZed: () => void;
  loading: boolean;
}) {
  return (
    <div className="stack">
      <h2 className="heading-md">Wire Stock Zed &amp; Antigravity Plugin</h2>
      <p className="muted text-sm">
        SecPie uses stock Zed directly for code editing and backs up your existing settings before
        merging local ACP agent config.
      </p>
      <div className="grid-2">
        <TiltCard accent="cyan">
          <div className="stack-sm">
            <div className="row-between">
              <strong>Stock Zed ACP Settings</strong>
              <span className={`pill ${zedResult?.wired ? "pill-emerald" : "pill-amber"}`}>
                {zedResult?.wired ? "Wired" : "Pending"}
              </span>
            </div>
            <p className="muted text-xs">
              Backs up <code>%APPDATA%\Zed\settings.json</code> and merges local SecPie ACP server
              endpoints bound strictly to loopback.
            </p>
            <button className="btn btn-primary btn-sm" onClick={onWireZed} disabled={loading}>
              <ShieldIcon size={14} /> {loading ? "Wiring..." : "Backup & Wire Zed"}
            </button>
          </div>
        </TiltCard>
        <TiltCard accent="emerald">
          <div className="stack-sm">
            <div className="row-between">
              <strong>Antigravity Plugin Bundle</strong>
              <span className="pill pill-emerald">
                {zedResult?.antigravityPluginReady ? "Linked" : "Ready"}
              </span>
            </div>
            <p className="muted text-xs">
              Includes <code>secpie-plugin/rules/AGENTS.md</code>, 4 specialist agents, and mandatory{" "}
              <code>SECPIE-BP-*</code> engineering rules.
            </p>
            <span className="mono text-xs muted">secpie-plugin/mcp_config.json (stdio local)</span>
          </div>
        </TiltCard>
      </div>
      {zedResult && (
        <div className="callout callout-emerald text-xs mono">
          Backup: {zedResult.backupPath} &middot; Target: {zedResult.settingsPath}
        </div>
      )}
    </div>
  );
}

export function StepSmokeScan({
  scanReport,
  onRunScan,
  onLaunchZed,
  launchMessage,
  loading,
}: {
  scanReport: ScanReport | null;
  onRunScan: () => void;
  onLaunchZed: () => void;
  launchMessage: string | null;
  loading: boolean;
}) {
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  if (scanReport) {
    for (const f of scanReport.findings) {
      counts[f.severity] += 1;
    }
  }

  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h2 className="heading-md">Live Smoke Scan &amp; Launch</h2>
          <p className="muted text-sm">
            Verify offline scanners run cleanly before opening Zed or entering the Control Center.
          </p>
        </div>
        <div className="row">
          <button className="btn btn-primary btn-sm" onClick={onRunScan} disabled={loading}>
            {loading ? "Scanning..." : "Run Smoke Scan"}
          </button>
          <button className="btn btn-cyan btn-sm" onClick={onLaunchZed}>
            <LaunchIcon size={14} /> Launch Stock Zed
          </button>
        </div>
      </div>

      {scanReport ? (
        <div className="grid-4">
          <div className="callout">
            <div className="muted text-xs">Files Scanned</div>
            <strong className="heading-md mono">{scanReport.scanned_files}</strong>
          </div>
          <div className="callout callout-amber">
            <div className="text-xs text-red">Critical / High</div>
            <strong className="heading-md mono">{counts.critical} / {counts.high}</strong>
          </div>
          <div className="callout">
            <div className="text-xs text-amber">Medium / Low</div>
            <strong className="heading-md mono">{counts.medium} / {counts.low}</strong>
          </div>
          <div className="callout callout-emerald">
            <div className="text-xs text-emerald">Rule Packs</div>
            <strong className="heading-md mono">{scanReport.packs.length} active</strong>
          </div>
        </div>
      ) : (
        <div className="callout muted text-sm">
          Click <strong>Run Smoke Scan</strong> to execute all 5 local rule packs (including{" "}
          <code>best-practices</code>).
        </div>
      )}

      {launchMessage && <div className="callout callout-cyan text-xs mono">{launchMessage}</div>}
    </div>
  );
}
