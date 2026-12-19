export interface CleanBannerProps {
  heading: string;
  description: string;
  actionLabel: string;
  onAction: () => void;
}

export function CleanBanner({
  heading,
  description,
  actionLabel,
  onAction,
}: CleanBannerProps) {
  return (
    <section aria-label={heading}>
      <h2>{heading}</h2>
      <p>{description}</p>
      <button type="button" onClick={onAction}>
        {actionLabel}
      </button>
    </section>
  );
}
