import { z } from 'zod';

const torrent = z.object({
  activity: z.enum(['idle', 'checking', 'active', 'waiting_for_vpn']),
  peers: z.number(),
  upload_speed: z.number(),
  uploaded: z.number(),
  ratio: z.number(),
  seeding_seconds: z.number(),
  limit: z.enum(['settings', 'none', 'own']),
  /** What ends the seeding, null for no limit. */
  ratio_limit: z.number().nullable(),
  seconds_limit: z.number().nullable(),
  /** Why a finished torrent no longer seeds, null while it does. */
  stopped: z.enum(['ratio', 'time', 'user', 'vpn', 'files', 'error']).nullable()
});

export type Torrent = z.infer<typeof torrent>;

const download = z.object({
  id: z.string(),
  url: z.string(),
  site: z.string(),
  engine: z.string(),
  status: z.enum(['queued', 'running', 'paused', 'failed', 'done']),
  title: z.string().nullable(),
  kind: z.string().nullable(),
  received: z.number(),
  total: z.number().nullable(),
  files_done: z.number(),
  speed: z.number(),
  eta: z.number().nullable(),
  error_kind: z.string().nullable(),
  error: z.string().nullable(),
  /** `api.log` has what the program wrote before it failed. */
  has_log: z.boolean(),
  created_at: z.number(),
  finished_at: z.number().nullable(),
  files: z.array(z.object({ path: z.string(), size: z.number() })),
  torrent: torrent.nullable()
});

export type Download = z.infer<typeof download>;

const historyEntry = z.object({
  id: z.number(),
  url: z.string(),
  site: z.string(),
  title: z.string().nullable(),
  kind: z.string().nullable(),
  size: z.number(),
  finished_at: z.number()
});
export type HistoryEntry = z.infer<typeof historyEntry>;

const history = z.object({ entries: z.array(historyEntry), more: z.boolean() });

const choices = z.object({
  media: z.enum(['video', 'audio']),
  /** At most. */
  quality: z.enum(['best', '1080p', '720p', '480p']),
  video_format: z.enum(['original', 'mp4', 'mkv']),
  audio_format: z.enum(['original', 'm4a', 'mp3']),
  subtitles: z.boolean()
});
/** How a link is saved. Torrents, images and GIFs ignore it. */
export type Choices = z.infer<typeof choices>;

const playlist = z.object({
  title: z.string().nullable(),
  /** Empty when the link is not a playlist. */
  entries: z.array(z.object({ url: z.string(), title: z.string().nullable(), duration: z.number().nullable() })),
  /** The playlist goes on after the last entry. */
  more: z.boolean()
});
export type Playlist = z.infer<typeof playlist>;

export interface NewLink {
  url: string;
  /** Shown until the download says its own. */
  title?: string | null;
}

const settings = z.object({
  /** Links that download at once. Torrents have their own limit. */
  parallel: z.number()
});
export type Settings = z.infer<typeof settings>;

const cookieSite = z.object({ domain: z.string(), updated_at: z.number() });
export type CookieSite = z.infer<typeof cookieSite>;

const tools = z.object({
  tools: z.array(
    z.object({
      name: z.enum(['yt-dlp', 'gallery-dl']),
      version: z.string().nullable(),
      failure: z.enum(['unreachable', 'checksum', 'install', 'broken']).nullable()
    })
  ),
  checked_at: z.number().nullable(),
  checking: z.boolean()
});
export type Tools = z.infer<typeof tools>;

const draft = z.object({
  hash: z.string(),
  name: z.string(),
  files: z.array(z.object({ index: z.number(), path: z.string(), size: z.number() }))
});
/** A torrent the server has read and not started: its files wait for a choice. */
export type Draft = z.infer<typeof draft>;

const torrentSettings = z.object({
  ask_without_vpn: z.boolean(),
  /** Null is no limit, here and below. */
  ratio: z.number().nullable(),
  days: z.number().nullable(),
  /** Bytes per second. */
  download_limit: z.number().nullable(),
  upload_limit: z.number().nullable()
});
export type TorrentSettings = z.infer<typeof torrentSettings>;

const torrents = z.object({
  /** `off` is a VPN that is set up and not connected. */
  vpn: z.enum(['unset', 'on', 'off']),
  port: z.number(),
  reachable: z.boolean(),
  settings: torrentSettings
});
export type Torrents = z.infer<typeof torrents>;

export interface SeedingChange {
  active?: boolean;
  limit?: Torrent['limit'];
  /** The ratio of the limit `own`. */
  ratio?: number;
  without_vpn?: boolean;
}

/** The server asks for a consent before it goes on without a VPN. */
export const NEEDS_CONSENT = 428;

/** A refused request, with the server's sentence for the user. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

async function request<T>(path: string, schema: z.ZodType<T> | null, init?: RequestInit): Promise<T> {
  const json = typeof init?.body === 'string' && init.body.startsWith('{');
  const response = await fetch(path, { ...init, headers: json ? { 'Content-Type': 'application/json' } : undefined });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const parsed = z.object({ error: z.string() }).safeParse(body);
    throw new ApiError(response.status, parsed.success ? parsed.data.error : `HTTP ${response.status}`);
  }
  if (!schema) return undefined as T;
  return schema.parse(await response.json());
}

export const api = {
  downloads: () => request('/api/downloads', z.array(download)),
  /** The choices of the last link. */
  choices: () => request('/api/choices', choices),
  /** Queues up to 500 links with the same choices: all of them or none.
   *  Without `choices` the server takes those of the last link. An
   *  `incognito` link is forgotten once its files are deleted. */
  add: (links: NewLink[], choices: Choices | undefined, incognito: boolean) =>
    request('/api/downloads/batch', z.object({ added: z.number() }), { method: 'POST', body: JSON.stringify({ links, choices, incognito }) }),
  /** Lists a playlist or a channel without downloading it. */
  readPlaylist: (url: string, signal: AbortSignal) => request('/api/playlist', playlist, { method: 'POST', body: JSON.stringify({ url }), signal }),
  settings: () => request('/api/settings', settings),
  setSettings: (change: Settings) => request('/api/settings', settings, { method: 'PUT', body: JSON.stringify(change) }),
  pause: (id: string) => request(`/api/downloads/${id}/pause`, download, { method: 'POST' }),
  resume: (id: string) => request(`/api/downloads/${id}/resume`, download, { method: 'POST' }),
  resumeWithoutVpn: (id: string) => request(`/api/downloads/${id}/resume?without_vpn=true`, download, { method: 'POST' }),
  remove: (id: string) => request(`/api/downloads/${id}`, null, { method: 'DELETE' }),
  log: (id: string) => request(`/api/downloads/${id}/log`, z.object({ log: z.string() })),
  /** The newest downloads without files that match `search`, or those older than the entry `before`. */
  history: (search: string, before: number | null) => {
    const query = new URLSearchParams({ search });
    if (before !== null) query.set('before', String(before));
    return request(`/api/history?${query}`, history);
  },
  removeHistory: (id: number) => request(`/api/history/${id}`, null, { method: 'DELETE' }),
  clearHistory: () => request('/api/history', null, { method: 'DELETE' }),
  cookies: () => request('/api/cookies', z.array(cookieSite)),
  /** Sends a cookies.txt file; returns the sites it held. Their cookies
   *  replace the stored ones; other sites keep theirs. */
  importCookies: (text: string) => request('/api/cookies', z.array(z.string()), { method: 'PUT', body: text }),
  deleteCookie: (domain: string) => request(`/api/cookies/${encodeURIComponent(domain)}`, null, { method: 'DELETE' }),
  deleteAllCookies: () => request('/api/cookies', null, { method: 'DELETE' }),
  tools: () => request('/api/tools', tools),
  /** Starts a check for new versions; `tools` says when it ends. */
  checkTools: () => request('/api/tools/check', tools, { method: 'POST' }),
  torrents: () => request('/api/torrents', torrents),
  setTorrents: (settings: TorrentSettings) =>
    request('/api/torrents/settings', torrentSettings, { method: 'PUT', body: JSON.stringify(settings) }),
  /** Asks the people who share the torrent for its list of files. */
  readMagnet: (magnet: string, without_vpn: boolean, signal: AbortSignal) =>
    request('/api/torrents/magnet', draft, { method: 'POST', body: JSON.stringify({ magnet, without_vpn }), signal }),
  readTorrentFile: (file: File, signal: AbortSignal) => request('/api/torrents/file', draft, { method: 'POST', body: file, signal }),
  addTorrent: (hash: string, files: number[], without_vpn: boolean, incognito: boolean) =>
    request('/api/torrents', download, { method: 'POST', body: JSON.stringify({ hash, files, without_vpn, incognito }) }),
  changeSeeding: (id: string, change: SeedingChange) =>
    request(`/api/downloads/${id}/seeding`, download, { method: 'PATCH', body: JSON.stringify(change) })
};

export const fileUrl = (id: string, index: number) => `/api/downloads/${id}/files/${index}`;
export const thumbnailUrl = (id: string) => `/api/downloads/${id}/thumbnail`;
