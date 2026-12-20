import { Download, Plus, Settings } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';

import { AddSheet } from './features/downloads/AddSheet';
import { DownloadsPage, useDownloads } from './features/downloads/DownloadsPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { Viewer, viewable } from './features/viewer/Viewer';
import { t } from './lib/i18n';
import { navigate, useLocation, useOverlay } from './lib/navigation';

function NavLink({ path, current, label, text, children }: { path: string; current: boolean; label: string; text: string; children: React.ReactNode }) {
  const go = (event: MouseEvent) => {
    event.preventDefault();
    navigate(path);
  };
  return (
    <a className="dl-nav-link" href={path} aria-label={label} title={label} aria-current={current ? 'page' : undefined} onClick={go}>
      {children}
      <span className="dl-nav-label">{text}</span>
    </a>
  );
}

export function App() {
  const location = useLocation();
  // Its value is the link the panel opens with.
  const adding = useOverlay('add');
  const { data } = useDownloads();
  // Here and not in its row, which a search or a reload can take away.
  const { value: viewed, close: closeViewer } = useOverlay('viewer');
  const viewing = data?.find((item) => item.id === viewed && viewable(item).length > 0);
  // Removed on another device or by a cleanup.
  const gone = viewed !== null && data !== undefined && !viewing;
  useEffect(() => {
    if (gone) closeViewer();
  }, [gone, closeViewer]);
  const running = data?.filter((item) => item.status === 'running').length ?? 0;
  // The page the app opens on shows at once; a page the navbar opens rises into place.
  const page = location.pathname === '/settings' ? 'settings' : 'downloads';
  const [firstPage] = useState(page);
  const [moved, setMoved] = useState(false);
  if (!moved && page !== firstPage) setMoved(true);
  // The active fill sits under the current link; links differ in width once labels show.
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const bar = nav.current;
    if (!bar) return;
    const place = () => {
      const link = bar.querySelector<HTMLElement>('[aria-current="page"]');
      if (!link) return;
      bar.style.setProperty('--pill-x', `${link.offsetLeft}px`);
      bar.style.setProperty('--pill-width', `${link.offsetWidth}px`);
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(bar);
    return () => watch.disconnect();
  }, [page]);
  return (
    <>
      <main key={page} className={`dl-main${page === 'settings' ? ' is-form' : ''}${moved ? ' dl-page-in' : ''}`}>
        {page === 'settings' && <SettingsPage site={location.searchParams.get('site')} />}
        {page === 'downloads' && <DownloadsPage />}
      </main>
      <nav ref={nav} className="dl-nav" aria-label={t('nav.label')}>
        <span className="dl-nav-pill" aria-hidden />
        <NavLink path="/" current={page === 'downloads'} text={t('nav.downloads')} label={running > 0 ? t('nav.downloadsActive', { count: running }) : t('nav.downloads')}>
          <Download aria-hidden />
          {running > 0 && (
            <span className="dl-nav-count" aria-hidden>
              {running}
            </span>
          )}
        </NavLink>
        <NavLink path="/settings" current={page === 'settings'} text={t('nav.settings')} label={t('nav.settings')}>
          <Settings aria-hidden />
        </NavLink>
      </nav>
      <button type="button" className="search-lens" aria-label={t('downloads.add')} title={t('downloads.add')} onClick={() => adding.open('')}>
        <Plus aria-hidden />
      </button>
      {viewing && <Viewer item={viewing} onClose={closeViewer} />}
      {adding.value !== null && <AddSheet link={adding.value} onClose={adding.close} />}
    </>
  );
}
