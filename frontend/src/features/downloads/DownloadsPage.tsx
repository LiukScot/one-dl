import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Download as SaveIcon,
  KeyRound,
  Pause,
  Play,
  RotateCcw,
  Trash2
} from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { api, fileUrl, type Download, type SeedingChange } from '../../lib/api';
import { useConfirm } from '../../lib/confirm';
import { speed } from '../../lib/format';
import { t } from '../../lib/i18n';
import { navigate } from '../../lib/navigation';
import { Reveal, useHeightMotion } from '../../lib/Reveal';
import { RowMotion } from '../../lib/RowMotion';
import { detail, group, percent, removalQuestion, search, title, vpnQuestion, vpnRule } from './model';
import { FailureLog } from './FailureLog';
import { PastItem, usePast } from './PastDownloads';
import { SeedingDetails } from './SeedingDetails';
import { Thumb } from './Thumb';
import { useAsksFirst, useTorrents } from './useTorrents';

export const DOWNLOADS_KEY = ['downloads'];
/** With fewer downloads they are all in view. */
const SEARCH_FROM = 10;

/** Polls fast while something moves and stops while the tab is hidden. */
export function useDownloads() {
  return useQuery({
    queryKey: DOWNLOADS_KEY,
    queryFn: api.downloads,
    refetchInterval: (query) =>
      query.state.data?.some((item) => item.status === 'running' || item.status === 'queued' || item.torrent?.activity === 'checking')
        ? 1000
        : 10_000
  });
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="dl-icon-button" aria-label={label} title={label} onClick={onClick}>
      {children}
    </button>
  );
}

function useActions() {
  const confirm = useConfirm();
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: DOWNLOADS_KEY });
  const pause = useMutation({ mutationFn: api.pause, onSettled: refresh });
  const resume = useMutation({ mutationFn: api.resume, onSettled: refresh });
  const remove = useMutation({ mutationFn: api.remove, onSettled: refresh });
  const resumeWithoutVpn = useMutation({ mutationFn: api.resumeWithoutVpn, onSettled: refresh });
  const seeding = useMutation({
    mutationFn: ({ id, change }: { id: string; change: SeedingChange }) => api.changeSeeding(id, change),
    onSettled: refresh
  });
  const error = pause.error ?? resume.error ?? remove.error ?? resumeWithoutVpn.error ?? seeding.error;
  return {
    pause: pause.mutate,
    resume: resume.mutate,
    remove: async (item: Download) => {
      if (await confirm(removalQuestion(item))) remove.mutate(item.id);
    },
    resumeWithoutVpn: async (id: string) => {
      if (await confirm(vpnQuestion(t('torrent.retryWithoutVpn')))) resumeWithoutVpn.mutate(id);
    },
    changeSeeding: (id: string, change: SeedingChange) => seeding.mutate({ id, change }),
    error
  };
}

type Actions = ReturnType<typeof useActions>;

/** `whole` shows the title and the line under it without cutting them. */
function Row({ item, whole = false, children }: { item: Download; whole?: boolean; children?: ReactNode }) {
  const row = useHeightMotion<HTMLDivElement>(whole);
  return (
    <div ref={row} className={whole ? 'dl-row dl-wrap' : 'dl-row'}>
      <Thumb item={item} />
      <div className="dl-text">
        <div className="dl-title">{title(item)}</div>
        <div className={item.status === 'failed' ? 'dl-detail is-error' : 'dl-detail'}>{detail(item)}</div>
      </div>
      {children}
    </div>
  );
}

function Failed({ item, actions }: { item: Download; actions: Actions }) {
  const asks = useAsksFirst();
  const [open, setOpen] = useState(false);
  return (
    <li className="list-group-item" data-row={item.id}>
      <Row item={item} />
      <div className="dl-actions" style={{ marginLeft: '3.5rem' }}>
        {(item.error_kind === 'login' || item.error_kind === 'unavailable') && (
          <button type="button" className="btn btn-primary" onClick={() => navigate(`/settings?site=${encodeURIComponent(item.site)}`)}>
            <KeyRound size={18} aria-hidden />
            {t('action.addCookie')}
          </button>
        )}
        {item.error_kind === 'vpn' && asks ? (
          <button type="button" className="btn btn-primary" onClick={() => actions.resumeWithoutVpn(item.id)}>
            {t('torrent.retryWithoutVpn')}
          </button>
        ) : (
          <button type="button" className="btn btn-outline-light" onClick={() => actions.resume(item.id)}>
            <RotateCcw size={18} aria-hidden />
            {t('action.retry')}
          </button>
        )}
        <button type="button" className="btn btn-outline-light" onClick={() => actions.remove(item)}>
          <Trash2 size={18} aria-hidden />
          {t('action.remove')}
        </button>
        {item.has_log && (
          <button type="button" className="btn btn-outline-light" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <ChevronUp size={18} aria-hidden /> : <ChevronDown size={18} aria-hidden />}
            {t('action.details')}
          </button>
        )}
      </div>
      <Reveal>{item.has_log && open && <FailureLog item={item} />}</Reveal>
    </li>
  );
}

function Controls({ item, actions }: { item: Download; actions: Actions }) {
  const remove = (
    <IconButton label={t('action.remove')} onClick={() => actions.remove(item)}>
      <Trash2 aria-hidden />
    </IconButton>
  );
  switch (item.status) {
    case 'running':
      return (
        <IconButton label={t('action.pause')} onClick={() => actions.pause(item.id)}>
          <Pause aria-hidden />
        </IconButton>
      );
    case 'paused':
      return (
        <>
          {remove}
          <IconButton label={t('action.resume')} onClick={() => actions.resume(item.id)}>
            <Play aria-hidden />
          </IconButton>
        </>
      );
    case 'done':
      return (
        <>
          <IconButton label={t('action.removeFiles')} onClick={() => actions.remove(item)}>
            <Trash2 aria-hidden />
          </IconButton>
          {item.files.length === 1 && (
            <a className="dl-icon-button" href={fileUrl(item.id, 0)} download aria-label={t('action.save')} title={t('action.save')}>
              <SaveIcon aria-hidden />
            </a>
          )}
        </>
      );
    default:
      return remove;
  }
}

/** One row of the queue, whatever its state. */
function Item({ item, actions }: { item: Download; actions: Actions }) {
  const [open, setOpen] = useState(false);
  const value = item.status === 'running' || item.status === 'paused' ? percent(item) : null;
  const seeding = item.status === 'done' ? item.torrent : null;
  return (
    <li className="list-group-item" data-row={item.id}>
      <Row item={item} whole={open}>
        {seeding ? (
          <button
            type="button"
            className="dl-icon-button"
            aria-expanded={open}
            aria-label={t(open ? 'seeding.hide' : 'seeding.show')}
            title={t(open ? 'seeding.hide' : 'seeding.show')}
            onClick={() => setOpen(!open)}
          >
            {open ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
          </button>
        ) : (
          <Controls item={item} actions={actions} />
        )}
      </Row>
      <Reveal>
        {seeding && open && (
          <SeedingDetails item={item} torrent={seeding} onChange={(change) => actions.changeSeeding(item.id, change)} onRemove={() => actions.remove(item)} />
        )}
      </Reveal>
      {value !== null && (
        <div className="dl-bar" role="progressbar" aria-label={title(item)} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${value}%` }} />
        </div>
      )}
      <Reveal>
        {item.status === 'done' && item.files.length > 1 && (!seeding || open) && (
          <ul className="dl-file-links">
            {item.files.map((file, index) => (
              <li key={file.path}>
                <a className="dl-detail" href={fileUrl(item.id, index)} download aria-label={t('action.saveFile', { name: file.path })}>
                  {file.path}
                </a>
              </li>
            ))}
          </ul>
        )}
      </Reveal>
    </li>
  );
}

function Section({ title: heading, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="dl-section-title" data-row={heading}>{heading}</h2>
      {children}
    </section>
  );
}

function SpeedTile({ down, up }: { down: number; up: number }) {
  return (
    <div className="dl-tile is-highlighted">
      <span className="dl-tile-label">{t('tiles.speed')}</span>
      <span className="dl-tile-value">
        <ArrowDown size={20} aria-hidden />
        <span className="sr-only">{t('tiles.down')}</span>
        {speed(down)}
      </span>
      <span className="dl-tile-note">
        <ArrowUp size={14} aria-hidden />
        <span className="sr-only">{t('tiles.up')}</span>
        {speed(up)}
      </span>
    </div>
  );
}

function VpnTile() {
  const { data } = useTorrents();
  return (
    <div className="dl-tile">
      <span className="dl-tile-label">{t('tiles.vpn')}</span>
      <span className="dl-tile-value">{data ? t(data.vpn === 'on' ? 'vpn.on' : 'vpn.off') : '–'}</span>
      <span className="dl-tile-note">{data && vpnRule(data)}</span>
    </div>
  );
}

export function DownloadsPage() {
  const { data, error } = useDownloads();
  const actions = useActions();
  const [query, setQuery] = useState('');
  const past = usePast(query.trim(), data);
  const confirm = useConfirm();
  const items = data ?? [];
  const { up, down } = group(items);
  const searchable = items.length + past.entries.length >= SEARCH_FROM || query !== '';
  const found = search(items, query.trim());
  const groups = group(found);
  const empty = data !== undefined && past.settled && !past.error && found.length + past.entries.length === 0;
  // While a search runs, or before the first answers, the rows change all at once.
  const still = data === undefined || past.waiting || query !== '' || !past.settled;
  const clear = async () => {
    if (await confirm({ title: t('past.clearQuestion'), text: t('past.clearText'), action: t('past.clear'), destructive: true })) past.clear();
  };
  return (
    <RowMotion still={still}>
      <h1 className="dl-heading">{t('downloads.title')}</h1>
      <div className="dl-tiles">
        <SpeedTile down={down} up={up} />
        <VpnTile />
      </div>
      <Reveal>
        {error && (
          <p className="dl-detail is-error" role="alert">
            {t('loadError', { error: error.message })}
          </p>
        )}
      </Reveal>
      <Reveal>
        {(actions.error ?? past.refused) && (
          <p className="dl-detail is-error" role="alert">
            {(actions.error ?? past.refused)!.message}
          </p>
        )}
      </Reveal>
      <Reveal>
        {past.error && !error && (
          <p className="dl-detail is-error" role="alert">
            {t('past.error', { error: past.error.message })}
          </p>
        )}
      </Reveal>
      {searchable && !past.waiting && (
        <input
          className="form-control"
          style={{ marginTop: '1.25rem' }}
          data-row="search"
          type="search"
          name="download"
          autoComplete="off"
          aria-label={t('search.label')}
          placeholder={t('search.label')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {empty && query !== '' && (
        <p className="dl-empty" role="status" data-row="none">
          {t('search.none', { query: query.trim() })}
        </p>
      )}
      {/* The past ones decide whether the search field shows, which would push the rows down. */}
      {groups.attention.length > 0 && !past.waiting && (
        <Section title={t('section.attention')}>
          <ul className="list-group-segmented">
            {groups.attention.map((item) => (
              <Failed key={item.id} item={item} actions={actions} />
            ))}
          </ul>
        </Section>
      )}
      {data && !past.waiting && groups.queue.length + past.entries.length > 0 && (
        <ul className="list-group-segmented dl-list">
          {groups.queue.map((item) => (
            <Item key={item.id} item={item} actions={actions} />
          ))}
          {past.entries.map((entry) => (
            <PastItem key={entry.id} entry={entry} onRemove={() => past.remove(entry.id)} />
          ))}
        </ul>
      )}
      {past.entries.length > 0 && (
        <div className="dl-actions dl-more" data-row="more">
          {past.more && (
            <button type="button" className="btn btn-outline-light" disabled={past.more.loading} onClick={past.more.load}>
              {t('past.more')}
            </button>
          )}
          {query === '' && (
            <button type="button" className="btn btn-outline-light" onClick={clear}>
              <Trash2 size={18} aria-hidden />
              {t('past.clear')}
            </button>
          )}
        </div>
      )}
      {empty && query === '' && <p className="dl-empty" data-row="empty">{t('empty')}</p>}
    </RowMotion>
  );
}
