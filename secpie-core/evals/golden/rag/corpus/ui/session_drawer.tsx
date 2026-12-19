export interface SessionDrawerProps {
  isOpen: boolean;
  title: string;
  onClose: () => void;
}

export function SessionDrawer({ isOpen, title, onClose }: SessionDrawerProps) {
  if (!isOpen) {
    return null;
  }

  const handleKeyDown = (event: { key: string }) => {
    if (event.key === "Escape") {
      onClose();
    }
  };

  return (
    <aside role="dialog" aria-modal="true" aria-label={title} onKeyDown={handleKeyDown}>
      <h2>{title}</h2>
      <p>Keyboard escape closes the focus trap drawer without mutating stored state.</p>
      <button type="button" onClick={onClose}>
        Close
      </button>
    </aside>
  );
}
