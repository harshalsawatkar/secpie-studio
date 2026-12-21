import { useEffect } from "preact/hooks";

interface GlobalShortcutHandlers {
  onOpenFolder: () => void;
  onSaveActiveFile: () => void;
  onQuickOpen: () => void;
  onToggleSetup: () => void;
  onToggleSidebar: () => void;
  onToggleBottomDrawer: () => void;
  onCloseActiveTab: () => void;
  onOpenWorkspaceSwitcher: () => void;
}

export function useGlobalShortcuts(handlers: GlobalShortcutHandlers): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      if (!mod) return;
      const key = event.key.toLowerCase();

      if (key === "o") {
        event.preventDefault();
        handlers.onOpenFolder();
      } else if (key === "s") {
        event.preventDefault();
        handlers.onSaveActiveFile();
      } else if (key === "p") {
        event.preventDefault();
        handlers.onQuickOpen();
      } else if (key === ",") {
        event.preventDefault();
        handlers.onToggleSetup();
      } else if (key === "b") {
        event.preventDefault();
        handlers.onToggleSidebar();
      } else if (key === "j") {
        event.preventDefault();
        handlers.onToggleBottomDrawer();
      } else if (key === "w") {
        event.preventDefault();
        handlers.onCloseActiveTab();
      } else if (event.shiftKey && key === "n") {
        event.preventDefault();
        handlers.onOpenWorkspaceSwitcher();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handlers]);
}
