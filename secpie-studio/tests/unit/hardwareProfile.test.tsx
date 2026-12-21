import { fireEvent, render, screen } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { HardwareSection } from "../../src/components/overlays/HardwareSection";
import { deriveProfileSyncState, formatHardwarePillLabel } from "../../src/lib/profileSync";
import type { HardwareReport, StudioState } from "../../src/lib/types";

const RTX_HARDWARE: HardwareReport = {
  cpuThreads: 20,
  totalRamGb: 16,
  availableRamGb: 11.5,
  gpuName: "NVIDIA GeForce RTX 3080",
  vramTotalGb: 10.0,
  vramUsedGb: 1.4,
  recommendedProfile: "rtx3080",
  tools: [],
};

const CPU_HARDWARE: HardwareReport = {
  cpuThreads: 20,
  totalRamGb: 16,
  availableRamGb: 10.2,
  gpuName: null,
  vramTotalGb: 0,
  vramUsedGb: 0,
  recommendedProfile: "laptop-cpu",
  tools: [],
};

const BASE_STUDIO_STATE: StudioState = {
  setupCompleted: false,
  lastWorkspaceRoot: null,
  recentWorkspaces: [],
  openTabs: [],
  activeTab: null,
  sidebarOpen: true,
  inspectorTab: "findings",
  bottomDrawerOpen: false,
  profileSource: "auto",
  selectedProfile: "rtx3080",
  highContext: false,
};

describe("Hardware Profile Sync (TC-04 & TC-10)", () => {
  it("TC-04: syncs RTX 3080 10 GB VRAM to local-rtx3080 without contradiction", () => {
    const sync = deriveProfileSyncState(RTX_HARDWARE, BASE_STUDIO_STATE, null, false);
    expect(sync.activeProfile).toBe("rtx3080");
    expect(sync.recommendedProfile).toBe("rtx3080");
    expect(sync.source).toBe("auto");
    expect(sync.inferenceMode).toBe("gpu");

    const pillLabel = formatHardwarePillLabel(RTX_HARDWARE, sync);
    expect(pillLabel).toContain("RTX 3080");
    expect(pillLabel).toContain("10 GB");
    expect(pillLabel).toContain("local-rtx3080");

    render(
      <HardwareSection
        hardware={RTX_HARDWARE}
        profileSync={sync}
        loading={false}
        onRefresh={vi.fn()}
        onSelectProfile={vi.fn()}
      />,
    );

    expect(screen.getByTestId("hardware-gpu-name")).toHaveTextContent("NVIDIA GeForce RTX 3080");
    expect(screen.getByTestId("hardware-vram-display")).toHaveTextContent("10.0 GB");
    expect(screen.getByTestId("profile-card-rtx3080")).toHaveTextContent("Recommended");
    expect(screen.getByTestId("profile-card-rtx3080")).toHaveTextContent("Active");
    expect(screen.queryByTestId("profile-override-warning")).toBeNull();
  });

  it("TC-10: defaults CPU-only hosts to local-cpu and warns on manual override", () => {
    const autoSync = deriveProfileSyncState(CPU_HARDWARE, BASE_STUDIO_STATE, null, false);
    expect(autoSync.activeProfile).toBe("laptop-cpu");
    expect(autoSync.recommendedProfile).toBe("laptop-cpu");
    expect(autoSync.inferenceMode).toBe("cpu");
    expect(formatHardwarePillLabel(CPU_HARDWARE, autoSync)).toContain("local-cpu");

    const onSelect = vi.fn();
    const { rerender } = render(
      <HardwareSection
        hardware={CPU_HARDWARE}
        profileSync={autoSync}
        loading={false}
        onRefresh={vi.fn()}
        onSelectProfile={onSelect}
      />,
    );

    expect(screen.getByTestId("hardware-vram-display")).toHaveTextContent("CPU Inference Mode");
    expect(screen.getByTestId("hardware-vram-display")).not.toHaveTextContent("0.0 / 0.0 GB");
    expect(screen.getByTestId("profile-card-laptop-cpu")).toHaveTextContent("Recommended");
    expect(screen.getByTestId("profile-card-laptop-cpu")).toHaveTextContent("Active");
    expect(screen.queryByTestId("profile-override-warning")).toBeNull();

    fireEvent.click(screen.getByTestId("profile-card-rtx3080"));
    expect(onSelect).toHaveBeenCalledWith("rtx3080");

    const manualSync = deriveProfileSyncState(CPU_HARDWARE, BASE_STUDIO_STATE, "rtx3080", false);
    expect(manualSync.source).toBe("manual_override");

    rerender(
      <HardwareSection
        hardware={CPU_HARDWARE}
        profileSync={manualSync}
        loading={false}
        onRefresh={vi.fn()}
        onSelectProfile={onSelect}
      />,
    );

    expect(screen.getByTestId("profile-override-warning")).toHaveTextContent("Manual Override");
  });
});
