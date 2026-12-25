import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "preact/hooks";
import { loadLanguageExtension } from "../../lib/editor/languageLoader";
import { applyDiagnosticsToView, createSecPieLintExtensions, jumpToEditorLine } from "../../lib/editor/secpieLint";
import { secpieEditorTheme } from "../../lib/editor/secpieTheme";
import type { ToolInstallProbe } from "../../lib/toolsCatalog";
import type { Finding, HardwareReport, OllamaPullProgressEvent, OllamaStatus, OpenEditorTab } from "../../lib/types";
import { StartReadinessCanvas } from "./StartReadinessCanvas";

export interface EditorJumpRequest {
  relPath: string;
  lineStart: number;
  seq: number;
}

export interface EditorInsertRequest {
  relPath: string;
  content: string;
  seq: number;
}

interface CodeEditorPaneProps {
  activeTab: OpenEditorTab | null;
  openRelPaths: string[];
  findings: Finding[];
  jumpRequest: EditorJumpRequest | null;
  insertRequest: EditorInsertRequest | null;
  hardware: HardwareReport | null;
  ollamaStatus: OllamaStatus | null;
  workspaceRoot: string;
  selectedModel: string;
  pullProgress: OllamaPullProgressEvent | null;
  busyModelTag: string | null;
  ollamaProbe?: ToolInstallProbe;
  watchingOllama?: boolean;
  onChangeContent: (relPath: string, content: string, cursorLine: number, cursorCol: number) => void;
  onSaveFile: () => void;
  onOpenFolder: () => void;
  onOpenNewWindow: () => void;
  onOpenDemoSample: () => void;
  onStartOllama: () => void;
  onDownloadOllama?: () => void;
  onCheckOllamaInstall?: () => void;
  onRunOllamaInstaller?: () => void;
  onRefreshOllama: () => void;
  onPullModel: (tag: string) => void;
  onSelectModel: (tag: string) => void;
  onAnnounce: (msg: string) => void;
}

function createEditorState(
  docText: string,
  langComp: Compartment,
  activeRelRef: { current: string | null },
  callbacksRef: {
    current: {
      onChangeContent: (relPath: string, content: string, cursorLine: number, cursorCol: number) => void;
      onSaveFile: () => void;
    };
  },
): EditorState {
  return EditorState.create({
    doc: docText,
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      history(),
      keymap.of([
        { key: "Mod-s", run: () => { callbacksRef.current.onSaveFile(); return true; } },
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
      ]),
      secpieEditorTheme,
      createSecPieLintExtensions(),
      langComp.of([]),
      EditorView.updateListener.of((update) => {
        const currentPath = activeRelRef.current;
        if (!currentPath || (!update.docChanged && !update.selectionSet)) return;
        const head = update.state.selection.main.head;
        const line = update.state.doc.lineAt(head);
        callbacksRef.current.onChangeContent(currentPath, update.state.doc.toString(), line.number, head - line.from + 1);
      }),
    ],
  });
}

function useCodeMirrorSync(
  props: CodeEditorPaneProps,
  mountRef: { current: HTMLDivElement | null },
) {
  const viewRef = useRef<EditorView | null>(null);
  const stateMapRef = useRef<Map<string, EditorState>>(new Map());
  const langCompRef = useRef<Compartment>(new Compartment());
  const activeRelRef = useRef<string | null>(null);
  const callbacksRef = useRef({ onChangeContent: props.onChangeContent, onSaveFile: props.onSaveFile });
  callbacksRef.current = { onChangeContent: props.onChangeContent, onSaveFile: props.onSaveFile };

  useEffect(() => {
    const openSet = new Set(props.openRelPaths);
    for (const cachedKey of Array.from(stateMapRef.current.keys())) {
      if (!openSet.has(cachedKey)) stateMapRef.current.delete(cachedKey);
    }
  }, [props.openRelPaths]);

  useEffect(() => {
    if (!props.activeTab || !mountRef.current) {
      if (viewRef.current) { viewRef.current.destroy(); viewRef.current = null; }
      activeRelRef.current = null;
      return;
    }
    const relPath = props.activeTab.relPath;
    if (viewRef.current && activeRelRef.current && activeRelRef.current !== relPath) {
      stateMapRef.current.set(activeRelRef.current, viewRef.current.state);
    }
    const nextState =
      stateMapRef.current.get(relPath) ??
      createEditorState(props.activeTab.content, langCompRef.current, activeRelRef, callbacksRef);
    activeRelRef.current = relPath;
    if (!viewRef.current) viewRef.current = new EditorView({ state: nextState, parent: mountRef.current });
    else if (viewRef.current.state !== nextState) viewRef.current.setState(nextState);
    let cancelled = false;
    void loadLanguageExtension(relPath).then((ext) => {
      if (!cancelled && viewRef.current && activeRelRef.current === relPath) {
        viewRef.current.dispatch({ effects: langCompRef.current.reconfigure(ext) });
      }
    });
    return () => { cancelled = true; };
  }, [props.activeTab?.relPath]);

  useEffect(() => {
    const view = viewRef.current;
    const req = props.insertRequest;
    if (!view || !props.activeTab || !req || req.relPath !== props.activeTab.relPath) return;
    const currentLen = view.state.doc.length;
    view.dispatch({ changes: { from: 0, to: currentLen, insert: req.content } });
  }, [props.insertRequest?.seq, props.activeTab?.relPath]);

  useEffect(() => {
    if (!viewRef.current || !props.activeTab) return;
    const rel = props.activeTab.relPath;
    const fileFindings = props.findings.filter((f) => f.file_path === rel || f.file_path.endsWith(`/${rel}`));
    applyDiagnosticsToView(viewRef.current, fileFindings);
  }, [props.activeTab?.relPath, props.findings]);

  useEffect(() => {
    if (!viewRef.current || !props.activeTab || !props.jumpRequest) return;
    if (props.jumpRequest.relPath === props.activeTab.relPath) jumpToEditorLine(viewRef.current, props.jumpRequest.lineStart);
  }, [props.jumpRequest?.seq, props.activeTab?.relPath]);

  useEffect(() => () => { viewRef.current?.destroy(); viewRef.current = null; }, []);
}

export function CodeEditorPane(props: CodeEditorPaneProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  useCodeMirrorSync(props, mountRef);

  if (!props.activeTab) {
    return (
      <div className="ide-editor-host">
        <StartReadinessCanvas
          hardware={props.hardware}
          ollamaStatus={props.ollamaStatus}
          workspaceRoot={props.workspaceRoot}
          selectedModel={props.selectedModel}
          pullProgress={props.pullProgress}
          busyModelTag={props.busyModelTag}
          ollamaProbe={props.ollamaProbe}
          watchingOllama={props.watchingOllama}
          onOpenFolder={props.onOpenFolder}
          onOpenNewWindow={props.onOpenNewWindow}
          onOpenDemo={props.onOpenDemoSample}
          onStartOllama={props.onStartOllama}
          onDownloadOllama={props.onDownloadOllama}
          onCheckOllamaInstall={props.onCheckOllamaInstall}
          onRunOllamaInstaller={props.onRunOllamaInstaller}
          onRefreshOllama={props.onRefreshOllama}
          onPullModel={props.onPullModel}
          onSelectModel={props.onSelectModel}
          onAnnounce={props.onAnnounce}
        />
      </div>
    );
  }
  return (
    <div className="ide-editor-host">
      <div
        ref={mountRef}
        className="ide-cm-mount"
        data-testid="codemirror-surface"
        aria-label={`Code editor for ${props.activeTab.relPath}`}
      />
    </div>
  );
}
