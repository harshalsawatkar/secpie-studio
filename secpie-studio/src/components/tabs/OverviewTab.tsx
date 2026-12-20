import type { EvalScorecard, HardwareProfileId, HardwareReport } from "../../lib/types";
import { CpuIcon, LaunchIcon, PauseIcon, PlayIcon, ShieldIcon } from "../Icons";
import { ShieldCanvas } from "../ShieldCanvas";
import { TiltCard } from "../TiltCard";

interface OverviewTabProps {
  profile: HardwareProfileId;
  hardware: HardwareReport;
  evals: EvalScorecard | null;
  findingCount: number;
  shaderPaused: boolean;
  inferenceActive: boolean;
  launchMessage: string | null;
  onToggleShaderPause: () => void;
  onToggleInferenceActive: () => void;
  onLaunchZed: () => void;
}

export function OverviewTab({
  profile,
  hardware,
  evals,
  findingCount,
  shaderPaused,
  inferenceActive,
  launchMessage,
  onToggleShaderPause,
  onToggleInferenceActive,
  onLaunchZed,
}: OverviewTabProps) {
  const vramPct = hardware.vramTotalGb > 0
    ? Math.min(100, (hardware.vramUsedGb / hardware.vramTotalGb) * 100)
    : 0;
  const ramUsedGb = Math.max(0, hardware.totalRamGb - hardware.availableRamGb);
  const ramPct = hardware.totalRamGb > 0 ? Math.min(100, (ramUsedGb / hardware.totalRamGb) * 100) : 0;
  const latPct = evals ? Math.min(100, (evals.scannerLatencyMs / 2000) * 100) : 0;
  const latLabel = evals ? `${evals.scannerLatencyMs} ms` : "secpie.exe not built";
  const latWidth = evals ? Math.max(4, latPct) : 0;

  return (
    <div className="stack animate-enter">
      <div className="overview-hero">
        <TiltCard accent="emerald" className="stack" ariaLabel="Zero-Egress Shield Monitor">
          <div className="row-between">
            <span className="pill pill-emerald">
              <span className="pulse-dot" /> 0 Bytes Egress
            </span>
            <span className="mono text-xs muted">profile: {profile}</span>
          </div>
          <ShieldCanvas paused={shaderPaused} inferenceActive={inferenceActive} />
          <div className="row" style={{ justifyContent: "center" }}>
            <button className="btn btn-ghost btn-sm" onClick={onToggleShaderPause}>
              {shaderPaused ? <PlayIcon size={13} /> : <PauseIcon size={13} />}
              {shaderPaused ? "Resume Shader" : "Pause GPU Shader"}
            </button>
            <button
              className={`btn btn-sm ${inferenceActive ? "btn-cyan" : "btn-ghost"}`}
              onClick={onToggleInferenceActive}
            >
              <CpuIcon size={13} />
              {inferenceActive ? "Inference Active" : "Simulate Inference"}
            </button>
          </div>
        </TiltCard>

        <div className="glass-panel stack" style={{ padding: "22px" }}>
          <div className="row-between">
            <div>
              <h2 className="heading-lg">Control Center</h2>
              <p className="muted text-sm">
                Local-only Rust runtime &middot; {hardware.gpuName ?? "CPU Inference Mode"}
              </p>
            </div>
            <button className="btn btn-primary" onClick={onLaunchZed}>
              <LaunchIcon size={15} /> Launch Zed
            </button>
          </div>

          <div className="stack">
            <div className="bar-row">
              <div className="bar-head">
                <span>GPU VRAM Allocation</span>
                <strong>{hardware.vramUsedGb.toFixed(1)} / {hardware.vramTotalGb.toFixed(1)} GB</strong>
              </div>
              <div className="bar-track">
                <div className="bar-fill bar-emerald" style={{ width: `${vramPct.toFixed(1)}%` }} />
              </div>
            </div>

            <div className="bar-row">
              <div className="bar-head">
                <span>System RAM Footprint</span>
                <strong>{ramUsedGb.toFixed(1)} / {hardware.totalRamGb.toFixed(0)} GB</strong>
              </div>
              <div className="bar-track">
                <div className="bar-fill bar-cyan" style={{ width: `${ramPct.toFixed(1)}%` }} />
              </div>
            </div>

            <div className="bar-row">
              <div className="bar-head">
                <span>Scanner Latency vs 2000ms Budget</span>
                <strong>{latLabel}</strong>
              </div>
              <div className="bar-track">
                <div className="bar-fill bar-amber" style={{ width: `${latWidth.toFixed(1)}%` }} />
              </div>
            </div>
          </div>

          {launchMessage && <div className="callout callout-cyan text-xs mono">{launchMessage}</div>}
        </div>
      </div>

      <div className="grid-4">
        <TiltCard accent="emerald">
          <div className="muted text-xs">Active Findings</div>
          <div className="heading-lg mono text-amber">{findingCount}</div>
          <div className="muted text-xs">5 packs including SECPIE-BP-*</div>
        </TiltCard>
        <TiltCard accent="cyan">
          <div className="muted text-xs">Eval Scorecard</div>
          <div className="heading-lg mono text-emerald">
            {evals ? `${Math.round(evals.overallScore * 100)}%` : "—"}
          </div>
          <div className="muted text-xs">
            {evals
              ? (evals.passed ? "All thresholds met" : "Regressions found")
              : "Build secpie.exe to run evals"}
          </div>
        </TiltCard>
        <TiltCard accent="emerald">
          <div className="muted text-xs">Specialist Agents</div>
          <div className="heading-lg mono text-cyan">4</div>
          <div className="muted text-xs">raw_shell_exec blocked</div>
        </TiltCard>
        <TiltCard accent="cyan">
          <div className="muted text-xs">Network Policy</div>
          <div className="row" style={{ gap: "6px", marginTop: "4px" }}>
            <ShieldIcon size={18} className="text-emerald" />
            <strong className="mono text-emerald">AIR-GAPPED</strong>
          </div>
          <div className="muted text-xs">Loopback IPC only</div>
        </TiltCard>
      </div>
    </div>
  );
}
