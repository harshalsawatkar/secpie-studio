import { useCallback } from "preact/hooks";
import {
  detectHardware,
  getAntigravityPluginStatus,
  getOllamaStatus,
  installAntigravityPlugin,
  launchZed,
  ollamaChat,
  openDemoWorkspace,
  openWorkspaceWindow,
  pickAndOpenWorkspaceWindow,
  pickWorkspaceFolder,
  pullOllamaModel,
  saveModelSlots,
  saveWizardConfig,
  startOllamaDaemon,
  testAntigravityPlugin,
  wireZedConfig,
} from "./ipc";
import type {
  AntigravityPluginInstallResult,
  AntigravityPluginStatus,
  AntigravityPluginTestResult,
  FactoryModelSlots,
  Finding,
  HardwareProfileId,
  HardwareReport,
  OllamaChatMessage,
  OllamaPullProgressEvent,
  OllamaStatus,
  OpenEditorTab,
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
  findings: Finding[];
  activeTab: OpenEditorTab | null;
  selectedChatModel: string;
  chatMessages: OllamaChatMessage[];
  chatSending: boolean;
  changeTabContent: (rel: string, content: string, ln: number, col: number) => void;
  onRequestEditorInsert: (rel: string, content: string) => void;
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
  setSelectedChatModel: (tag: string) => void;
  setBusyModelTag: (tag: string | null) => void;
  setPullProgress: (ev: OllamaPullProgressEvent | null) => void;
  setChatMessages: (fn: OllamaChatMessage[] | ((prev: OllamaChatMessage[]) => OllamaChatMessage[])) => void;
  setChatSending: (v: boolean) => void;
  setPluginInstallResult: (r: AntigravityPluginInstallResult) => void;
  setPluginStatus: (st: AntigravityPluginStatus) => void;
  setPluginTestResult: (r: AntigravityPluginTestResult) => void;
  setZedResult: (r: ZedWireResult) => void;
  streamingMsgIdRef: { current: string | null };
}

function buildContextPrompt(activeTab: OpenEditorTab | null, findings: Finding[]): string {
  const parts: string[] = [
    "You are SecPie Studio's local zero-egress coding and security assistant.",
    "Give concise, practical answers with fenced code blocks when suggesting edits.",
  ];
  if (activeTab) {
    const snippet = activeTab.content.slice(0, 4000);
    parts.push(`Active file (${activeTab.relPath}):\n\`\`\`${activeTab.language}\n${snippet}\n\`\`\``);
  }
  const topFindings = findings.slice(0, 5);
  if (topFindings.length > 0) {
    const lines = topFindings.map(
      (f) => `- [${f.severity}] ${f.rule_id} at ${f.file_path}:${f.line_start}: ${f.message}`,
    );
    parts.push(`Top findings:\n${lines.join("\n")}`);
  }
  return parts.join("\n\n");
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

function useOllamaDaemonActions(p: ActionParams) {
  const startOllama = useCallback(async () => {
    try {
      const st = await startOllamaDaemon(p.slots.baseUrl);
      p.setOllamaStatus(st);
      p.setAnnouncement(st.running ? "Ollama is running locally." : "Ollama daemon did not report ready.");
    } catch (err) {
      p.setGlobalError(`Failed starting Ollama: ${errMsg(err)}`);
    }
  }, [p]);

  const refreshOllamaStatus = useCallback(async () => {
    try {
      p.setOllamaStatus(await getOllamaStatus(p.slots.baseUrl));
    } catch (err) {
      p.setGlobalError(`Ollama status check failed: ${errMsg(err)}`);
    }
  }, [p]);

  const pullAndSelectModel = useCallback(async (tag: string) => {
    p.setBusyModelTag(tag);
    p.setPullProgress({ modelTag: tag, status: `Starting ${tag}...`, completedBytes: 0, totalBytes: 0, percent: 0, done: false });
    try {
      const res = await pullOllamaModel(p.slots.baseUrl, tag);
      const st = await getOllamaStatus(p.slots.baseUrl);
      p.setOllamaStatus(st);
      if (res.ok) { p.setSelectedChatModel(tag); p.setAnnouncement(`Installed and selected ${tag}`); }
    } catch (err) {
      p.setGlobalError(`Failed installing ${tag}: ${errMsg(err)}`);
    } finally {
      p.setBusyModelTag(null);
      p.setPullProgress(null);
    }
  }, [p]);

  return { startOllama, refreshOllamaStatus, pullAndSelectModel };
}

function useOllamaChatActions(p: ActionParams) {
  const daemon = useOllamaDaemonActions(p);
  const sendChatMessage = useCallback(async (prompt: string) => {
    const trimmed = prompt.trim();
    if (!trimmed || !p.selectedChatModel || p.chatSending) return;
    const userMsg: OllamaChatMessage = {
      id: `user-${Date.now()}`, role: "user", content: trimmed, createdAt: new Date().toISOString(),
    };
    const streamId = `asst-${Date.now()}`;
    p.streamingMsgIdRef.current = streamId;
    p.setChatMessages((prev) => [...prev, userMsg]);
    p.setChatSending(true);
    try {
      const history = [...p.chatMessages, userMsg].slice(-12).map((m) => ({ role: m.role, content: m.content }));
      const res = await ollamaChat({
        baseUrl: p.slots.baseUrl,
        model: p.selectedChatModel,
        messages: [{ role: "system", content: buildContextPrompt(p.activeTab, p.findings) }, ...history],
        numCtx: p.slots.numCtx,
        keepAlive: p.slots.swapPolicy === "sequentialSwap" ? "0" : undefined,
      });
      const finalMsg: OllamaChatMessage = {
        id: streamId, role: "assistant", content: res.content, model: res.model,
        createdAt: new Date().toISOString(), metrics: res.metrics,
      };
      p.setChatMessages((prev) =>
        prev.some((m) => m.id === streamId) ? prev.map((m) => (m.id === streamId ? finalMsg : m)) : [...prev, finalMsg],
      );
    } catch (err) {
      p.setGlobalError(`Local chat failed: ${errMsg(err)}`);
    } finally {
      p.streamingMsgIdRef.current = null;
      p.setChatSending(false);
    }
  }, [p]);

  const clearChat = useCallback(() => {
    p.streamingMsgIdRef.current = null;
    p.setChatMessages([]);
  }, [p]);

  const insertCodeIntoEditor = useCallback((code: string) => {
    if (!p.activeTab) { p.setAnnouncement("Open a file tab first to insert code."); return; }
    const sep = p.activeTab.content.endsWith("\n") || !p.activeTab.content ? "\n" : "\n\n";
    const nextContent = `${p.activeTab.content}${sep}${code.trimEnd()}\n`;
    p.changeTabContent(p.activeTab.relPath, nextContent, nextContent.split("\n").length, 1);
    p.onRequestEditorInsert(p.activeTab.relPath, nextContent);
    p.setAnnouncement(`Inserted snippet into ${p.activeTab.relPath}`);
  }, [p]);

  return { ...daemon, sendChatMessage, clearChat, insertCodeIntoEditor };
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

  return {
    openFolder,
    openDemoSample,
    saveOverlayConfig,
    launchStockZed,
    ...buildOverlayActions(p),
    ...useOllamaChatActions(p),
  };
}
