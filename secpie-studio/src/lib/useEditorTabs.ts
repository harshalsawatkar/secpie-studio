import { useCallback, useRef, useState } from "preact/hooks";
import { readWorkspaceFile, scanSingleFile, writeWorkspaceFile } from "./ipc";
import type { Finding, OpenEditorTab, WorkbenchMode } from "./types";
import type { EditorJumpRequest } from "../components/ide/CodeEditorPane";

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface EditorTabParams {
  workspaceRoot: string;
  findings: Finding[];
  setFindings: (next: Finding[]) => void;
  setLastScanMs: (ms: number | null) => void;
  setWorkbenchMode: (mode: WorkbenchMode) => void;
  setGlobalError: (msg: string | null) => void;
  setAnnouncement: (msg: string) => void;
}

async function loadTabFromDisk(relPath: string, workspaceRoot: string): Promise<OpenEditorTab> {
  const file = await readWorkspaceFile(relPath, workspaceRoot || undefined);
  return {
    relPath: file.relPath,
    content: file.content,
    savedContent: file.content,
    sha256: file.sha256,
    language: file.language,
    dirty: false,
    cursorLine: 1,
    cursorCol: 1,
  };
}

async function persistAndScanTab(active: OpenEditorTab, params: EditorTabParams) {
  const res = await writeWorkspaceFile(
    active.relPath,
    active.content,
    params.workspaceRoot || undefined,
    active.sha256,
  );
  const single = await scanSingleFile(
    active.relPath,
    active.content,
    params.workspaceRoot || undefined,
  );
  const mergedOther = params.findings.filter((f) => f.file_path !== active.relPath);
  params.setFindings([...single.report.findings, ...mergedOther]);
  const ms = single.durationMs || res.scanDurationMs;
  params.setLastScanMs(ms);
  params.setAnnouncement(
    `Saved ${active.relPath} · ${single.report.findings.length} findings in ${ms} ms`,
  );
  return res.sha256;
}

export function useEditorTabs(params: EditorTabParams) {
  const [openTabs, setOpenTabs] = useState<OpenEditorTab[]>([]);
  const [activeRelPath, setActiveRelPath] = useState<string | null>(null);
  const [jumpRequest, setJumpRequest] = useState<EditorJumpRequest | null>(null);
  const jumpSeqRef = useRef(0);

  const triggerJump = useCallback((relPath: string, lineStart?: number) => {
    if (typeof lineStart !== "number") return;
    jumpSeqRef.current += 1;
    setJumpRequest({ relPath, lineStart, seq: jumpSeqRef.current });
  }, []);

  const openFileTab = useCallback(
    async (relPath: string, lineStart?: number) => {
      if (openTabs.some((t) => t.relPath === relPath)) {
        setActiveRelPath(relPath);
        params.setWorkbenchMode("code");
        triggerJump(relPath, lineStart);
        return;
      }
      try {
        const tab = await loadTabFromDisk(relPath, params.workspaceRoot);
        setOpenTabs((prev) => [...prev, tab]);
        setActiveRelPath(tab.relPath);
        params.setWorkbenchMode("code");
        triggerJump(tab.relPath, lineStart);
      } catch (err) {
        params.setGlobalError(`Failed opening ${relPath}: ${errMsg(err)}`);
      }
    },
    [openTabs, params, triggerJump],
  );

  const saveActiveFile = useCallback(async () => {
    const active = openTabs.find((t) => t.relPath === activeRelPath);
    if (!active) return;
    try {
      const nextSha = await persistAndScanTab(active, params);
      setOpenTabs((prev) =>
        prev.map((t) =>
          t.relPath === active.relPath
            ? { ...t, savedContent: t.content, sha256: nextSha, dirty: false }
            : t,
        ),
      );
    } catch (err) {
      params.setGlobalError(`Save failed for ${active.relPath}: ${errMsg(err)}`);
    }
  }, [activeRelPath, openTabs, params]);

  const closeTab = useCallback(
    (relPath: string) => {
      setOpenTabs((prev) => {
        const next = prev.filter((t) => t.relPath !== relPath);
        if (activeRelPath === relPath) {
          setActiveRelPath(next.length > 0 ? next[next.length - 1].relPath : null);
        }
        return next;
      });
    },
    [activeRelPath],
  );

  const changeTabContent = useCallback(
    (relPath: string, content: string, cursorLine: number, cursorCol: number) => {
      setOpenTabs((prev) =>
        prev.map((t) =>
          t.relPath === relPath
            ? { ...t, content, dirty: content !== t.savedContent, cursorLine, cursorCol }
            : t,
        ),
      );
    },
    [],
  );

  return { openTabs, activeRelPath, jumpRequest, openFileTab, saveActiveFile, closeTab, changeTabContent };
}
