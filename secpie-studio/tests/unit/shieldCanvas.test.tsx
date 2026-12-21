import { render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShieldCanvas } from "../../src/components/ShieldCanvas";

interface MinimalWebGl2Stub {
  VERTEX_SHADER: number;
  FRAGMENT_SHADER: number;
  COMPILE_STATUS: number;
  LINK_STATUS: number;
  ARRAY_BUFFER: number;
  STATIC_DRAW: number;
  FLOAT: number;
  COLOR_BUFFER_BIT: number;
  TRIANGLES: number;
  createShader: () => object;
  shaderSource: () => void;
  compileShader: () => void;
  getShaderParameter: () => boolean;
  deleteShader: () => void;
  createProgram: () => object;
  attachShader: () => void;
  linkProgram: () => void;
  getProgramParameter: () => boolean;
  deleteProgram: () => void;
  createBuffer: () => object;
  deleteBuffer: () => void;
  createVertexArray: () => object;
  deleteVertexArray: () => void;
  bindVertexArray: () => void;
  bindBuffer: () => void;
  bufferData: () => void;
  getAttribLocation: () => number;
  enableVertexAttribArray: () => void;
  vertexAttribPointer: () => void;
  getUniformLocation: () => object;
  viewport: () => void;
  clearColor: () => void;
  clear: () => void;
  useProgram: () => void;
  uniform2f: () => void;
  uniform1f: () => void;
  drawArrays: () => void;
}

function createWebGl2Stub(): MinimalWebGl2Stub {
  return {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    COLOR_BUFFER_BIT: 0x4000,
    TRIANGLES: 0x0004,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    deleteShader: () => {},
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    deleteProgram: () => {},
    createBuffer: () => ({}),
    deleteBuffer: () => {},
    createVertexArray: () => ({}),
    deleteVertexArray: () => {},
    bindVertexArray: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    getAttribLocation: () => 0,
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    getUniformLocation: () => ({}),
    viewport: () => {},
    clearColor: () => {},
    clear: () => {},
    useProgram: () => {},
    uniform2f: () => {},
    uniform1f: () => {},
    drawArrays: () => {},
  };
}

describe("ShieldCanvas Auto-Pause & Cleanup (TC-11)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("TC-11a: pauses rAF loop when paused=true (laptop-cpu mode)", () => {
    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 42);
    const glStub = createWebGl2Stub();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => glStub as unknown as RenderingContext,
    );

    const { unmount } = render(<ShieldCanvas paused={true} />);
    expect(screen.getByTestId("shield-canvas")).toHaveTextContent("Shader Paused");
    expect(rafSpy).not.toHaveBeenCalled();

    unmount();
  });

  it("TC-11b: pauses on prefers-reduced-motion and cleans up rAF on unmount", () => {
    const originalMatchMedia = window.matchMedia;
    vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true,
    }));

    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 77);
    const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const glStub = createWebGl2Stub();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => glStub as unknown as RenderingContext,
    );

    const { unmount } = render(<ShieldCanvas paused={false} />);
    expect(screen.getByTestId("shield-canvas")).toHaveTextContent("Reduced Motion");
    expect(cancelSpy).toHaveBeenCalledWith(77);
    rafSpy.mockClear();
    expect(rafSpy).not.toHaveBeenCalled();
    unmount();

    window.matchMedia = originalMatchMedia;
    const activeRafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 99);
    const activeView = render(<ShieldCanvas paused={false} />);
    expect(activeRafSpy).toHaveBeenCalled();
    activeView.rerender(<ShieldCanvas paused={true} />);
    expect(cancelSpy).toHaveBeenCalledWith(99);
    activeView.unmount();
  });
});
