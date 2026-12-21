import type {
  HardwareProfileId,
  HardwareReport,
  ProfileSyncState,
  StudioState,
} from "./types";

export function deriveProfileSyncState(
  hardware: HardwareReport | null,
  studioState: StudioState | null,
  manualOverrideProfile: HardwareProfileId | null,
  highContext: boolean,
): ProfileSyncState {
  if (!hardware) {
    const fallbackProfile = studioState?.selectedProfile ?? "laptop-cpu";
    return {
      activeProfile: fallbackProfile,
      recommendedProfile: fallbackProfile,
      source: "probing",
      inferenceMode: "cpu",
      highContext,
    };
  }

  const recommended = hardware.recommendedProfile;
  const hasGpu = Boolean(hardware.gpuName && hardware.vramTotalGb > 0);
  const inferenceMode: "gpu" | "cpu" = hasGpu ? "gpu" : "cpu";

  if (manualOverrideProfile !== null) {
    return {
      activeProfile: manualOverrideProfile,
      recommendedProfile: recommended,
      source: manualOverrideProfile !== recommended ? "manual_override" : "saved",
      inferenceMode,
      highContext,
    };
  }

  if (studioState?.profileSource === "manual") {
    const saved = studioState.selectedProfile;
    return {
      activeProfile: saved,
      recommendedProfile: recommended,
      source: saved !== recommended ? "manual_override" : "saved",
      inferenceMode,
      highContext,
    };
  }

  return {
    activeProfile: recommended,
    recommendedProfile: recommended,
    source: "auto",
    inferenceMode,
    highContext,
  };
}

export function formatHardwarePillLabel(
  hardware: HardwareReport | null,
  sync: ProfileSyncState,
): string {
  if (!hardware || sync.source === "probing") {
    return "Probing hardware...";
  }
  if (hardware.gpuName && hardware.vramTotalGb > 0) {
    const shortGpu = hardware.gpuName
      .replace("NVIDIA GeForce ", "")
      .replace(" (Preview)", "");
    return `${shortGpu} · ${hardware.vramTotalGb.toFixed(0)} GB · local-${sync.activeProfile === "rtx3080" ? "rtx3080" : "cpu"}`;
  }
  return `CPU · ${hardware.cpuThreads}T · ${hardware.totalRamGb.toFixed(0)} GB · local-${sync.activeProfile === "rtx3080" ? "rtx3080" : "cpu"}`;
}
