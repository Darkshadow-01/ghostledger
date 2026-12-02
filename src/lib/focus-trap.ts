/**
 * Phase 4 — shared modal focus trap.
 *
 * A dialog that lets Tab escape into the page behind it is a keyboard trap in
 * reverse: focus disappears and the person cannot reach the dialog controls.
 * This action keeps Tab/Shift+Tab inside the dialog and restores focus on close.
 */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Pure index step with wrap-around; -1 means "nothing focused yet". */
export function nextFocusIndex(current: number, count: number, shift: boolean): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return shift ? count - 1 : 0;
  return shift ? (current - 1 + count) % count : (current + 1) % count;
}

export function focusTrap(
  node: HTMLElement,
  options: { onEscape?: () => void } = {}
): { destroy: () => void } {
  const previouslyFocused = document.activeElement as HTMLElement | null;
  const focusables = (): HTMLElement[] =>
    Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => el.getClientRects().length > 0
    );

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      options.onEscape?.();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusables();
    if (items.length === 0) {
      event.preventDefault();
      node.focus();
      return;
    }
    const next = nextFocusIndex(
      items.indexOf(document.activeElement as HTMLElement),
      items.length,
      event.shiftKey
    );
    event.preventDefault();
    items[next]?.focus();
  };

  node.addEventListener('keydown', onKeyDown);
  (focusables()[0] ?? node).focus();

  return {
    destroy() {
      node.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus?.();
    },
  };
}
