import type { Choices, Download, Torrent, Torrents } from '../../lib/api';
import { bytes, duration, percentage, ratio, speed, when } from '../../lib/format';
import type { Question } from '../../lib/confirm';
import { t, tCount } from '../../lib/i18n';

export interface Groups {
  attention: Download[];
  /** Running and paused, then queued, then ready with the newest first. */
  queue: Download[];
  /** Bytes per second, all downloads together. */
  down: number;
  up: number;
}

/** Splits the list the server sends into the page's sections. */
export function group(items: Download[]): Groups {
  const by = (status: Download['status'][]) => items.filter((item) => status.includes(item.status));
  const ready = by(['done']).sort((a, b) => (b.finished_at ?? 0) - (a.finished_at ?? 0));
  const active = by(['running', 'paused']);
  const queued = by(['queued']);
  return {
    attention: by(['failed']),
    queue: [...active, ...queued, ...ready],
    down: active.reduce((sum, item) => sum + (item.status === 'running' ? item.speed : 0), 0),
    up: items.reduce((sum, item) => sum + (item.torrent?.upload_speed ?? 0), 0)
  };
}

/** The downloads whose title, site and link contain every word of `query`, as
 *  the server does for the past ones. */
export function search(items: Download[], query: string): Download[] {
  const words = query.toLocaleLowerCase().split(/\s+/);
  return items.filter((item) => {
    const text = `${title(item)} ${item.site} ${item.url}`.toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export function title(item: Pick<Download, 'title' | 'url'>): string {
  return item.title ?? item.url.replace(/^https?:\/\/(www\.)?/, '');
}

/** 0 to 100, or null when the total is unknown. */
export function percent(item: Download): number | null {
  if (!item.total) return null;
  return Math.min(100, Math.round((item.received / item.total) * 100));
}

const size = (item: Download) => item.files.reduce((sum, file) => sum + file.size, 0);

const ACTIVITY = { checking: 'torrent.checking', waiting_for_vpn: 'torrent.waiting' } as const;

function torrentDetail(item: Download, torrent: Torrent): string {
  const label = t('torrent.label');
  const busy = torrent.activity === 'checking' || torrent.activity === 'waiting_for_vpn' ? t(ACTIVITY[torrent.activity]) : null;
  switch (item.status) {
    case 'queued':
      return `${t('detail.queued')} · ${label}`;
    case 'paused':
      return `${label} · ${t('detail.paused')}`;
    case 'failed':
      return item.error_kind === 'vpn' ? t('torrent.error.vpn') : (item.error ?? '');
    case 'running': {
      if (busy) return `${label} · ${busy}`;
      const parts = [label, percentage(percent(item) ?? 0)];
      if (item.speed > 0) parts.push(speed(item.speed));
      parts.push(torrent.peers > 0 ? tCount('torrent.peers', torrent.peers) : t('torrent.looking'));
      return parts.join(' · ');
    }
    case 'done':
      if (torrent.stopped) {
        const reason = t(`torrent.stopped.${torrent.stopped}`, { ratio: ratio(torrent.ratio) });
        return [label, bytes(size(item)), reason].join(' · ');
      }
      if (busy) return `${t('torrent.seeding')} · ${busy}`;
      return [t('torrent.seeding'), t('torrent.up', { speed: speed(torrent.upload_speed) }), t('torrent.ratio', { ratio: ratio(torrent.ratio) })].join(' · ');
  }
}

/** Whether one of the limits that apply now would end the seeding at once. */
export const limitReached = ({ ratio_limit, seconds_limit, ratio: reached, seeding_seconds }: Torrent) =>
  (ratio_limit !== null && reached >= ratio_limit) || (seconds_limit !== null && seeding_seconds >= seconds_limit);

/** Whether a torrent needs the owner's word before it starts. */
export const asksFirst = (torrents: Torrents) => torrents.vpn === 'unset' && torrents.settings.ask_without_vpn;

/** The small line of the VPN tile: what torrents do in this state. */
export function vpnRule(torrents: Torrents): string {
  if (torrents.vpn === 'on') return t('vpn.use');
  if (torrents.vpn === 'off') return t('vpn.wait');
  return t(asksFirst(torrents) ? 'vpn.ask' : 'vpn.skip');
}

/** What to ask before removing a download, whatever its state. */
export function removalQuestion(item: Download): Question {
  const name = title(item);
  if (item.status !== 'done') return { title: t('confirm.remove', { name }), text: t('confirm.removeText'), action: t('action.remove'), destructive: true };
  return {
    title: t('confirm.delete', { name }),
    text: t(item.torrent && !item.torrent.stopped ? 'confirm.deleteSeedingText' : 'confirm.deleteText'),
    action: t('action.removeFiles'),
    destructive: true
  };
}

/** What to ask before a torrent uses the server's own address. */
export const vpnQuestion = (action: string): Question => ({ title: t('torrent.warning.title'), text: t('torrent.warning.text'), action });

/** The choices in one line. Those the other medium ignores are left out. */
export function choicesLine(choices: Choices): string {
  const parts = [t(`choices.media.${choices.media}`)];
  if (choices.media === 'audio') parts.push(t(`choices.audio_format.${choices.audio_format}`));
  else {
    parts.push(t(`choices.quality.${choices.quality}`), t(`choices.video_format.${choices.video_format}`));
    if (choices.subtitles) parts.push(t('choices.subtitles'));
  }
  return parts.join(' · ');
}

/** A number typed with a point or a comma. Empty is null: no limit.
 *  Anything else is undefined. */
export function typedNumber(text: string): number | null | undefined {
  const clean = text.trim().replace(',', '.');
  if (clean === '') return null;
  return /^\d*\.?\d+$/.test(clean) ? Number(clean) : undefined;
}

export type FileKind = 'video' | 'audio' | 'image' | 'other';

/** The same files as `media::mime` of the server (`server/src/media.rs`), which
 *  sends any other as an attachment. */
export function fileKind(path: string): FileKind {
  if (/\.(mkv|mp4|m4v|webm|avi|mov|ts|m2ts|wmv)$/i.test(path)) return 'video';
  if (/\.(mp3|m4a|m4b|flac|ogg|opus|wav|aac)$/i.test(path)) return 'audio';
  if (/\.(jpe?g|png|gif|webp|avif|bmp)$/i.test(path)) return 'image';
  return 'other';
}

/** The failures with a sentence of their own, which says what to do. */
const EXPLAINED = ['login', 'format', 'unavailable', 'country', 'too_many', 'network', 'disk'] as const;

function errorText({ error_kind, error }: Download): string {
  const kind = EXPLAINED.find((explained) => explained === error_kind);
  return kind ? t(`error.${kind}`) : (error ?? '');
}

/** The line under a download's title. A ready download shows the time it
 *  finished today, or the date it finished before. */
export function detail(item: Download, now = new Date()): string {
  if (item.torrent) return torrentDetail(item, item.torrent);
  const parts = [item.site];
  switch (item.status) {
    case 'queued':
      return `${t('detail.queued')} · ${item.site}`;
    case 'paused':
      parts.push(t('detail.paused'));
      break;
    case 'running':
      if (item.files_done > 0) {
        parts.push(tCount('detail.files', item.files_done));
      } else if (item.received > 0) {
        parts.push(item.total ? t('detail.of', { received: bytes(item.received), total: bytes(item.total) }) : bytes(item.received));
        if (item.speed > 0) parts.push(speed(item.speed));
        if (item.eta !== null) parts.push(t('detail.eta', { time: duration(item.eta) }));
      } else {
        parts.push(t('detail.starting'));
      }
      break;
    case 'done':
      if (item.files.length > 1) parts.push(tCount('detail.files', item.files.length));
      parts.push(bytes(size(item)));
      if (item.finished_at !== null) parts.push(when(item.finished_at, now));
      break;
    case 'failed':
      return errorText(item);
  }
  return parts.join(' · ');
}
