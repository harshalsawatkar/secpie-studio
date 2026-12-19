import type { ComponentChildren } from "preact";
import { useCallback, useRef } from "preact/hooks";

interface TiltCardProps {
  children: ComponentChildren;
  className?: string;
  accent?: "cyan" | "emerald";
  maxTiltDeg?: number;
  ariaLabel?: string;
}

export function TiltCard({
  children,
  className = "",
  accent = "cyan",
  maxTiltDeg = 6,
  ariaLabel,
}: TiltCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);

  const handlePointerMove = useCallback(
    (event: PointerEvent) => {
      const el = cardRef.current;
      if (!el || event.pointerType === "touch") {
        return;
      }
      if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }
      const px = (event.clientX - rect.left) / rect.width;
      const py = (event.clientY - rect.top) / rect.height;
      const ry = (px - 0.5) * 2 * maxTiltDeg;
      const rx = (0.5 - py) * 2 * maxTiltDeg;
      el.style.setProperty("--rx", `${rx.toFixed(2)}deg`);
      el.style.setProperty("--ry", `${ry.toFixed(2)}deg`);
      el.style.setProperty("--gx", `${(px * 100).toFixed(1)}%`);
      el.style.setProperty("--gy", `${(py * 100).toFixed(1)}%`);
    },
    [maxTiltDeg],
  );

  const handlePointerLeave = useCallback(() => {
    const el = cardRef.current;
    if (!el) {
      return;
    }
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
    el.style.setProperty("--gx", "50%");
    el.style.setProperty("--gy", "50%");
  }, []);

  const accentClass = accent === "emerald" ? "tilt-emerald" : "";
  const classes = `tilt-card ${accentClass} ${className}`.trim();

  return (
    <div
      ref={cardRef}
      className={classes}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      aria-label={ariaLabel}
    >
      {children}
    </div>
  );
}
