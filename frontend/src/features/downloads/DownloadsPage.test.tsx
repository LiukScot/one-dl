import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { download, torrent, torrents } from '../../test/download';
import { answer, button, question, render, serve, settle, type } from '../../test/render';
import { DownloadsPage } from './DownloadsPage';

describe('DownloadsPage', () => {
  it('shows a refused action as the server says it, not as a server that does not answer', async () => {
    serve({
      'GET /api/downloads': { body: [download({ id: 'r', status: 'running', title: 'Talk' })] },
      'POST /api/downloads/r/pause': { status: 409, body: { error: 'The download already finished.' } }
    });
    await render(<DownloadsPage />);
    await settle();
    const pause = document.querySelector<HTMLButtonElement>('button[aria-label="Pause"]')!;
    act(() => pause.click());
    await settle();
    const alert = document.querySelector('[role="alert"]')!;
    expect(alert.textContent).toBe('The download already finished.');
  });

  it('finds a download by words of its title or site, in every section', async () => {
    const items = Array.from({ length: 8 }, (_, n) => download({ id: `${n}`, title: `Song ${n}` }));
    items.push(download({ id: 'f', status: 'failed', title: 'Lake walk', site: 'vimeo.com', error: 'No.' }));
    serve({ 'GET /api/downloads': { body: items } });
    const page = await render(<DownloadsPage />);
    await settle();
    const field = () => document.querySelector<HTMLInputElement>('input[type="search"]');
    expect(field(), 'nine are all in view').toBeNull();

    serve({
      'GET /api/downloads': { body: [...items, download({ id: 'l', title: 'Lake swim' })] },
      'GET /api/history?search=mountain': { body: { entries: [], more: false } }
    });
    await page.rerender(<DownloadsPage key="again" />);
    await settle();
    const titles = () => [...document.querySelectorAll('.list-group-item .dl-title')].map((title) => title.textContent);
    type(field()!, 'LAKE');
    expect(titles()).toEqual(['Lake walk', 'Lake swim']);
    type(field()!, 'lake vimeo');
    expect(titles()).toEqual(['Lake walk']);
    type(field()!, 'mountain');
    expect(titles()).toEqual([]);
    await vi.waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toContain('mountain'));
  });

  it('gives each state of the queue its own buttons, in queue order', async () => {
    serve({
      'GET /api/downloads': {
        body: [
          download({ id: 'ready', status: 'done', title: 'Song', finished_at: 2, files: [{ path: 'song.mp3', size: 1 }] }),
          download({ id: 'waiting', status: 'queued' }),
          download({ id: 'paused', status: 'paused', title: 'Talk' }),
          download({ id: 'album', status: 'done', title: 'Album', finished_at: 1, files: [{ path: 'a.jpg', size: 1 }, { path: 'b.jpg', size: 1 }] })
        ]
      }
    });
    await render(<DownloadsPage />);
    await settle();
    const rows = [...document.querySelectorAll('.dl-list > li')];
    const buttons = rows.map((row) => [...row.querySelectorAll('.dl-row [aria-label]')].map((button) => button.getAttribute('aria-label')));
    expect(buttons).toEqual([
      ['Remove', 'Resume'],
      ['Remove'],
      ['Open “Song”', 'Delete from the server', 'Save to this device'],
      ['Open “Album”', 'Delete from the server']
    ]);
    const links = [...rows[3].querySelectorAll('.dl-file-links a')].map((link) => link.getAttribute('href'));
    expect(links).toEqual(['/api/downloads/album/files/0', '/api/downloads/album/files/1']);
  });

  it('shows what the downloader wrote and copies it', async () => {
    const log = 'WARNING: [link] refused\nERROR: gone';
    serve({
      'GET /api/downloads': { body: [download({ id: 'f', status: 'failed', error_kind: 'unavailable', error: 'gone', has_log: true, finished_at: 1 })] },
      'GET /api/downloads/f/log': { body: { log } }
    });
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }));
    await render(<DownloadsPage />);
    await settle();
    expect(document.querySelector('.dl-detail.is-error')!.textContent).toContain('private, removed');
    expect(button('Add the cookie').type).toBe('button');
    act(() => button('Details').click());
    await settle();
    expect(document.querySelector('pre')!.textContent).toBe(log);
    act(() => button('Copy').click());
    await settle();
    expect(writeText).toHaveBeenCalledWith(log);
    expect(document.querySelector('[role="status"]')!.textContent).toBe('Copied.');
  });

  it('selects the text when the page has no clipboard', async () => {
    serve({
      'GET /api/downloads': { body: [download({ id: 'f', status: 'failed', has_log: true, finished_at: 1 })] },
      'GET /api/downloads/f/log': { body: { log: 'ERROR: gone' } }
    });
    vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: undefined } }));
    document.execCommand = () => false;
    await render(<DownloadsPage />);
    await settle();
    act(() => button('Details').click());
    await settle();
    act(() => button('Copy').click());
    await settle();
    expect(window.getSelection()!.toString()).toBe('ERROR: gone');
    expect(document.querySelector('[role="status"]')!.textContent).toContain('copy it from there');
  });

  it('shows the VPN state in its tile', async () => {
    serve({ 'GET /api/downloads': { body: [] }, 'GET /api/torrents': { body: torrents() } });
    await render(<DownloadsPage />);
    await settle();
    expect(document.querySelectorAll('.dl-tile')[1].textContent).toBe('VPNOffTorrents ask first');
  });

  describe('a finished torrent', () => {
    const seeding = (patch = {}) =>
      download({ id: 's', status: 'done', engine: 'torrent', site: '', title: 'Spring', files: [{ path: 'a.mkv', size: 100 }], torrent: torrent(patch) });
    const open = async (patch = {}, state = {}) => {
      const fetch = serve({
        'GET /api/downloads': { body: [seeding(patch)] },
        'GET /api/torrents': { body: torrents(state) },
        'PATCH /api/downloads/s/seeding': { body: seeding(patch) }
      });
      await render(<DownloadsPage />);
      await settle();
      act(() => document.querySelector<HTMLButtonElement>('[aria-label="Show details"]')!.click());
      return () => fetch.mock.calls.filter(([, init]) => init?.method === 'PATCH').map(([, init]) => JSON.parse(init!.body as string));
    };
    const buttons = () => [...document.querySelectorAll('.dl-actions > *')].map((item) => item.textContent);

    it('opens to its numbers against the limits, and stops on request', async () => {
      const changes = await open({ ratio: 0.84, uploaded: 1_600_000_000, seeding_seconds: 28 * 3600, peers: 6 });
      const stats = [...document.querySelectorAll('.dl-stats dd')].map((stat) => stat.textContent);
      expect(stats).toEqual(['0.84 of 2.0', '1.6 GB', '1 day 4 hr of 7 days', '6 connected']);
      expect(buttons()).toEqual(['Stop seeding', 'No limit', 'Own ratio', 'Save to this device', 'Delete from the server']);
      act(() => button('Stop seeding').click());
      await settle();
      expect(changes()).toEqual([{ active: false }]);
    });

    it('seeds on after a limit stopped it, with a ratio of its own', async () => {
      const changes = await open({ stopped: 'ratio', ratio: 2 });
      expect(buttons()).not.toContain('Seed again');
      act(() => button('Own ratio').click());
      type(document.querySelector('.dl-own-ratio input')!, '3,5');
      act(() => button('Set').click());
      await settle();
      expect(changes()).toEqual([{ limit: 'own', ratio: 3.5, active: true }]);
    });

    it('seeds again up to a limit raised in Settings', async () => {
      const changes = await open({ stopped: 'ratio', ratio: 2, ratio_limit: 5 });
      act(() => button('Seed again').click());
      await settle();
      expect(changes()).toEqual([{ active: true }]);
    });

    it('seeds again through a VPN set up meanwhile, storing no consent', async () => {
      const changes = await open({ stopped: 'vpn' }, { vpn: 'on' });
      act(() => button('Seed again').click());
      await settle();
      expect(changes()).toEqual([{ active: true }]);
    });

    it('goes on without a limit or back to the usual ones, restarting only what a limit stopped', async () => {
      const changes = await open({ stopped: 'time', limit: 'own', ratio_limit: 3, seconds_limit: null });
      act(() => button('No limit').click());
      await settle();
      act(() => button('Limits from Settings').click());
      await settle();
      expect(changes()).toEqual([
        { limit: 'none', active: true },
        { limit: 'settings', active: true }
      ]);
    });

    it('changes the limit of a torrent the user stopped without restarting it', async () => {
      const changes = await open({ stopped: 'user' });
      act(() => button('No limit').click());
      await settle();
      expect(changes()).toEqual([{ limit: 'none' }]);
    });

    it('says that deleting it ends the seeding, and deletes only after a yes', async () => {
      await open();
      act(() => button('Delete from the server').click());
      expect(question()).toContain('It also stops seeding.');
      await answer(false);
      const deleted = () => vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'DELETE');
      expect(deleted()).toBe(false);
      act(() => button('Delete from the server').click());
      await answer(true);
      expect(deleted()).toBe(true);
    });

    it('asks before seeding without a VPN', async () => {
      const changes = await open({ stopped: 'vpn' });
      act(() => button('Seed without VPN').click());
      await answer(false);
      expect(changes()).toEqual([]);
      act(() => button('Seed without VPN').click());
      await answer(true);
      expect(changes()).toEqual([{ active: true, without_vpn: true }]);
    });

    it('offers only to delete it once its files are gone', async () => {
      await open({ stopped: 'files' });
      expect(buttons()).toEqual(['Delete from the server']);
    });
  });

  it.each([
    ['a paused torrent', { status: 'paused', torrent: torrent() }],
    ['a failed torrent', { status: 'failed', error: 'No space left', torrent: torrent() }],
    ['a queued link', { status: 'queued' }],
    ['a finished link', { status: 'done' }]
  ] as const)('removes %s only after a yes', async (_, patch) => {
    const fetch = serve({ 'GET /api/downloads': { body: [download({ id: 'r', title: 'Spring', ...patch })] }, 'GET /api/torrents': { body: torrents() } });
    const { host } = await render(<DownloadsPage />);
    const bin = () => host.querySelector<HTMLButtonElement>('[aria-label="Remove"], [aria-label="Delete from the server"]') ?? button('Remove');
    await settle();
    act(() => bin().click());
    expect(question()).toContain('Spring');
    await answer(false);
    const deleted = () => fetch.mock.calls.some(([, init]) => init?.method === 'DELETE');
    expect(deleted()).toBe(false);
    act(() => bin().click());
    await answer(true);
    expect(deleted()).toBe(true);
  });

  it('retries through a VPN set up meanwhile, storing no consent', async () => {
    const item = download({ id: 'v', status: 'failed', error_kind: 'vpn', error: 'No VPN is set up.', torrent: torrent() });
    const fetch = serve({ 'GET /api/downloads': { body: [item] }, 'GET /api/torrents': { body: torrents({ vpn: 'on' }) }, 'POST /api/downloads/v/resume': { body: item } });
    await render(<DownloadsPage />);
    await settle();
    act(() => button('Retry').click());
    await settle();
    expect(fetch).toHaveBeenCalledWith('/api/downloads/v/resume', expect.objectContaining({ method: 'POST' }));
  });

  it('retries a torrent that has no VPN only with the consent', async () => {
    const item = download({ id: 'v', status: 'failed', error_kind: 'vpn', error: 'No VPN is set up.', torrent: torrent() });
    const fetch = serve({ 'GET /api/downloads': { body: [item] }, 'POST /api/downloads/v/resume?without_vpn=true': { body: item } });
    await render(<DownloadsPage />);
    await settle();
    act(() => button('Download without VPN').click());
    await answer(true);
    expect(fetch).toHaveBeenCalledWith('/api/downloads/v/resume?without_vpn=true', expect.objectContaining({ method: 'POST' }));
  });
});
