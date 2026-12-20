import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { afterwards, animateHeight, ENTER, LEAVE, ownAnimations } from './motion';

/** Opens in height when it gets children, and closes before they go. What is
 *  there from the start does not move. */
export function Reveal({ children }: { children: ReactNode }) {
  const shown = Boolean(children);
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<ReactNode>(null);
  if (shown) last.current = children;
  const [present, setPresent] = useState(shown);
  if (shown && !present) setPresent(true);

  const was = useRef(shown);
  useLayoutEffect(() => {
    if (was.current === shown) return;
    was.current = shown;
    const element = box.current;
    if (!element) return;
    // Opened again while it closes, or the other way round: it turns back from where it is.
    const turning = ownAnimations(element).length > 0;
    const opacity = turning ? getComputedStyle(element).opacity : shown ? 0 : 1;
    const from = shown && !turning ? 0 : element.offsetHeight;
    ownAnimations(element).forEach((running) => running.cancel());
    const height = element.offsetHeight;
    // In a list with a gap between its parts, the gap opens and closes with it.
    const gap = element.parentElement ? parseFloat(getComputedStyle(element.parentElement).rowGap) || 0 : 0;
    const closed = { height: '0px', marginTop: `${-gap}px`, opacity: 0 };
    const start = { height: `${from}px`, marginTop: shown && !turning ? `${-gap}px` : '0px', opacity };
    if (shown) {
      // Empty until its content loads, which then opens on its own.
      if (height > 0) animateHeight(element, [start, { height: `${height}px`, marginTop: '0px', opacity: 1 }], ENTER);
    } else {
      afterwards(animateHeight(element, [start, closed], { ...LEAVE, fill: 'forwards' }), () => setPresent(false));
    }
  }, [shown]);

  if (!present && !shown) return null;
  return (
    <div ref={box} className="dl-reveal" inert={!shown}>
      {shown ? children : last.current}
    </div>
  );
}

/** For a row whose text unfolds when `open` changes: its height follows. */
export function useHeightMotion<T extends HTMLElement>(open: boolean) {
  const row = useRef<T>(null);
  const before = useRef({ open, height: 0 });
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const height = element.offsetHeight;
    const from = before.current;
    before.current = { open, height };
    if (from.open === open || from.height === height) return;
    animateHeight(element, [{ height: `${from.height}px` }, { height: `${height}px` }], open ? ENTER : LEAVE);
  });
  return row;
}
