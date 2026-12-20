import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { download } from './test/download';
import { render, serve, settle } from './test/render';

const main = () => document.querySelector('main')!;

describe('App', () => {
  it('shows the first page at once and lets a page the navbar opens rise in', async () => {
    serve({ 'GET /api/downloads': { body: [download()] }, 'GET /api/cookies': { body: [] } });
    await render(<App />);
    await settle();
    expect(main().classList.contains('dl-page-in')).toBe(false);
    act(() => document.querySelector<HTMLElement>('nav a[href="/settings"]')!.click());
    expect(main().classList.contains('dl-page-in')).toBe(true);
  });

  it('opens a finished download from its picture', async () => {
    serve({ 'GET /api/downloads': { body: [download({ id: 'v', status: 'done', title: 'Lake', files: [{ path: 'v.mp4', size: 1 }] })] } });
    await render(<App />);
    await settle();
    act(() => document.querySelector<HTMLElement>('[aria-label="Open “Lake”"]')!.click());
    expect(document.querySelector('dialog.viewer video')!.getAttribute('src')).toBe('/api/downloads/v/files/0?inline=true');
    act(() => document.querySelector<HTMLElement>('[aria-label="Close"]')!.click());
    expect(document.querySelector('dialog.viewer')).toBeNull();
  });

  it('leaves the viewer of a download that is no longer in the list', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    serve({ 'GET /api/downloads': { body: [download({ id: 'a', status: 'done', files: [{ path: 'lake.jpg', size: 1 }] })] } });
    window.history.replaceState({ overlay: 'viewer', value: 'a' }, '');
    const page = await render(<App />);
    await settle();
    expect(document.querySelector('dialog.viewer')).not.toBeNull();
    expect(back).not.toHaveBeenCalled();
    act(() => {
      window.history.replaceState({ overlay: 'viewer', value: 'b' }, '');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await page.rerender(<App />);
    expect(back).toHaveBeenCalledOnce();
  });

  it('opens the add panel empty from the corner button', async () => {
    serve({ 'GET /api/downloads': { body: [] } });
    await render(<App />);
    act(() => document.querySelector<HTMLElement>('[aria-label="Add a link or torrent"]')!.click());
    expect(document.querySelector<HTMLTextAreaElement>('#add-url')!.value).toBe('');
  });

  it('opens the add panel with the link of a past download', async () => {
    const entry = { id: 1, url: 'https://ex.ample/v', site: 'ex.ample', title: 'Lake', kind: 'video', size: 1, finished_at: 1 };
    serve({ 'GET /api/downloads': { body: [] }, 'GET /api/history?search=': { body: { entries: [entry], more: false } } });
    await render(<App />);
    await settle();
    act(() => document.querySelector<HTMLElement>('[aria-label="Download again"]')!.click());
    expect(document.querySelector<HTMLTextAreaElement>('#add-url')!.value).toBe('https://ex.ample/v');
  });

});
