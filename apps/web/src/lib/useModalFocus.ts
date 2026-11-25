'use client';

import { useEffect, useRef } from 'react';

/**
 * Focus trap + Escape dispatch + focus restore for in-app modals.
 * - Tab/Shift+Tab cycle inside the container; focus is pulled into the
 *   container if it lands outside (e.g. on the body).
 * - Escape calls `onEscape` when provided; omitting it means Escape is
 *   ignored (destructive modals must never close on Escape).
 * - `initialFocus` is a selector focused on open, captured AFTER the restore
 *   target so the trigger element stays the restore target.
 * - On unmount, focus returns to the element focused at open time — unless it
 *   was the body (the caller's own autoFocus then owns focus) or it detached.
 * Initial focus defaults to the container (tabIndex={-1}).
 */
export function useModalFocus(
  onEscape?: () => void,
  initialFocus?: string,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    restoreRef.current = document.activeElement as HTMLElement | null;
    const container = containerRef.current;
    if (!container) return;

    if (!container.contains(document.activeElement)) {
      const target = initialFocus ? container.querySelector<HTMLElement>(initialFocus) : null;
      (target ?? container).focus();
    }

    const focusables = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (escapeRef.current) {
          e.preventDefault();
          escapeRef.current();
        }
        return;
      }
      if (e.key !== 'Tab') return;
      const els = focusables();
      if (els.length === 0) return;
      const first = els[0]!;
      const last = els[els.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !container.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !container.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      const restore = restoreRef.current;
      if (restore && restore !== document.body && restore.isConnected) {
        restore.focus();
      }
    };
  }, []);

  return containerRef;
}
