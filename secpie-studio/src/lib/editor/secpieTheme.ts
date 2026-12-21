import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

const SECPIE_THEME = EditorView.theme(
  {
    "&": {
      color: "#e6edf7",
      backgroundColor: "#080c14",
      height: "100%",
      fontSize: "13px",
      fontFamily: "var(--font-mono)",
    },
    ".cm-scroller": {
      overflow: "auto",
      fontFamily: "var(--font-mono)",
      lineHeight: "1.6",
    },
    ".cm-content": {
      caretColor: "#22d3ee",
      padding: "12px 0",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "#22d3ee",
      borderLeftWidth: "2px",
    },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
      backgroundColor: "rgba(34, 211, 238, 0.2)",
    },
    ".cm-activeLine": {
      backgroundColor: "rgba(18, 26, 43, 0.68)",
    },
    ".cm-gutters": {
      backgroundColor: "#0a101b",
      color: "#64748b",
      borderRight: "1px solid #24324d",
      userSelect: "none",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "rgba(34, 211, 238, 0.08)",
      color: "#22d3ee",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      padding: "0 10px 0 8px",
      minWidth: "42px",
    },
    ".cm-lintRange-error": {
      backgroundImage: "none",
      textDecoration: "underline wavy #ef4444",
      textUnderlineOffset: "3px",
    },
    ".cm-lintRange-warning": {
      backgroundImage: "none",
      textDecoration: "underline wavy #f59e0b",
      textUnderlineOffset: "3px",
    },
    ".cm-lintRange-info": {
      backgroundImage: "none",
      textDecoration: "underline wavy #22d3ee",
      textUnderlineOffset: "3px",
    },
    ".cm-tooltip": {
      border: "1px solid #24324d",
      backgroundColor: "#0d1320",
      color: "#e6edf7",
      borderRadius: "8px",
      boxShadow: "0 12px 28px rgba(0, 0, 0, 0.48)",
    },
    ".cm-tooltip-lint": {
      padding: "6px 10px",
      maxWidth: "460px",
    },
    ".cm-diagnostic-error": {
      borderLeft: "3px solid #ef4444",
      paddingLeft: "8px",
    },
    ".cm-diagnostic-warning": {
      borderLeft: "3px solid #f59e0b",
      paddingLeft: "8px",
    },
    ".cm-diagnostic-info": {
      borderLeft: "3px solid #22d3ee",
      paddingLeft: "8px",
    },
    ".cm-panels": {
      backgroundColor: "#0d1320",
      color: "#e6edf7",
      borderTop: "1px solid #24324d",
    },
    ".cm-searchMatch": {
      backgroundColor: "rgba(16, 185, 129, 0.25)",
      outline: "1px solid rgba(16, 185, 129, 0.6)",
    },
    ".cm-searchMatch.cm-searchMatch-selected": {
      backgroundColor: "rgba(34, 211, 238, 0.3)",
    },
    ".cm-secpie-diag-gutter": {
      width: "16px",
      paddingLeft: "4px",
    },
  },
  { dark: true },
);

const SECPIE_HIGHLIGHT = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword], color: "#22d3ee", fontWeight: "600" },
  { tag: [t.string, t.special(t.string)], color: "#34d399" },
  { tag: [t.number, t.bool, t.null], color: "#f59e0b" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "#64748b", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "#60a5fa" },
  { tag: [t.typeName, t.className, t.namespace], color: "#a78bfa" },
  { tag: [t.propertyName, t.attributeName], color: "#93c5fd" },
  { tag: [t.operator, t.punctuation], color: "#93a4bf" },
  { tag: [t.tagName], color: "#10b981" },
  { tag: [t.heading], color: "#22d3ee", fontWeight: "700" },
  { tag: [t.invalid], color: "#fca5a5" },
]);

export const secpieEditorTheme: Extension = [
  SECPIE_THEME,
  syntaxHighlighting(SECPIE_HIGHLIGHT),
];
