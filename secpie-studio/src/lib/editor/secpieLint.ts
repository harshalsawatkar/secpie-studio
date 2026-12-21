import { type Diagnostic, lintGutter, linter, setDiagnostics } from "@codemirror/lint";
import type { Extension, Text } from "@codemirror/state";
import { EditorSelection } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { Finding, Severity } from "../types";

function mapSeverity(severity: Severity): Diagnostic["severity"] {
  if (severity === "critical" || severity === "high") return "error";
  if (severity === "medium") return "warning";
  return "info";
}

function lineBounds(doc: Text, lineNumber: number): { from: number; to: number } {
  const clamped = Math.max(1, Math.min(doc.lines, lineNumber));
  const line = doc.line(clamped);
  const trimmedLen = line.text.trimStart().length;
  const leading = line.text.length - trimmedLen;
  const from = line.from + leading;
  const to = Math.max(from, line.to);
  return { from, to };
}

export function findingsToDiagnostics(doc: Text, findings: Finding[]): Diagnostic[] {
  return findings.map((finding) => {
    const { from, to } = lineBounds(doc, finding.line_start);
    const controls =
      finding.compliance_controls.length > 0
        ? ` [${finding.compliance_controls.join(", ")}]`
        : "";
    return {
      from,
      to,
      severity: mapSeverity(finding.severity),
      source: finding.rule_id,
      message: `[${finding.rule_id}] (${finding.severity.toUpperCase()}) ${finding.message}${controls}`,
    };
  });
}

const diagGutterTestIdPlugin = ViewPlugin.fromClass(
  class {
    constructor(view: EditorView) {
      this.syncAttr(view);
    }

    update(update: ViewUpdate) {
      if (update.geometryChanged || update.docChanged || update.transactions.length > 0) {
        this.syncAttr(update.view);
      }
    }

    private syncAttr(view: EditorView) {
      const gutter = view.dom.querySelector(".cm-gutter-lint");
      if (gutter && gutter.getAttribute("data-testid") !== "editor-diagnostic-gutter") {
        gutter.setAttribute("data-testid", "editor-diagnostic-gutter");
        gutter.setAttribute("aria-label", "SecPie diagnostic markers");
      }
    }
  },
);

export function createSecPieLintExtensions(): Extension {
  return [
    lintGutter(),
    linter(() => [], { delay: 600 }),
    diagGutterTestIdPlugin,
  ];
}

export function applyDiagnosticsToView(view: EditorView, findings: Finding[]): void {
  const diagnostics = findingsToDiagnostics(view.state.doc, findings);
  view.dispatch(setDiagnostics(view.state, diagnostics));
}

export function jumpToEditorLine(view: EditorView, lineStart: number): void {
  const clamped = Math.max(1, Math.min(view.state.doc.lines, lineStart));
  const line = view.state.doc.line(clamped);
  view.dispatch({
    selection: EditorSelection.cursor(line.from),
    effects: EditorView.scrollIntoView(line.from, { y: "center" }),
  });
  view.focus();
}
