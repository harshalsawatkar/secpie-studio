import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

const SECPIE_THEME = EditorView.theme(
  {
    "&": {
      color: "#ededf0",
      backgroundColor: "#1a1a1d",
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
      caretColor: "#ededf0",
      padding: "10px 0",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "#ededf0",
      borderLeftWidth: "2px",
    },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
      backgroundColor: "rgba(59, 130, 246, 0.24)",
    },
    ".cm-activeLine": {
      backgroundColor: "rgba(255, 255, 255, 0.035)",
    },
    ".cm-gutters": {
      backgroundColor: "#18181b",
      color: "#52525b",
      borderRight: "1px solid #2a2a30",
      userSelect: "none",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "rgba(255, 255, 255, 0.04)",
      color: "#ededf0",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      padding: "0 10px 0 8px",
      minWidth: "42px",
    },
    ".cm-lintRange-error": {
      backgroundImage: "none",
      textDecoration: "underline wavy #d9534f",
      textUnderlineOffset: "3px",
    },
    ".cm-lintRange-warning": {
      backgroundImage: "none",
      textDecoration: "underline wavy #d4943a",
      textUnderlineOffset: "3px",
    },
    ".cm-lintRange-info": {
      backgroundImage: "none",
      textDecoration: "underline wavy #3b82f6",
      textUnderlineOffset: "3px",
    },
    ".cm-tooltip": {
      border: "1px solid #2a2a30",
      backgroundColor: "#18181b",
      color: "#ededf0",
      borderRadius: "6px",
    },
    ".cm-tooltip-lint": {
      padding: "6px 10px",
      maxWidth: "460px",
    },
    ".cm-diagnostic-error": {
      borderLeft: "3px solid #d9534f",
      paddingLeft: "8px",
    },
    ".cm-diagnostic-warning": {
      borderLeft: "3px solid #d4943a",
      paddingLeft: "8px",
    },
    ".cm-diagnostic-info": {
      borderLeft: "3px solid #3b82f6",
      paddingLeft: "8px",
    },
    ".cm-panels": {
      backgroundColor: "#18181b",
      color: "#ededf0",
      borderTop: "1px solid #2a2a30",
    },
    ".cm-searchMatch": {
      backgroundColor: "rgba(59, 130, 246, 0.22)",
      outline: "1px solid rgba(59, 130, 246, 0.55)",
    },
    ".cm-searchMatch.cm-searchMatch-selected": {
      backgroundColor: "rgba(59, 130, 246, 0.36)",
    },
    ".cm-secpie-diag-gutter": {
      width: "16px",
      paddingLeft: "4px",
    },
  },
  { dark: true },
);

const SECPIE_HIGHLIGHT = HighlightStyle.define([
  { tag: [t.controlKeyword, t.operatorKeyword], color: "#c586c0" },
  { tag: [t.keyword], color: "#569cd6" },
  { tag: [t.string, t.special(t.string)], color: "#98c379" },
  { tag: [t.number, t.bool, t.null], color: "#d19a66" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "#6b7280", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "#61afef" },
  { tag: [t.typeName, t.className, t.namespace], color: "#e5c07b" },
  { tag: [t.propertyName, t.attributeName], color: "#9cdcfe" },
  { tag: [t.operator, t.punctuation], color: "#a1a1aa" },
  { tag: [t.tagName], color: "#569cd6" },
  { tag: [t.heading], color: "#61afef", fontWeight: "600" },
  { tag: [t.invalid], color: "#f2a2a0" },
]);

export const secpieEditorTheme: Extension = [
  SECPIE_THEME,
  syntaxHighlighting(SECPIE_HIGHLIGHT),
];
