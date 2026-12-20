import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Cookie, Trash2, Upload } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';

import { api } from '../../lib/api';
import { useConfirm } from '../../lib/confirm';
import { date } from '../../lib/format';
import { t, tCount } from '../../lib/i18n';
import { Reveal } from '../../lib/Reveal';
import { findSites, lastUpdate } from './cookies';
import { DownloadsSection } from './DownloadsSection';
import { ToolsSection } from './ToolsSection';
import { TorrentsSection } from './TorrentsSection';

const COOKIES_KEY = ['cookies'];
/** Rows shown for a search; past this the user types more of the name. */
const SHOWN = 10;

/** Cookies imported from a cookies.txt file: how many sites, a search to
 *  check or remove one, and Delete all. `site` names the site a failed
 *  download needs, when the user came from its Add the cookie button. */
export function SettingsPage({ site }: { site: string | null }) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const picker = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(site ?? '');
  const cookies = useQuery({ queryKey: COOKIES_KEY, queryFn: api.cookies });
  const refresh = () => client.invalidateQueries({ queryKey: COOKIES_KEY });
  const upload = useMutation({ mutationFn: (file: File) => file.text().then(api.importCookies), onSettled: refresh });
  const remove = useMutation({ mutationFn: api.deleteCookie, onSettled: refresh });
  const clear = useMutation({ mutationFn: api.deleteAllCookies, onSettled: refresh });

  const deleteAll = async () => {
    const question = { title: t('confirm.deleteCookies'), text: t('confirm.deleteCookiesText'), action: t('cookies.deleteAll'), destructive: true };
    if (await confirm(question)) clear.mutate();
  };

  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) upload.mutate(file);
    event.target.value = '';
  };

  const sites = cookies.data ?? [];
  const updated = lastUpdate(sites);
  const found = findSites(
    sites.map((cookie) => cookie.domain),
    query
  );
  const savedAt = new Map(sites.map((cookie) => [cookie.domain, cookie.updated_at]));
  const failure = cookies.error ?? upload.error ?? remove.error ?? clear.error;
  return (
    <>
      <h1 className="dl-heading">{t('settings.title')}</h1>
      <section className="appearance-group" aria-labelledby="cookies-title">
        <h2 id="cookies-title" className="appearance-group-title">
          {t('cookies.title')}
        </h2>
        <div className="dl-stack">
          <p className="dl-note">{site ? t('cookies.helpSite', { site }) : t('cookies.help')}</p>
          {cookies.isSuccess && updated === null && <p className="dl-note">{t('cookies.none')}</p>}
          {updated !== null && (
            <>
              <ul className="list-group-segmented dl-settings-list">
                <li className="list-group-item">
                  <div className="dl-row">
                    <div className="dl-thumb">
                      <Cookie aria-hidden />
                    </div>
                    <div className="dl-text">
                      <div className="dl-title">{tCount('cookies.sites', sites.length)}</div>
                      <div className="dl-detail">{t('cookies.updated', { date: date(updated) })}</div>
                    </div>
                  </div>
                </li>
              </ul>
              <div className="dl-search">
                <input
                  className="form-control"
                  type="search"
                  name="cookie-site"
                  autoComplete="off"
                  aria-label={t('cookies.search')}
                  placeholder={t('cookies.search')}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query.trim() && found.length === 0 && (
                  <p className="dl-note">{t('cookies.noMatch', { query: query.trim() })}</p>
                )}
                {found.length > 0 && (
                  <ul className="list-group-segmented dl-settings-list">
                    {found.slice(0, SHOWN).map((domain) => (
                      <li key={domain} className="list-group-item">
                        <div className="dl-row">
                          <div className="dl-text">
                            <div className="dl-title">{domain}</div>
                            <div className="dl-detail">{t('cookies.saved', { date: date(savedAt.get(domain) ?? 0) })}</div>
                          </div>
                          <button
                            type="button"
                            className="dl-icon-button"
                            aria-label={t('cookies.remove', { domain })}
                            title={t('cookies.remove', { domain })}
                            onClick={() => remove.mutate(domain)}
                          >
                            <Trash2 aria-hidden />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {found.length > SHOWN && (
                  <p className="dl-note">{tCount('cookies.more', found.length - SHOWN)}</p>
                )}
              </div>
            </>
          )}
          <input ref={picker} type="file" accept=".txt,text/plain" hidden onChange={choose} />
          <div className="dl-actions">
            <button type="button" className="btn btn-primary" disabled={upload.isPending} onClick={() => picker.current?.click()}>
              <Upload size={18} aria-hidden />
              {t('cookies.upload')}
            </button>
            {updated !== null && (
              <button type="button" className="btn btn-outline-danger" disabled={clear.isPending} onClick={deleteAll}>
                <Trash2 size={18} aria-hidden />
                {t('cookies.deleteAll')}
              </button>
            )}
          </div>
          <Reveal>
            {upload.data && (
              <p className="dl-note" role="status">
                {tCount('cookies.imported', upload.data.length)}
              </p>
            )}
          </Reveal>
          <Reveal>
            {failure && (
              <p className="dl-note is-error" role="alert">
                {failure.message}
              </p>
            )}
          </Reveal>
        </div>
      </section>
      <DownloadsSection />
      <TorrentsSection />
      <ToolsSection />
    </>
  );
}
