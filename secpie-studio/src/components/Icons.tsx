import type { ComponentChildren } from "preact";

interface IconProps {
  size?: number;
  className?: string;
}

function SvgBase({ size = 16, className, children }: IconProps & { children: ComponentChildren }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function ShieldIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </SvgBase>
  );
}

export function CpuIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
    </SvgBase>
  );
}

export function LockIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </SvgBase>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="m5 12 5 5L20 7" />
    </SvgBase>
  );
}

export function AlertIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M12 9v4M12 17h.01" />
      <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
    </SvgBase>
  );
}

export function LaunchIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M14 4h6v6M20 4l-9 9" />
      <path d="M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5" />
    </SvgBase>
  );
}

export function LayersIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="m12 2 9 5-9 5-9-5 9-5z" />
      <path d="m3 12 9 5 9-5M3 17l9 5 9-5" />
    </SvgBase>
  );
}

export function PauseIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <rect x="6" y="4" width="4" height="16" rx="1" />
      <rect x="14" y="4" width="4" height="16" rx="1" />
    </SvgBase>
  );
}

export function PlayIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="m6 4 14 8-14 8V4z" />
    </SvgBase>
  );
}

export function DatabaseIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <ellipse cx="12" cy="5" rx="8" ry="3" />
      <path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5" />
      <path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
    </SvgBase>
  );
}

export function ActivityIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
    </SvgBase>
  );
}

export function FileCheckIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M9 15l2 2 4-4" />
    </SvgBase>
  );
}
