'use client';
import { useEffect, useRef } from 'react';

/**
 * Keyboard support for side panels (COffcanvas): when `open` turns true, focus moves to the returned close button,
 * Escape closes the panel, and focus goes back to whatever opened it. CoreUI's own Escape handling only fires when
 * focus is already inside the panel, which it isn't after a click on the page.
 */
export function usePanelKeyboard(open: boolean, onClose: () => void) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const raf = requestAnimationFrame(() => closeRef.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, [open]);
  return closeRef;
}
