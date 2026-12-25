import {
  handlePreviewMessage,
  setPreviewScenarioState,
  subscribePreview,
} from "./previewBridge";
import type {
  HostToWebviewMessage,
  PreviewScenario,
  WebviewToHostMessage,
} from "./types";

interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

let cachedApi: VsCodeApi | null = null;

function getVsCodeApi(): VsCodeApi | null {
  if (cachedApi) return cachedApi;
  if (typeof acquireVsCodeApi === "function") {
    cachedApi = acquireVsCodeApi();
    return cachedApi;
  }
  return null;
}

export function isBrowserPreview(): boolean {
  return getVsCodeApi() === null;
}

export function postToHost(msg: WebviewToHostMessage): void {
  const api = getVsCodeApi();
  if (api) {
    api.postMessage(msg);
    return;
  }
  handlePreviewMessage(msg);
}

export function subscribeHostMessages(
  cb: (msg: HostToWebviewMessage) => void,
): () => void {
  if (isBrowserPreview()) {
    return subscribePreview(cb);
  }
  const onMessage = (event: MessageEvent): void => {
    const data = event.data as HostToWebviewMessage | undefined;
    if (data && typeof data === "object" && "type" in data) {
      cb(data);
    }
  };
  window.addEventListener("message", onMessage);
  return () => {
    window.removeEventListener("message", onMessage);
  };
}

export function setPreviewScenario(preset: PreviewScenario): void {
  if (isBrowserPreview()) {
    setPreviewScenarioState(preset);
  }
}
