/** What appears slows into place; what leaves speeds away, as the add panel does. */
export const ENTER: KeyframeAnimationOptions = { duration: 280, easing: 'cubic-bezier(0.2, 0, 0, 1)' };
export const LEAVE: KeyframeAnimationOptions = { duration: 200, easing: 'cubic-bezier(0.3, 0, 1, 1)' };

/** The animations started here, not those of the style sheet. */
export const ownAnimations = (element: Element) =>
  element.getAnimations().filter((running) => !('transitionProperty' in running) && !('animationName' in running));

/** Animates `element` in place of what still moves it. Null where nothing may
 *  move: with reduced motion, or in a hidden tab, which would freeze it. */
export function animate(element: Element, frames: Keyframe[], timing: KeyframeAnimationOptions): Animation | null {
  if (document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  ownAnimations(element).forEach((running) => running.cancel());
  return element.animate(frames, timing);
}

/** Calls `then` once `animation` has played, at once when there is none. Not
 *  when another one takes its place. A timer stands in where the browser stops
 *  drawing frames, so what goes never stays on the page. */
export function afterwards(animation: Animation | null, then: () => void) {
  if (!animation) return then();
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    then();
  };
  const timer = setTimeout(once, Number(animation.effect?.getTiming().duration ?? 0) + 100);
  animation.onfinish = once;
  animation.oncancel = () => clearTimeout(timer);
}

/** Animates the height of `element`, which cuts what does not fit meanwhile. */
export function animateHeight(element: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions): Animation | null {
  const animation = animate(element, frames, timing);
  if (!animation) return null;
  element.style.overflow = 'clip';
  afterwards(animation, () => (element.style.overflow = ''));
  return animation;
}
