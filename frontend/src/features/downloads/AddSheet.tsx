import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, ListVideo } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type AnimationEvent, type CSSProperties, type DragEvent, type FormEvent } from 'react';

import { api, ApiError, NEEDS_CONSENT, type Choices, type NewLink } from '../../lib/api';
import { t, tCount } from '../../lib/i18n';
import { useKeyboardRoom } from '../../lib/keyboardRoom';
import { Reveal } from '../../lib/Reveal';
import { DOWNLOADS_KEY } from './DownloadsPage';
import { LinkChoices } from './LinkChoices';
import { isMagnet, isWebLink, LINK_LIMIT, playlistLink, typedLinks } from './links';
import { PlaylistVideos } from './PlaylistVideos';
import { TorrentFiles, VpnWarning } from './TorrentFiles';

const CHOICES_KEY = ['choices'];

/** A magnet link or a .torrent file, to read before choosing its files. */
interface Source {
  torrent: string | File;
  consented: boolean;
}

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');

/** The lines the field grows to before it scrolls. */
const FIELD_LINES = 5;

/** Why these links cannot be added, or null. */
function problem(links: string[]): string | null {
  if (links.length > LINK_LIMIT) return t('add.tooMany', { limit: LINK_LIMIT, count: links.length });
  if (links.some(isMagnet)) return t('add.magnetAlone');
  const wrong = links.find((link) => !isWebLink(link));
  if (wrong !== undefined) return t('add.badLink', { link: wrong.slice(0, 80) });
  // Added like this, a playlist would download whole.
  const list = links.find((link) => playlistLink(link) === 'whole');
  return list === undefined ? null : t('add.playlistAlone', { link: list.slice(0, 80) });
}

/** The panel the corner + button opens, for links, a playlist, a magnet or a
 *  .torrent file. Escape or a tap outside closes it. It rises from the bottom
 *  and sinks back before `onClose` unmounts it. `link` is already in the
 *  field. */
export function AddSheet({ link = '', onClose }: { link?: string; onClose: () => void }) {
  const [text, setText] = useState(link);
  const [incognito, setIncognito] = useState(false);
  const links = typedLinks(text);
  const url = links[0] ?? '';
  const many = links.length > 1;
  const playlist = many ? null : playlistLink(url);
  const magnet = !many && isMagnet(url);
  const [closing, setClosing] = useState(false);
  const close = useCallback(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) onClose();
    else setClosing(true);
  }, [onClose]);
  const touch = window.matchMedia('(pointer: coarse)').matches;
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  // The page re-renders on every poll; the Escape handler reads the newest close without refocusing the field.
  const latestClose = useRef(close);
  latestClose.current = close;
  // A press that starts in the panel and ends on the backdrop (selecting the link) is not a tap outside.
  const pressedOutside = useRef(false);
  const client = useQueryClient();
  const added = async () => {
    await client.invalidateQueries({ queryKey: DOWNLOADS_KEY });
    close();
  };
  const last = useQuery({ queryKey: CHOICES_KEY, queryFn: api.choices });
  const [changed, setChanged] = useState<Choices>();
  const choices = changed ?? last.data;
  const add = useMutation({
    mutationFn: (sent: NewLink[]) => api.add(sent, choices, incognito),
    onSuccess: () => {
      if (choices) client.setQueryData(CHOICES_KEY, choices);
      return added();
    }
  });
  // Closing the panel ends the search for people who share the magnet, and the reading of a playlist.
  const reading = useRef<AbortController>(null);
  const list = useMutation({
    mutationFn: (link: string) => {
      reading.current?.abort();
      reading.current = new AbortController();
      return api.readPlaylist(link, reading.current.signal);
    },
    // The address looked like a playlist and is not one.
    onSuccess: (found, link) => {
      if (found.entries.length === 0 && !closing) add.mutate([{ url: link }]);
    }
  });
  const videos = list.data && list.data.entries.length > 0 ? list.data : null;
  const [refused, setRefused] = useState<string | null>(null);
  const read = useMutation({
    mutationFn: ({ torrent, consented }: Source) => {
      reading.current?.abort();
      reading.current = new AbortController();
      const { signal } = reading.current;
      return typeof torrent === 'string' ? api.readMagnet(torrent.trim(), consented, signal) : api.readTorrentFile(torrent, signal);
    }
  });
  const asks = read.error instanceof ApiError && read.error.status === NEEDS_CONSENT;
  const error = refused ?? (add.error ?? list.error ?? (asks ? null : read.error))?.message;
  const pending = add.isPending || read.isPending || list.isPending;
  const keyboard = useKeyboardRoom();

  useEffect(() => {
    field.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') latestClose.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      reading.current?.abort();
    };
  }, []);

  const closed = (event: AnimationEvent) => {
    if (event.animationName === 'dl-sheet-out') onClose();
  };

  const forget = () => {
    setRefused(null);
    add.reset();
    list.reset();
    read.reset();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending || links.length === 0) return;
    forget();
    if (magnet) read.mutate({ torrent: url, consented: asks });
    else if (playlist === 'whole') list.mutate(url);
    else {
      const refusal = problem(links);
      if (refusal) setRefused(refusal);
      else add.mutate(links.map((link) => ({ url: link })));
    }
  };

  const readFile = (file: File | undefined) => {
    if (!file || pending) return;
    forget();
    read.mutate({ torrent: file, consented: false });
  };
  // A dragged link is left to the browser, which writes it in the field.
  const drop = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (!read.data && !videos) readFile(event.dataTransfer.files[0]);
  };

  return (
    <div
      className="dl-sheet-backdrop"
      data-closing={closing || undefined}
      style={
        keyboard
          ? ({ '--keyboard-inset': `${keyboard.inset}px`, '--panel-room': `${keyboard.visible}px`, '--panel-safe-bottom': '0px' } as CSSProperties)
          : undefined
      }
      onPointerDown={(event) => {
        pressedOutside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => pressedOutside.current && event.target === event.currentTarget && close()}
      onDragOver={(event) => hasFiles(event) && event.preventDefault()}
      onDrop={drop}
    >
      <div className="dl-sheet" role="dialog" aria-modal="true" aria-labelledby="add-title" onAnimationEnd={closed}>
        {read.data ? (
          <div className="dl-fade">
            <TorrentFiles draft={read.data} consented={read.variables.consented} incognito={incognito} onAdded={added} onCancel={close} />
          </div>
        ) : videos ? (
          <div className="dl-fade">
            <PlaylistVideos playlist={videos} pending={add.isPending} error={add.error} onAdd={add.mutate} onCancel={close} />
          </div>
        ) : (
          <form onSubmit={submit}>
            <h2 id="add-title" className="appearance-group-title">
              {t('add.title')}
            </h2>
            <label className="sr-only" htmlFor="add-url">
              {t('add.label')}
            </label>
            <textarea
              id="add-url"
              ref={field}
              className="form-control dl-links"
              rows={Math.min(Math.max(text.split('\n').length, 1), FIELD_LINES)}
              wrap="off"
              inputMode="url"
              enterKeyHint={touch ? 'enter' : 'go'}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder={t('add.placeholder')}
              value={text}
              disabled={read.isPending || list.isPending}
              // A touch keyboard has no Shift+Enter: there Enter starts a line and only the button sends.
              onKeyDown={(event) => {
                if (touch || event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }}
              onChange={(event) => {
                setText(event.target.value);
                setRefused(null);
                // The consent was asked for the link that was there before.
                if (asks) read.reset();
              }}
              required
            />
            <Reveal>
              {playlist === 'inside' && (
                <button
                  type="button"
                  className="dl-row dl-wrap dl-choices"
                  disabled={pending}
                  onClick={() => {
                    forget();
                    list.mutate(url);
                  }}
                >
                  <span className="dl-text">
                    <span className="dl-title block">{t('playlist.choose')}</span>
                    <span className="dl-detail block">{t('playlist.inside')}</span>
                  </span>
                  <ListVideo size={20} aria-hidden />
                </button>
              )}
            </Reveal>
            <Reveal>
              {!magnet && (
                <LinkChoices
                  choices={choices}
                  note={last.error && !choices ? t('loadError', { error: last.error.message }) : t(changed ? 'choices.kept' : 'choices.same')}
                  onChange={setChanged}
                />
              )}
            </Reveal>
            <label className="dl-row dl-wrap dl-choice">
              <span className="dl-text">
                <span className="dl-title block">{t('incognito.title')}</span>
                <span className="dl-detail block">{t('incognito.help')}</span>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="form-check-input"
                name="incognito"
                checked={incognito}
                onChange={() => setIncognito(!incognito)}
              />
            </label>
            <Reveal>
              {read.isPending && typeof read.variables.torrent === 'string' && (
                <p className="dl-note" role="status" style={{ marginTop: '0.875rem' }}>
                  {t('torrent.reading')}
                </p>
              )}
            </Reveal>
            <Reveal>
              {list.isPending && (
                <p className="dl-note" role="status" style={{ marginTop: '0.875rem' }}>
                  {t('playlist.reading')}
                </p>
              )}
            </Reveal>
            <Reveal>
              {asks && <VpnWarning />}
            </Reveal>
            <Reveal>
              {error && (
                <p className="dl-detail is-error" role="alert">
                  {error}
                </p>
              )}
            </Reveal>
            {/* No `accept`: iOS greys out the files whose extension it does not know. */}
            <input
              ref={picker}
              type="file"
              hidden
              onChange={(event) => {
                readFile(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
            <div className="dl-actions" style={{ marginTop: '1rem' }}>
              {!asks && (
                <button type="button" className="btn btn-outline-light" disabled={pending} onClick={() => picker.current?.click()}>
                  <FileUp size={18} aria-hidden />
                  {t('torrent.file')}
                </button>
              )}
              <div className="dl-actions" style={{ marginTop: 0, marginLeft: 'auto' }}>
                <button type="button" className="btn btn-outline-light" onClick={close}>
                  {t('action.cancel')}
                </button>
                <button type="submit" className="btn btn-primary" disabled={pending || links.length === 0}>
                  {many ? tCount('add.many', links.length) : t(asks ? 'torrent.continue' : playlist === 'whole' ? 'playlist.show' : 'add.submit')}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
