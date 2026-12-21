import type {
  HardwareProfileId,
  HardwareReport,
  ProfileSyncState,
} from "../../lib/types";
import { AlertIcon, CpuIcon } from "../Icons";
import { RingMeter } from "../RingMeter";
import { TiltCard } from "../TiltCard";

interface HardwareSectionProps {
  hardware: HardwareReport | null;
  profileSync: ProfileSyncState;
  loading: boolean;
  onRefresh: () => void;
  onSelectProfile: (profile: HardwareProfileId) => void;
}

function HardwareMetersCard({ hardware }: { hardware: HardwareReport }) {
  const hasGpu = Boolean(hardware.gpuName && hardware.vramTotalGb > 0);
  const ramUsed = Math.max(0, hardware.totalRamGb - hardware.availableRamGb);
  return (
    <TiltCard accent={hasGpu ? "emerald" : "cyan"}>
      <div className="row" style={{ justifyContent: "space-around" }}>
        {hasGpu && (
          <div data-testid="hardware-vram-display">
            <RingMeter
              value={hardware.vramUsedGb}
              max={Math.max(hardware.vramTotalGb, 1)}
              label={`${hardware.vramTotalGb.toFixed(1)} GB`}
              sublabel={`${hardware.vramUsedGb.toFixed(1)} GB used VRAM`}
              color={hardware.vramTotalGb >= 8 ? "emerald" : "amber"}
            />
          </div>
        )}
        <div data-testid="hardware-ram-display">
          <RingMeter
            value={ramUsed}
            max={Math.max(hardware.totalRamGb, 1)}
            label={`${hardware.availableRamGb.toFixed(0)} GB`}
            sublabel={`RAM free / ${hardware.totalRamGb.toFixed(0)} GB`}
            color="cyan"
          />
        </div>
      </div>
      {!hasGpu && (
        <div
          className="muted text-xs mono"
          data-testid="hardware-vram-display"
          style={{ textAlign: "center", marginTop: "8px" }}
        >
          CPU Inference Mode · Dedicated VRAM bar hidden
        </div>
      )}
    </TiltCard>
  );
}

function ProfileRadioGroup({
  hardware,
  activeProfile,
  onSelectProfile,
}: {
  hardware: HardwareReport;
  activeProfile: HardwareProfileId;
  onSelectProfile: (profile: HardwareProfileId) => void;
}) {
  return (
    <div className="stack-sm" role="radiogroup" aria-label="Hardware Profile">
      <button
        type="button"
        role="radio"
        aria-checked={activeProfile === "rtx3080"}
        data-testid="profile-card-rtx3080"
        className={`callout ${activeProfile === "rtx3080" ? "callout-emerald" : ""}`}
        style={{ textAlign: "left", cursor: "pointer" }}
        onClick={() => onSelectProfile("rtx3080")}
      >
        <div className="row-between">
          <strong>local-rtx3080</strong>
          <div className="row" style={{ gap: "6px" }}>
            {hardware.recommendedProfile === "rtx3080" && (
              <span className="pill pill-emerald">Recommended</span>
            )}
            {activeProfile === "rtx3080" && <span className="pill pill-cyan">Active</span>}
          </div>
        </div>
        <div className="muted text-xs">
          10 GB VRAM · Qwen3.5-9B / Sequential Stage Swap (16K ctx)
        </div>
      </button>

      <button
        type="button"
        role="radio"
        aria-checked={activeProfile === "laptop-cpu"}
        data-testid="profile-card-laptop-cpu"
        className={`callout ${activeProfile === "laptop-cpu" ? "callout-cyan" : ""}`}
        style={{ textAlign: "left", cursor: "pointer" }}
        onClick={() => onSelectProfile("laptop-cpu")}
      >
        <div className="row-between">
          <strong>local-cpu</strong>
          <div className="row" style={{ gap: "6px" }}>
            {hardware.recommendedProfile === "laptop-cpu" && (
              <span className="pill pill-cyan">Recommended</span>
            )}
            {activeProfile === "laptop-cpu" && <span className="pill pill-emerald">Active</span>}
          </div>
        </div>
        <div className="muted text-xs">
          CPU Inference Mode · Quantized 4B / 3B models (8K ctx)
        </div>
      </button>
    </div>
  );
}

export function HardwareSection({
  hardware,
  profileSync,
  loading,
  onRefresh,
  onSelectProfile,
}: HardwareSectionProps) {
  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h3 className="heading-md">Hardware &amp; Inference Profile</h3>
          <p className="muted text-xs" data-testid="hardware-gpu-name">
            {hardware
              ? hardware.gpuName
                ? `${hardware.gpuName} · ${hardware.cpuThreads} CPU threads`
                : `CPU-Only Mode · ${hardware.cpuThreads} CPU threads`
              : "Probing local GPU, VRAM, and RAM..."}
          </p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRefresh} disabled={loading}>
          <CpuIcon size={14} /> {loading ? "Probing..." : "Re-probe"}
        </button>
      </div>

      {hardware && (
        <div className="grid-2">
          <HardwareMetersCard hardware={hardware} />
          <ProfileRadioGroup
            hardware={hardware}
            activeProfile={profileSync.activeProfile}
            onSelectProfile={onSelectProfile}
          />
        </div>
      )}

      {profileSync.source === "manual_override" && (
        <div className="callout callout-amber row" data-testid="profile-override-warning">
          <AlertIcon size={15} className="text-amber" />
          <span className="text-xs">
            <strong>Manual Override:</strong> Active profile (<code>{profileSync.activeProfile}</code>)
            differs from detected hardware tier (<code>{profileSync.recommendedProfile}</code>).
          </span>
        </div>
      )}
    </div>
  );
}
