/**
 * Global interactive button feedback:
 * - Cursor-tracking radial spotlight (--btn-x / --btn-y) on hover
 * - Pointer-origin click/tap ripple animation on press
 * Respects prefers-reduced-motion and cleans up DOM nodes automatically.
 */

let initialized = false;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function getInteractiveButton(target: EventTarget | null): HTMLButtonElement | null {
  if (!(target instanceof Element)) return null;
  const btn = target.closest('button');
  if (!(btn instanceof HTMLButtonElement)) return null;
  if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return null;
  if (btn.dataset.noRipple === 'true') return null;
  return btn;
}

function isSolidFilledButton(btn: HTMLButtonElement): boolean {
  const cls = btn.className;
  if (typeof cls !== 'string') return false;
  return (
    /\bbg-(teal|emerald|red|slate-900|slate-800|sky|amber|indigo)-\d{3}\b/.test(cls) &&
    !/\bbg-(teal|emerald|red|sky|amber)-(50|100)\b/.test(cls)
  );
}

export function initButtonInteractions(): void {
  if (initialized || typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  initialized = true;

  document.addEventListener(
    'pointermove',
    (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || prefersReducedMotion()) return;
      const btn = getInteractiveButton(event.target);
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      btn.style.setProperty('--btn-x', `${Math.round(event.clientX - rect.left)}px`);
      btn.style.setProperty('--btn-y', `${Math.round(event.clientY - rect.top)}px`);
    },
    { passive: true },
  );

  document.addEventListener(
    'pointerdown',
    (event: PointerEvent) => {
      if (event.button !== 0 || prefersReducedMotion()) return;
      const btn = getInteractiveButton(event.target);
      if (!btn) return;

      const rect = btn.getBoundingClientRect();
      if (rect.width < 12 || rect.height < 12) return;

      const size = Math.max(rect.width, rect.height) * 2.1;
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;

      // Remove stale ripples if user clicks rapidly
      const existing = btn.querySelectorAll('.btn-ripple');
      if (existing.length >= 2) {
        existing[0].remove();
      }

      const ripple = document.createElement('span');
      ripple.className = isSolidFilledButton(btn)
        ? 'btn-ripple btn-ripple-light'
        : 'btn-ripple btn-ripple-tinted';
      ripple.setAttribute('aria-hidden', 'true');
      ripple.style.width = `${size}px`;
      ripple.style.height = `${size}px`;
      ripple.style.left = `${x - size / 2}px`;
      ripple.style.top = `${y - size / 2}px`;

      btn.appendChild(ripple);

      const cleanup = () => {
        if (ripple.isConnected) ripple.remove();
      };
      ripple.addEventListener('animationend', cleanup, { once: true });
      window.setTimeout(cleanup, 600);
    },
    { passive: true },
  );
}
