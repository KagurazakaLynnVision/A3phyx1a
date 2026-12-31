export const MODAL_FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(', ');

function isHiddenByClosedDetails(el: HTMLElement): boolean {
  if (typeof el.closest !== 'function') return false;
  const closedDetails = el.closest('details:not([open])');
  if (!closedDetails) return false;
  return !(el.tagName?.toUpperCase() === 'SUMMARY' && el.parentElement === closedDetails);
}

export function isModalElementFocusable(el: unknown): el is HTMLElement {
  if (!el || typeof el !== 'object') return false;
  const node = el as HTMLElement & { disabled?: boolean };
  if (typeof node.focus !== 'function') return false;
  if (node.disabled === true || node.hasAttribute?.('disabled')) return false;
  if (typeof node.tabIndex === 'number' && node.tabIndex < 0) return false;
  if (typeof node.closest === 'function' && node.closest('[hidden], [inert]')) return false;
  if (isHiddenByClosedDetails(node)) return false;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    try {
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    } catch {
      // Ignore synthetic elements outside a real browser DOM.
    }
  }
  return true;
}

export function restorePaletteFocus(trigger: HTMLElement | null, main: HTMLElement | null) {
  if (document.activeElement !== document.body) return;
  if (document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) return;

  if (trigger?.isConnected && isModalElementFocusable(trigger) &&
      !trigger.closest('[aria-hidden="true"]') && trigger.getClientRects().length &&
      trigger.checkVisibility?.({ opacityProperty: true }) !== false) {
    trigger.focus({ preventScroll: true });
  }
  if (document.activeElement === document.body && main?.isConnected) {
    main.focus({ preventScroll: true });
  }
}

export function getModalFocusableElements(dialogEl: HTMLElement | null): HTMLElement[] {
  if (!dialogEl || typeof dialogEl.querySelectorAll !== 'function') return [];
  return Array.from(dialogEl.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE_SELECTOR)).filter(
    isModalElementFocusable,
  );
}

export function focusInitialModalTarget(
  dialogEl: HTMLElement | null,
  preferredTarget?: HTMLElement | null,
  activeElement: Element | null = typeof document !== 'undefined' ? document.activeElement : null,
): HTMLElement | null {
  if (!dialogEl) return null;
  if (
    activeElement &&
    activeElement !== dialogEl &&
    typeof dialogEl.contains === 'function' &&
    dialogEl.contains(activeElement)
  ) {
    return activeElement as HTMLElement;
  }
  const focusables = getModalFocusableElements(dialogEl);
  const target =
    preferredTarget &&
    typeof dialogEl.contains === 'function' &&
    dialogEl.contains(preferredTarget) &&
    focusables.includes(preferredTarget)
      ? preferredTarget
      : (focusables[0] ?? dialogEl);
  target.focus({ preventScroll: true });
  return target;
}

export interface TabKeyEventLike {
  key: string;
  shiftKey: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  defaultPrevented?: boolean;
  isComposing?: boolean;
  preventDefault: () => void;
}

export function trapModalTabKey(
  event: TabKeyEventLike,
  dialogEl: HTMLElement | null,
  isTopModal: boolean,
  activeElement: Element | null = typeof document !== 'undefined' ? document.activeElement : null,
): HTMLElement | null {
  if (
    !dialogEl ||
    !isTopModal ||
    event.defaultPrevented ||
    event.isComposing ||
    event.key !== 'Tab' ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  ) {
    return null;
  }

  const focusables = getModalFocusableElements(dialogEl);
  if (focusables.length === 0) {
    event.preventDefault();
    dialogEl.focus({ preventScroll: true });
    return dialogEl;
  }

  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const currentIndex = activeElement ? focusables.indexOf(activeElement as HTMLElement) : -1;

  if (currentIndex === -1) {
    event.preventDefault();
    const target = event.shiftKey ? last : first;
    target.focus({ preventScroll: true });
    return target;
  }

  if (event.shiftKey && currentIndex === 0) {
    event.preventDefault();
    last.focus({ preventScroll: true });
    return last;
  }

  if (!event.shiftKey && currentIndex === focusables.length - 1) {
    event.preventDefault();
    first.focus({ preventScroll: true });
    return first;
  }

  return null;
}
