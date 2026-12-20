import { ArrowLeft, ChevronLeft, ChevronRight, Download as SaveIcon, FileX2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { fileUrl, thumbnailUrl, type Download } from '../../lib/api';
import { t } from '../../lib/i18n';
import { afterwards, animate, LEAVE } from '../../lib/motion';
import { fileKind, title } from '../downloads/model';
import { useTouchOverlay } from './useTouchOverlay';

/** A file of a download, with its position, which is its address on the server. */
interface Shown {
  index: number;
  path: string;
}

/** The files of a download the viewer can try to open. */
export const viewable = (item: Download): Shown[] =>
  item.status === 'done' ? item.files.map(({ path }, index) => ({ index, path })).filter(({ path }) => fileKind(path) !== 'other') : [];

function Slide({ item, file, current }: { item: Download; file: Shown; current: boolean }) {
  const [broken, setBroken] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!current) video.current?.pause();
  }, [current]);
  const url = fileUrl(item.id, file.index);
  if (broken) {
    return (
      <div className="viewer-broken" role="alert">
        <FileX2 size={32} aria-hidden />
        <p>{t('viewer.broken')}</p>
        <a className="btn btn-primary" href={url} download>
          <SaveIcon size={18} aria-hidden />
          {t('action.save')}
        </a>
      </div>
    );
  }
  const shown = { src: `${url}?inline=true`, onError: () => setBroken(true) };
  const kind = fileKind(file.path);
  if (kind === 'image') return <img {...shown} alt={file.path} draggable={false} />;
  return (
    // Also for sound, over its cover. The browser's own controls: some browsers
    // show them on every video, over any that the page draws.
    <video {...shown} ref={video} controls playsInline autoPlay={current} preload="metadata" poster={kind === 'audio' ? thumbnailUrl(item.id) : undefined} />
  );
}

/** Shows the files of a finished download over the page, one at a time. They
 *  sit side by side in a strip that scrolls, so a swipe moves between them. */
export function Viewer({ item, onClose }: { item: Download; onClose: () => void }) {
  const files = viewable(item);
  const dialog = useRef<HTMLDialogElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const overlay = useTouchOverlay(at);
  const file = files[at];
  // Beside a player the buttons cover nothing, and a tap there is the player's.
  const fixed = file !== undefined && fileKind(file.path) !== 'image';

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  // Going back closes it at once: the browser moves the page by itself on a swipe.
  const leaving = useRef(false);
  const leave = () => {
    const panel = dialog.current;
    if (!panel || leaving.current) return;
    leaving.current = true;
    const frames = [
      { opacity: 1, transform: 'none' },
      { opacity: 0, transform: 'scale(0.95)' }
    ];
    afterwards(animate(panel, frames, { ...LEAVE, fill: 'forwards' }), () => panel.close());
  };

  // Turning the phone changes the width of a slide: the strip would stop between two.
  const latest = useRef(at);
  latest.current = at;
  useEffect(() => {
    const bar = strip.current;
    if (!bar) return;
    const watch = new ResizeObserver(() => bar.scrollTo({ left: latest.current * bar.clientWidth, behavior: 'instant' }));
    watch.observe(bar);
    return () => watch.disconnect();
  }, []);

  const go = (to: number) => {
    const bar = strip.current;
    if (!bar || to < 0 || to >= files.length) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    bar.scrollTo({ left: to * bar.clientWidth, behavior: still ? 'instant' : 'smooth' });
  };

  const onKey = (event: KeyboardEvent) => {
    // On a focused video the arrows go back and forward in it.
    if (event.target instanceof Element && event.target.closest('video')) return;
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step === undefined) return;
    // The browser would also scroll the strip when it has the focus.
    event.preventDefault();
    go(at + step);
  };

  // On the window: focus leaves the dialog when its button or slide goes away.
  const latestKey = useRef(onKey);
  latestKey.current = onKey;
  useEffect(() => {
    const listen = (event: KeyboardEvent) => latestKey.current(event);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  const name = title(item);
  return (
    <dialog
      ref={dialog}
      className="viewer"
      aria-label={name}
      onCancel={(event) => {
        event.preventDefault();
        leave();
      }}
      onClose={onClose}
    >
      <div
        className={`viewer-frame${overlay.active || fixed ? ' is-overlay-active' : ''}`}
        {...overlay.handlers}
      >
        <div
          ref={strip}
          className="viewer-strip"
          onScroll={({ currentTarget: bar }) => {
            if (bar.clientWidth > 0) setAt(Math.max(0, Math.min(files.length - 1, Math.round(bar.scrollLeft / bar.clientWidth))));
          }}
        >
          {files.map((shown, position) => (
            <div key={shown.index} className="viewer-slide" inert={position !== at}>
              {Math.abs(position - at) <= 1 && (
                <Slide item={item} file={shown} current={position === at} />
              )}
            </div>
          ))}
        </div>
        <div className="viewer-bar">
          <button type="button" className="viewer-btn" aria-label={t('viewer.close')} title={t('viewer.close')} onClick={leave}>
            <ArrowLeft aria-hidden />
          </button>
          <span className="viewer-title">{files.length > 1 ? t('viewer.position', { position: at + 1, count: files.length }) : name}</span>
          {file && (
            <a className="viewer-btn" href={fileUrl(item.id, file.index)} download aria-label={t('action.save')} title={t('action.save')}>
              <SaveIcon aria-hidden />
            </a>
          )}
        </div>
        {at > 0 && (
          <button type="button" className="viewer-btn viewer-arrow" aria-label={t('viewer.previous')} title={t('viewer.previous')} onClick={() => go(at - 1)}>
            <ChevronLeft aria-hidden />
          </button>
        )}
        {at < files.length - 1 && (
          <button type="button" className="viewer-btn viewer-arrow is-next" aria-label={t('viewer.next')} title={t('viewer.next')} onClick={() => go(at + 1)}>
            <ChevronRight aria-hidden />
          </button>
        )}
      </div>
    </dialog>
  );
}
