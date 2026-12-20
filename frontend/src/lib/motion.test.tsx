import { act, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { render } from '../test/render';
import { afterwards } from './motion';
import { Reveal, useHeightMotion } from './Reveal';
import { RowMotion } from './RowMotion';

interface Played {
  element: HTMLElement;
  frames: Keyframe[];
  end: () => void;
}

/** Records the animations, which end when the test says so. */
function record(): Played[] {
  const played: Played[] = [];
  vi.mocked(Element.prototype.animate).mockImplementation(function (this: Element, frames) {
    const animation = {
      cancel: vi.fn(),
      onfinish: null as (() => void) | null,
      effect: { getTiming: () => ({ duration: 200 }) }
    };
    played.push({ element: this as HTMLElement, frames: frames as Keyframe[], end: () => act(() => animation.onfinish?.()) });
    return animation as unknown as Animation;
  });
  return played;
}

const stillMotion = () =>
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: query.includes('reduced-motion') }) as MediaQueryList);

describe('Reveal', () => {
  const height = (value: number) => vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(value);

  it('opens what comes and keeps what goes until it has closed', async () => {
    height(40);
    const played = record();
    const page = await render(<Reveal>{null}</Reveal>);
    expect(page.host.textContent).toBe('');
    await page.rerender(<Reveal>Hello</Reveal>);
    expect(played.map(({ frames }) => frames.map((frame) => frame.height))).toEqual([['0px', '40px']]);
    played[0]!.end();
    await page.rerender(<Reveal>{null}</Reveal>);
    expect(page.host.textContent).toBe('Hello');
    expect(page.host.querySelector<HTMLElement>('.dl-reveal')!.inert).toBe(true);
    expect(played[1]!.frames.map((frame) => frame.height)).toEqual(['40px', '0px']);
    played[1]!.end();
    expect(page.host.textContent).toBe('');
  });

  it('does not move what is there from the start, nor what is still empty', async () => {
    const played = record();
    const page = await render(<Reveal>Hello</Reveal>);
    expect(page.host.textContent).toBe('Hello');
    await page.rerender(<Reveal>{null}</Reveal>);
    played[0]!.end();
    height(0);
    await page.rerender(<Reveal>Later</Reveal>);
    expect(played).toHaveLength(1);
  });

  it('changes at once with reduced motion', async () => {
    const played = record();
    stillMotion();
    const page = await render(<Reveal>Hello</Reveal>);
    await page.rerender(<Reveal>{null}</Reveal>);
    expect(page.host.textContent).toBe('');
    expect(played).toEqual([]);
  });

  it('moves the height of a row that unfolds, not of one that changes by itself', async () => {
    const played = record();
    const tall = height(20);
    function Row() {
      const [open, setOpen] = useState(false);
      const [, again] = useState(0);
      const row = useHeightMotion<HTMLDivElement>(open);
      return (
        <div ref={row}>
          <button onClick={() => setOpen(true)}>open</button>
          <button onClick={() => again(1)}>again</button>
        </div>
      );
    }
    const { host } = await render(<Row />);
    const [open, again] = host.querySelectorAll('button');
    tall.mockReturnValue(30);
    act(() => again!.click());
    expect(played).toHaveLength(0);
    tall.mockReturnValue(50);
    act(() => open!.click());
    expect(played[0]!.frames.map((frame) => frame.height)).toEqual(['30px', '50px']);
  });
});

describe('afterwards', () => {
  it('ends what the browser stops drawing, once', async () => {
    vi.useFakeTimers();
    const played = record();
    const then = vi.fn();
    afterwards(document.body.animate([], 200), then);
    vi.advanceTimersByTime(299);
    expect(then).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    played[0]!.end();
    expect(then).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});

describe('RowMotion', () => {
  /** Rows 100 px tall, one under the other, as far as the page shows them. */
  const layout = () =>
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const at = [...document.querySelectorAll('[data-row]')].indexOf(this);
      return new DOMRect(0, at * 100, 300, 100);
    });
  const list = (names: string[], still = false) => (
    <RowMotion still={still}>
      <ul>
        {names.map((name) => (
          <li key={name} data-row={name}>
            {name}
          </li>
        ))}
      </ul>
    </RowMotion>
  );
  const summary = (played: Played[]) => played.map(({ element, frames }) => [element.textContent, frames[0]!.transform ?? `opacity ${frames[0]!.opacity}`]);

  it('slides the rows that move and fades the one that comes', async () => {
    layout();
    const played = record();
    const page = await render(list(['a', 'b']));
    expect(played).toEqual([]);
    await page.rerender(list(['a', 'b']));
    expect(played, 'a poll without changes').toEqual([]);
    await page.rerender(list(['new', 'b', 'a']));
    expect(summary(played)).toEqual([
      ['a', 'translateY(-200px)'],
      ['new', 'opacity 0']
    ]);
  });

  it('keeps a row that goes until it has faded, where nothing can press it', async () => {
    layout();
    const played = record();
    const page = await render(list(['a', 'b']));
    await page.rerender(list(['b']));
    expect(summary(played)).toEqual([
      ['b', 'translateY(100px)'],
      ['a', 'opacity 1']
    ]);
    expect(page.host.querySelector('[inert]')!.textContent).toBe('a');
    played[1]!.end();
    expect(page.host.textContent).toBe('b');
  });

  it('leaves the rows alone while they change for another reason', async () => {
    layout();
    const played = record();
    const page = await render(list([], true));
    await page.rerender(list(['a', 'b']));
    await page.rerender(list(['b'], true));
    expect(played).toEqual([]);
    expect(page.host.textContent).toBe('b');
  });

  it('does not slide a row across more than the screen', async () => {
    layout();
    const played = record();
    const far = Array.from({ length: 30 }, (_, n) => `${n}`);
    const page = await render(list(['a']));
    await page.rerender(list([...far, 'a']));
    expect(summary(played)).not.toContainEqual(['a', expect.stringContaining('translateY')]);
  });

  it('moves nothing with reduced motion', async () => {
    layout();
    const played = record();
    stillMotion();
    const page = await render(list(['a', 'b']));
    await page.rerender(list(['b']));
    expect(played).toEqual([]);
    expect(page.host.textContent).toBe('b');
  });
});
