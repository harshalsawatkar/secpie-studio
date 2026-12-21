import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "preact/hooks";
import { loadLanguageExtension } from "../../lib/editor/languageLoader";
import { applyDiagnosticsToView, createSecPieLintExtensions, jumpToEditorLine } from "../../lib/editor/secpieLint";
import { secpieEditorTheme } from "../../lib/editor/secpieTheme";
import type { Finding, OpenEditorTab } from "../../lib/types";

export interface EditorJumpRequest {
  relPath: string;
  lineStart: number;
  seq: number;
}

interface CodeEditorPaneProps {
  activeTab: OpenEditorTab | null;
  openRelPaths: string[];
  findings: Finding[];
  jumpRequest: EditorJumpRequest | null;
  onChangeContent: (relPath: string, content: string, cursorLine: number, cursorCol: number) => void;
  onSaveFile: () => void;
  onOpenFolder: () => void;
  onOpenDemoSample: () => void;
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
        callbacksRef.current.onChangeContent(
          currentPath,
          update.state.doc.toString(),
          line.number,
          head - line.from + 1,
        );
      }),
    ],
  });
}

function WelcomeEditorCanvas({
  onOpenFolder,
  onOpenDemoSample,
}: {
  onOpenFolder: () => void;
  onOpenDemoSample: () => void;
}) {
  return (
    <div className="ide-editor-host">
      <div className="ide-welcome">
        <h1 className="heading-lg">SecPie Studio — Local Zero-Egress Code Editor</h1>
        <p className="muted text-sm">
          Open a project to edit and scan offline, or load the interactive security sample.
        </p>
        <div className="row" style={{ justifyContent: "center", gap: "10px" }}>
          <button type="button" className="btn btn-primary" onClick={onOpenFolder}>
            Open Folder (Ctrl+O)
          </button>
          <button type="button" className="btn btn-cyan" onClick={onOpenDemoSample}>
            Open Demo Security Sample
          </button>
        </div>
      </div>
    </div>
  );
}

export function CodeEditorPane(props: CodeEditorPaneProps) {
  const mountRef = useRef<HTMLDivElement>(null);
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
    if (!viewRef.current || !props.activeTab) return;
    const rel = props.activeTab.relPath;
    const fileFindings = props.findings.filter(
      (f) => f.file_path === rel || f.file_path.endsWith(`/${rel}`),
    );
    applyDiagnosticsToView(viewRef.current, fileFindings);
  }, [props.activeTab?.relPath, props.findings]);

  useEffect(() => {
    if (!viewRef.current || !props.activeTab || !props.jumpRequest) return;
    if (props.jumpRequest.relPath === props.activeTab.relPath) {
      jumpToEditorLine(viewRef.current, props.jumpRequest.lineStart);
    }
  }, [props.jumpRequest?.seq, props.activeTab?.relPath]);

  useEffect(() => () => { viewRef.current?.destroy(); viewRef.current = null; }, []);

  if (!props.activeTab) {
    return (
      <WelcomeEditorCanvas
        onOpenFolder={props.onOpenFolder}
        onOpenDemoSample={props.onOpenDemoSample}
      />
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
