import { useCallback, useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();

/** What lies over the page, kept in the browser's history entry. */
interface Overlay {
  overlay: string;
  value: string;
}

const shown = () => window.history.state as Overlay | null;
/** The entry the browser is already leaving: it goes back a moment after it is asked. */
let leaving: Overlay | null = null;

/** Moves to `path` inside the app without reloading the page. What lies over the
 *  page goes away, and its history entry with it. */
export function navigate(path: string) {
  if (shown()) window.history.replaceState(null, '', path);
  else window.history.pushState(null, '', path);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('popstate', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('popstate', listener);
  };
}

/** The current path and query, updated on every navigation. */
export function useLocation(): URL {
  const href = useSyncExternalStore(subscribe, () => window.location.href);
  return new URL(href);
}

/** Something that opens over the page. It is an entry of the browser's history,
 *  so going back closes it and stays on the page. `value` is null while closed. */
export function useOverlay(overlay: string) {
  const state = useSyncExternalStore(subscribe, shown);
  const open = useCallback(
    (value: string) => {
      // The keyboard still reaches the buttons under it: a second entry would outlive its closing.
      if (shown()?.overlay === overlay) return;
      const entry: Overlay = { overlay, value };
      window.history.pushState(entry, '');
      listeners.forEach((listener) => listener());
    },
    [overlay]
  );
  const close = useCallback(() => {
    // Going back or moving to a page may have closed it already.
    const entry = shown();
    if (entry?.overlay !== overlay || entry === leaving) return;
    leaving = entry;
    window.history.back();
  }, [overlay]);
  return { value: state?.overlay === overlay ? state.value : null, open, close };
}
