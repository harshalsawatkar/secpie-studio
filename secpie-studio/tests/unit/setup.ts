import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/preact";
import { afterEach, vi } from "vitest";

interface MediaQueryListener {
  (event: MediaQueryListEvent): void;
}

if (typeof window !== "undefined") {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn((query: string): MediaQueryList => {
      const listeners = new Set<MediaQueryListener>();
      return {
        matches: false,
        media: query,
        onchange: null,
        addListener: (cb: MediaQueryListener) => {
          listeners.add(cb);
        },
        removeListener: (cb: MediaQueryListener) => {
          listeners.delete(cb);
        },
        addEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
          if (typeof cb === "function") {
            listeners.add(cb as MediaQueryListener);
          }
        },
        removeEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
          if (typeof cb === "function") {
            listeners.delete(cb as MediaQueryListener);
          }
        },
        dispatchEvent: () => true,
      };
    }),
  });
}

class MockResizeObserver implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = MockResizeObserver;
}

if (typeof HTMLCanvasElement !== "undefined") {
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    writable: true,
    configurable: true,
    value: vi.fn(() => null),
  });
}

if (typeof navigator !== "undefined" && !navigator.clipboard) {
  Object.defineProperty(navigator, "clipboard", {
    writable: true,
    configurable: true,
    value: {
      writeText: vi.fn(async () => undefined),
      readText: vi.fn(async () => ""),
    },
  });
}

afterEach(() => {
  cleanup();
});
