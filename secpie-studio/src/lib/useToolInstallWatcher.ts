import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  checkToolInstallStatus,
  launchDownloadedInstaller,
  openToolDownload,
} from "./ipc";
import type { ToolInstallProbe } from "./toolsCatalog";

export interface UseToolInstallWatcherParams {
  onToolDetected: (toolName: string, probe: ToolInstallProbe) => void;
  onAnnounce: (msg: string) => void;
}

export function useToolInstallWatcher(params: UseToolInstallWatcherParams) {
  const [probes, setProbes] = useState<Record<string, ToolInstallProbe>>({});
  const [watchingTools, setWatchingTools] = useState<string[]>([]);
  const detectedRef = useRef(params.onToolDetected);
  const announceRef = useRef(params.onAnnounce);
  detectedRef.current = params.onToolDetected;
  announceRef.current = params.onAnnounce;

  const stopWatching = useCallback((toolName: string) => {
    setWatchingTools((prev) => (prev.includes(toolName) ? prev.filter((t) => t !== toolName) : prev));
  }, []);

  const checkToolNow = useCallback(async (toolName: string): Promise<ToolInstallProbe | null> => {
    try {
      const probe = await checkToolInstallStatus(toolName);
      setProbes((prev) => ({ ...prev, [toolName]: probe }));
      if (probe.installed) {
        setWatchingTools((prev) => (prev.includes(toolName) ? prev.filter((t) => t !== toolName) : prev));
        detectedRef.current(toolName, probe);
      }
      return probe;
    } catch (err) {
      announceRef.current(
        `Failed to check ${toolName}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }, []);

  const downloadTool = useCallback(async (toolName: string) => {
    try {
      const action = await openToolDownload(toolName);
      announceRef.current(action.message);
      setWatchingTools((prev) => (prev.includes(toolName) ? prev : [...prev, toolName]));
      await checkToolNow(toolName);
    } catch (err) {
      announceRef.current(
        `Download failed for ${toolName}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, [checkToolNow]);

  const runInstaller = useCallback(async (toolName: string) => {
    try {
      const msg = await launchDownloadedInstaller(toolName);
      announceRef.current(msg);
      setWatchingTools((prev) => (prev.includes(toolName) ? prev : [...prev, toolName]));
      await checkToolNow(toolName);
    } catch (err) {
      announceRef.current(
        `Failed to launch ${toolName} installer: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, [checkToolNow]);

  useEffect(() => {
    if (watchingTools.length === 0) return undefined;
    const timer = window.setInterval(() => {
      for (const tool of watchingTools) {
        void checkToolNow(tool);
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [watchingTools, checkToolNow]);

  return { probes, watchingTools, downloadTool, checkToolNow, runInstaller, stopWatching };
}
