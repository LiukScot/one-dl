import { keepPreviousData, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { api, type Download, type HistoryEntry } from '../../lib/api';
import { bytes, when } from '../../lib/format';
import { t } from '../../lib/i18n';
import { useOverlay } from '../../lib/navigation';
import { Reveal, useHeightMotion } from '../../lib/Reveal';
import { isWebLink } from './links';
import { title } from './model';
import { KindIcon } from './Thumb';

const PAST_KEY = ['history'];
/** A pause in the typing, so a word is one request. */
const TYPING_MS = 250;

/** The downloads whose files a cleanup deleted, which match `query`. `items`
 *  is the list of the others: one that leaves it may have become past. */
export function usePast(query: string, items: Download[] | undefined) {
  const client = useQueryClient();
  const [search, setSearch] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query), TYPING_MS);
    return () => clearTimeout(timer);
  }, [query]);
  const pages = useInfiniteQuery({
    queryKey: [...PAST_KEY, search],
    queryFn: ({ pageParam }) => api.history(search, pageParam),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => (page.more ? page.entries.at(-1)?.id : undefined),
    placeholderData: keepPreviousData
  });
  const [answered, setAnswered] = useState(false);
  // Each new try is pending again; only the first one may hold the page back.
  if (!answered && (!pages.isPending || pages.failureCount > 0)) setAnswered(true);
  const refresh = () => client.invalidateQueries({ queryKey: PAST_KEY });

  const before = useRef<Download[]>(undefined);
  useEffect(() => {
    const left = before.current?.some((item) => item.status === 'done' && !items?.some(({ id }) => id === item.id));
    before.current = items;
    if (left) void client.invalidateQueries({ queryKey: PAST_KEY });
  }, [items, client]);

  const remove = useMutation({ mutationFn: api.removeHistory, onSettled: refresh });
  const clear = useMutation({ mutationFn: api.clearHistory, onSettled: refresh });
  return {
    entries: pages.data?.pages.flatMap((page) => page.entries) ?? [],
    /** The first answer, or the first refusal, has not come yet. */
    waiting: !answered,
    /** The entries answer `query`, not what was typed before it. */
    settled: search === query && !pages.isPlaceholderData && !pages.isPending,
    error: pages.error,
    more: pages.hasNextPage ? { load: () => void pages.fetchNextPage(), loading: pages.isFetching } : null,
    remove: remove.mutate,
    clear: clear.mutate,
    refused: remove.error ?? clear.error
  };
}

/** A download without its files: its link stays, to open or to download again. */
export function PastItem({ entry, onRemove }: { entry: HistoryEntry; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const { open: add } = useOverlay('add');
  const row = useHeightMotion<HTMLDivElement>(open);
  const site = entry.kind === 'torrent' ? t('torrent.label') : entry.site;
  return (
    <li className="list-group-item dl-past" data-row={`past-${entry.id}`}>
      <div ref={row} className={open ? 'dl-row dl-wrap' : 'dl-row'}>
        <span className="dl-thumb">
          <KindIcon kind={entry.kind} />
        </span>
        <button type="button" className="dl-text" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="dl-title block">{title(entry)}</span>
          <span className="dl-detail block">{[t('past.deleted'), when(entry.finished_at)].join(' · ')}</span>
          {open && <span className="dl-detail block">{[site, bytes(entry.size)].join(' · ')}</span>}
        </button>
        <button type="button" className="dl-icon-button" aria-label={t('past.again')} title={t('past.again')} onClick={() => add(entry.url)}>
          <RotateCcw aria-hidden />
        </button>
      </div>
      <Reveal>
        {open && (
          <div className="dl-actions">
            {isWebLink(entry.url) && (
              <a className="btn btn-outline-light" href={entry.url} target="_blank" rel="noreferrer">
                <ExternalLink size={18} aria-hidden />
                {t('past.open')}
              </a>
            )}
            <button type="button" className="btn btn-outline-light" onClick={onRemove}>
              <Trash2 size={18} aria-hidden />
              {t('past.remove')}
            </button>
          </div>
        )}
      </Reveal>
    </li>
  );
}
