export interface FocusScrollOptions {
  /** Extra visual breathing room below the sticky header (px). Defaults to 16. */
  extraPadding?: number;
  /** Optional explicit scroll offset overriding automatic sticky header measurement. */
  offsetPx?: number;
  /** Move keyboard focus to the element without triggering native jump scrolling. */
  moveFocus?: boolean;
  /** Maximum duration (ms) to keep correcting for post-render layout shifts. */
  settleTimeoutMs?: number;
  /** Callback fired once focus/scroll tracking finishes or is cancelled. */
  onDone?: () => void;
}

const DEFAULT_HEADER_OFFSET = 80;
const DRIFT_THRESHOLD_PX = 6;

const USER_SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
]);

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function getStickyHeaderOffset(extraPadding = 16): number {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return DEFAULT_HEADER_OFFSET;
  }
  const header = document.querySelector('header');
  if (!header) return DEFAULT_HEADER_OFFSET;
  const style = window.getComputedStyle(header);
  if (style.position !== 'sticky' && style.position !== 'fixed') {
    return extraPadding;
  }
  const rect = header.getBoundingClientRect();
  if (rect.height <= 0) return DEFAULT_HEADER_OFFSET;
  return Math.round(rect.bottom > 0 ? rect.bottom + extraPadding : rect.height + extraPadding);
}

export function computeElementScrollTop(el: HTMLElement, offsetPx: number): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return 0;
  }
  const rect = el.getBoundingClientRect();
  const rawTop = rect.top + window.scrollY - offsetPx;
  const scrollHeight = document.documentElement?.scrollHeight ?? 0;
  const innerHeight = window.innerHeight || 0;
  const maxScrollTop =
    scrollHeight > innerHeight && innerHeight > 0 ? scrollHeight - innerHeight : Infinity;
  return Math.max(0, Math.min(Math.round(rawTop), Math.round(maxScrollTop)));
}

function performScrollTo(targetTop: number, behavior: ScrollBehavior, fallbackEl: HTMLElement) {
  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    try {
      window.scrollTo({ top: targetTop, behavior });
      return;
    } catch {
      // Fall back to scrollIntoView for older/jsdom environments
    }
  }
  if (typeof fallbackEl.scrollIntoView === 'function') {
    fallbackEl.scrollIntoView({ behavior, block: 'start' });
  }
}

/**
 * Scrolls an element cleanly so its top sits just below the sticky header,
 * optionally moves keyboard focus without jumping, and re-aligns briefly if
 * post-render layout shifts (skeleton removal, fonts, images, banners) move it.
 * Cancels immediately if the user starts scrolling manually.
 */
export function focusAndScrollToElement(
  el: HTMLElement,
  options: FocusScrollOptions = {},
): () => void {
  const {
    extraPadding = 16,
    offsetPx,
    moveFocus = true,
    settleTimeoutMs = 950,
    onDone,
  } = options;

  let active = true;
  let rafIds: number[] = [];
  let timers: number[] = [];
  let resizeObserver: ResizeObserver | null = null;
  let lastTargetTop: number | null = null;

  const reduced = prefersReducedMotion();

  const cleanup = () => {
    if (!active) return;
    active = false;
    for (const id of rafIds) {
      cancelAnimationFrame(id);
    }
    rafIds = [];
    for (const id of timers) {
      window.clearTimeout(id);
    }
    timers = [];
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    window.removeEventListener('wheel', handleUserCancel);
    window.removeEventListener('touchstart', handleUserCancel);
    window.removeEventListener('pointerdown', handleUserCancel);
    window.removeEventListener('keydown', handleKeyCancel);
    onDone?.();
  };

  const handleUserCancel = () => {
    cleanup();
  };

  const handleKeyCancel = (e: KeyboardEvent) => {
    if (USER_SCROLL_KEYS.has(e.key)) {
      cleanup();
    }
  };

  const alignToElement = (
    behavior: ScrollBehavior,
    options?: { force?: boolean; onlyIfTargetMoved?: boolean },
  ) => {
    if (!active || !el.isConnected) {
      cleanup();
      return;
    }
    const force = options?.force ?? false;
    const onlyIfTargetMoved = options?.onlyIfTargetMoved ?? false;
    const offset = offsetPx ?? getStickyHeaderOffset(extraPadding);
    const targetTop = computeElementScrollTop(el, offset);
    const currentY = typeof window !== 'undefined' ? window.scrollY : 0;

    if (onlyIfTargetMoved && lastTargetTop !== null && Math.abs(targetTop - lastTargetTop) <= DRIFT_THRESHOLD_PX) {
      return;
    }

    lastTargetTop = targetTop;
    if (force || Math.abs(currentY - targetTop) > DRIFT_THRESHOLD_PX) {
      performScrollTo(targetTop, behavior, el);
    }
  };

  window.addEventListener('wheel', handleUserCancel, { passive: true });
  window.addEventListener('touchstart', handleUserCancel, { passive: true });
  window.addEventListener('pointerdown', handleUserCancel, { passive: true });
  window.addEventListener('keydown', handleKeyCancel, { passive: true });

  // Wait two frames so layout reflects newly mounted scene & removed pending skeleton
  const firstRaf = requestAnimationFrame(() => {
    if (!active) return;
    const secondRaf = requestAnimationFrame(() => {
      if (!active) return;
      alignToElement(reduced ? 'auto' : 'smooth', { force: true });
      if (moveFocus && typeof el.focus === 'function') {
        try {
          el.focus({ preventScroll: true });
        } catch {
          // Ignore focus errors in environments that don't support preventScroll
        }
      }
    });
    rafIds.push(secondRaf);
  });
  rafIds.push(firstRaf);

  // Re-check after layout settles; intermediate checks only fire if layout shifted,
  // final check corrects any remaining drift from smooth scroll clamping or reflow.
  const settleDelays = reduced ? [80, 220] : [280, 620, 920];
  for (let i = 0; i < settleDelays.length; i += 1) {
    const delay = settleDelays[i];
    if (delay > settleTimeoutMs) continue;
    const isFinalCheck = i === settleDelays.length - 1;
    const timer = window.setTimeout(() => {
      if (!active) return;
      alignToElement('auto', { onlyIfTargetMoved: !isFinalCheck });
      if (isFinalCheck) {
        cleanup();
      }
    }, delay);
    timers.push(timer);
  }

  // Watch the document container for dynamic height changes (e.g., images loading above)
  if (typeof ResizeObserver !== 'undefined' && el.parentElement) {
    resizeObserver = new ResizeObserver(() => {
      if (!active) return;
      alignToElement('auto', { onlyIfTargetMoved: true });
    });
    resizeObserver.observe(el.parentElement);
  }

  // Hard cap cleanup timer
  timers.push(
    window.setTimeout(() => {
      cleanup();
    }, settleTimeoutMs + 50),
  );

  return cleanup;
}
