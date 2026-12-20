import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

import { render } from '../test/render';
import { navigate, useLocation, useOverlay } from './navigation';

let overlay: ReturnType<typeof useOverlay>;
let path = '';
function Page() {
  overlay = useOverlay('viewer');
  path = useLocation().pathname;
  return null;
}

// The test page has no session history of its own: this is the list of entries a browser keeps.
let entries: { state: unknown; url: string }[];
beforeEach(() => {
  entries = [{ state: null, url: '/' }];
  const { replaceState } = window.history;
  const go = (entry: { state: unknown; url: string }) => replaceState.call(window.history, entry.state, '', entry.url);
  vi.spyOn(window.history, 'pushState').mockImplementation((state, _, url) => {
    entries.push({ state, url: String(url ?? entries.at(-1)!.url) });
    go(entries.at(-1)!);
  });
  vi.spyOn(window.history, 'replaceState').mockImplementation((state, _, url) => {
    entries[entries.length - 1] = { state, url: String(url) };
    go(entries.at(-1)!);
  });
  vi.spyOn(window.history, 'back').mockImplementation(() => {
    entries.pop();
    go(entries.at(-1)!);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
});

const back = () => act(() => window.history.back());

it('going back closes what lies over the page and stays on the page', async () => {
  await render(<Page />);
  act(() => navigate('/settings'));
  act(() => overlay.open('a'));
  expect([overlay.value, path]).toEqual(['a', '/settings']);
  back();
  expect([overlay.value, path]).toEqual([null, '/settings']);
});

it('closing with a button leaves no entry behind', async () => {
  await render(<Page />);
  act(() => navigate('/settings'));
  act(() => overlay.open('a'));
  act(() => overlay.close());
  act(() => overlay.close());
  expect([overlay.value, path]).toEqual([null, '/settings']);
  back();
  expect(path).toBe('/');
});

it('a page opened from over another takes the place of what was open', async () => {
  await render(<Page />);
  act(() => overlay.open('a'));
  act(() => navigate('/settings'));
  act(() => overlay.close());
  expect([overlay.value, path]).toEqual([null, '/settings']);
  back();
  expect([overlay.value, path]).toEqual([null, '/']);
});

it('closing twice before the browser went back leaves the page where it is', async () => {
  await render(<Page />);
  act(() => navigate('/settings'));
  act(() => overlay.open('a'));
  const leave = vi.mocked(window.history.back).getMockImplementation()!;
  const asked = vi.spyOn(window.history, 'back').mockImplementation(() => {});
  overlay.close();
  overlay.close();
  expect(asked).toHaveBeenCalledOnce();
  act(() => leave.call(window.history));
  expect([overlay.value, path]).toEqual([null, '/settings']);
});

it('opening again what is open adds no entry', async () => {
  await render(<Page />);
  act(() => overlay.open('a'));
  act(() => overlay.open('a'));
  act(() => overlay.close());
  expect(overlay.value).toBeNull();
});
