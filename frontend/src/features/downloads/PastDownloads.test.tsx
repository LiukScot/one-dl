import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { HistoryEntry } from '../../lib/api';
import { download } from '../../test/download';
import { answer, button, question, render, serve, settle, type } from '../../test/render';
import { DownloadsPage } from './DownloadsPage';

const entry = (id: number, patch: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id,
  url: `https://ex.ample/${id}`,
  site: 'ex.ample',
  title: `Video ${id}`,
  kind: 'video',
  size: 1_000_000,
  finished_at: 1,
  ...patch
});
const page = (entries: HistoryEntry[], more = false) => ({ body: { entries, more } });
const list = (...items: Parameters<typeof download>[0][]) => ({ body: items.map((item) => download(item)) });
const titles = () => [...document.querySelectorAll('.dl-title')].map((title) => title.textContent);
const open = (position: number) => act(() => document.querySelectorAll<HTMLButtonElement>('button.dl-text')[position]!.click());

describe('past downloads', () => {
  it('follow the others in one list, and older ones go under those shown', async () => {
    serve({
      'GET /api/downloads': list({ id: 'd', status: 'done', title: 'Lake' }, { id: 'q', title: 'Talk' }),
      'GET /api/history?search=': page([entry(3), entry(2)], true),
      'GET /api/history?search=&before=2': page([entry(1)])
    });
    await render(<DownloadsPage />);
    await settle();
    expect(titles()).toEqual(['Talk', 'Lake', 'Video 3', 'Video 2']);
    act(() => button('Show more').click());
    await settle();
    expect(titles()).toEqual(['Talk', 'Lake', 'Video 3', 'Video 2', 'Video 1']);
    expect(() => button('Show more')).toThrow();
  });

  it('open only a web link', async () => {
    const magnet = 'magnet:?xt=urn:btih:aa';
    serve({ 'GET /api/downloads': list(), 'GET /api/history?search=': page([entry(2), entry(1, { url: magnet, kind: 'torrent', site: '' })]) });
    await render(<DownloadsPage />);
    await settle();
    open(1);
    expect(document.querySelector('a')).toBeNull();
    open(0);
    expect(document.querySelector('a')!.getAttribute('href')).toBe('https://ex.ample/2');
  });

  it('show a download as soon as a cleanup takes its files', async () => {
    const routes = { 'GET /api/downloads': list({ id: 'q', title: 'Talk' }, { id: 'd', status: 'done', title: 'Lake' }), 'GET /api/history?search=': page([]) };
    const fetch = serve(routes);
    await render(<DownloadsPage />);
    await settle();
    expect(titles()).toEqual(['Talk', 'Lake']);
    fetch.mockImplementation(async (path) => new Response(JSON.stringify(path === '/api/downloads' ? list({ id: 'q', title: 'Talk' }).body : page([entry(1, { title: 'Lake' })]).body)));
    await vi.waitFor(() => expect(document.querySelector('.dl-past')?.textContent).toContain('Lake'), { timeout: 3000 });
    expect(titles()).toEqual(['Talk', 'Lake']);
  });

  it('are deleted one at once and all of them after a question', async () => {
    const fetch = serve({
      'GET /api/downloads': list(),
      'GET /api/history?search=': page([entry(1)]),
      'DELETE /api/history/1': { body: null },
      'DELETE /api/history': { body: null }
    });
    const deleted = () => fetch.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([path]) => path);
    await render(<DownloadsPage />);
    await settle();
    open(0);
    act(() => button('Delete from the list').click());
    await settle();
    expect(deleted()).toEqual(['/api/history/1']);
    act(() => button('Clear past downloads').click());
    expect(question()).toContain('Clear all past downloads?');
    await answer(false);
    expect(deleted()).toHaveLength(1);
    act(() => button('Clear past downloads').click());
    await answer(true);
    expect(deleted()[1]).toBe('/api/history');
  });

  it('are searched with the others, once the typing stops', async () => {
    const many = Array.from({ length: 9 }, (_, n) => entry(n + 1));
    const fetch = serve({
      'GET /api/downloads': list({ id: 'd', status: 'done', title: 'Lake' }),
      'GET /api/history?search=': page(many),
      'GET /api/history?search=lake': page([entry(1, { title: 'Old lake' })]),
      'GET /api/history?search=lake+%25': page([])
    });
    await render(<DownloadsPage />);
    await settle();
    const field = document.querySelector<HTMLInputElement>('input')!;
    type(field, 'lak');
    type(field, 'lake');
    await vi.waitFor(() => expect(titles()).toEqual(['Lake', 'Old lake']));
    expect(() => button('Clear past downloads'), 'it would clear more than is shown').toThrow();
    type(field, 'lake % ');
    await vi.waitFor(() => expect(document.querySelector('.dl-empty')?.textContent).toBe('No download matches “lake %”.'));
    expect(fetch.mock.calls.filter(([path]) => path === '/api/history?search=lak')).toEqual([]);
    expect(document.querySelector('input')).toBe(field);
  });

  it('that cannot be loaded leave the others in view and say so', async () => {
    const refused = { status: 500, body: { error: 'Disk full.' } };
    const items = Array.from({ length: 10 }, (_, n) => ({ id: `${n}`, title: `Lake ${n}` }));
    const fetch = serve({ 'GET /api/downloads': list(...items), 'GET /api/history?search=': refused, 'GET /api/history?search=lake': refused });
    await render(<DownloadsPage />);
    await settle();
    expect(titles()).toHaveLength(10);
    const field = document.querySelector('input')!;
    let hidden = false;
    const watch = new MutationObserver(() => (hidden ||= !field.isConnected));
    watch.observe(document.body, { childList: true, subtree: true });
    type(field, 'lake');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/history?search=lake', expect.anything()));
    await settle();
    watch.disconnect();
    expect(hidden, 'another try hides nothing').toBe(false);
    expect(titles()).toHaveLength(10);
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('Past downloads could not be loaded: Disk full.');
  });
});
