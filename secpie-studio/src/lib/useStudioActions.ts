import { useCallback } from "preact/hooks";
import {
  detectHardware,
  getAntigravityPluginStatus,
  getOllamaStatus,
  installAntigravityPlugin,
  launchZed,
  openDemoWorkspace,
  openWorkspaceWindow,
  pickAndOpenWorkspaceWindow,
  pickWorkspaceFolder,
  pullOllamaModel,
  saveModelSlots,
  saveWizardConfig,
  testAntigravityPlugin,
  wireZedConfig,
} from "./ipc";
import type {
  AntigravityPluginInstallResult,
  AntigravityPluginStatus,
  AntigravityPluginTestResult,
  FactoryModelSlots,
  HardwareProfileId,
  HardwareReport,
  OllamaStatus,
  StudioState,
  WizardConfigResult,
  WorkspaceSession,
  ZedWireResult,
} from "./types";
import { errMsg } from "./useStudioAppState";

interface ActionParams {
  workspaceRoot: string;
  highContext: boolean;
  activeProfile: HardwareProfileId;
  manualProfile: HardwareProfileId | null;
  slots: FactoryModelSlots;
  recentWorkspaces: string[];
  loadWorkspace: (root: string) => Promise<void>;
  persistState: (patch: Partial<StudioState>) => void;
  setGlobalError: (msg: string | null) => void;
  setAnnouncement: (msg: string) => void;
  setSavedConfig: (cfg: WizardConfigResult | null) => void;
  setSlots: (slots: FactoryModelSlots) => void;
  setOverlayLoading: (v: boolean) => void;
  setZedMissingMsg: (v: string | null) => void;
  setOpenWindows: (fn: (prev: WorkspaceSession[]) => WorkspaceSession[]) => void;
  setHardware: (hw: HardwareReport) => void;
  setOllamaStatus: (st: OllamaStatus) => void;
  setPluginInstallResult: (r: AntigravityPluginInstallResult) => void;
  setPluginStatus: (st: AntigravityPluginStatus) => void;
  setPluginTestResult: (r: AntigravityPluginTestResult) => void;
  setZedResult: (r: ZedWireResult) => void;
}

function buildOverlayActions(p: ActionParams) {
  const track = (win: WorkspaceSession | null) => {
    if (win) p.setOpenWindows((prev) => [...prev.filter((w) => w.windowLabel !== win.windowLabel), win]);
  };
  return {
    pickNewWindow: () => void pickAndOpenWorkspaceWindow().then(track),
    openNewWindow: (ws: string) => void openWorkspaceWindow(ws).then(track),
    refreshHardware: () => {
      p.setOverlayLoading(true);
      void detectHardware().then(p.setHardware).finally(() => p.setOverlayLoading(false));
    },
    refreshOllama: (url: string) => void getOllamaStatus(url).then(p.setOllamaStatus),
    pullModel: (_slot: "coding" | "reviewer" | "approver", tag: string) => {
      p.setOverlayLoading(true);
      void pullOllamaModel(p.slots.baseUrl, tag).then((r) => p.setAnnouncement(r.status)).finally(() => p.setOverlayLoading(false));
    },
    installPlugin: () => {
      p.setOverlayLoading(true);
      void installAntigravityPlugin(p.workspaceRoot || undefined)
        .then((r) => { p.setPluginInstallResult(r); return getAntigravityPluginStatus().then(p.setPluginStatus); })
        .finally(() => p.setOverlayLoading(false));
    },
    testPlugin: () => {
      p.setOverlayLoading(true);
      void testAntigravityPlugin().then(p.setPluginTestResult).finally(() => p.setOverlayLoading(false));
    },
    wireZed: () => {
      p.setOverlayLoading(true);
      void wireZedConfig().then(p.setZedResult).finally(() => p.setOverlayLoading(false));
    },
  };
}

export function useStudioActions(p: ActionParams) {
  const openFolder = useCallback(async () => {
    try {
      const picked = await pickWorkspaceFolder();
      if (!picked) return;
      await p.loadWorkspace(picked);
      const recents = [picked, ...p.recentWorkspaces.filter((x) => x !== picked)].slice(0, 8);
      p.persistState({ lastWorkspaceRoot: picked, recentWorkspaces: recents });
      p.setAnnouncement(`Opened workspace ${picked}`);
    } catch (err) {
      p.setGlobalError(`Open folder failed: ${errMsg(err)}`);
    }
  }, [p]);

  const openDemoSample = useCallback(async () => {
    try {
      await p.loadWorkspace(await openDemoWorkspace());
      p.setAnnouncement("Loaded offline demo security workspace");
    } catch (err) {
      p.setGlobalError(`Failed loading demo workspace: ${errMsg(err)}`);
    }
  }, [p]);

  const saveOverlayConfig = useCallback(async () => {
    p.setOverlayLoading(true);
    try {
      p.setSavedConfig(await saveWizardConfig(p.activeProfile, p.workspaceRoot, p.highContext));
      const res = await saveModelSlots(p.slots);
      p.setSlots(res.slots);
      p.persistState({
        setupCompleted: true,
        profileSource: p.manualProfile ? "manual" : "auto",
        selectedProfile: p.activeProfile,
        highContext: p.highContext,
        modelSlots: res.slots,
      });
      p.setAnnouncement("Saved local configuration and model slots");
    } catch (err) {
      p.setGlobalError(`Failed saving configuration: ${errMsg(err)}`);
    } finally {
      p.setOverlayLoading(false);
    }
  }, [p]);

  const launchStockZed = useCallback(async () => {
    try {
      const res = await launchZed(p.workspaceRoot);
      if (res.launched) { p.setZedMissingMsg(null); p.setAnnouncement(res.message); }
      else { p.setZedMissingMsg(res.message); }
    } catch (err) {
      p.setZedMissingMsg(errMsg(err));
    }
  }, [p]);

  return { openFolder, openDemoSample, saveOverlayConfig, launchStockZed, ...buildOverlayActions(p) };
}
