import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { Reveal } from '../../lib/Reveal';

const SETTINGS_KEY = ['settings'];
/** The server refuses more: sites start to block it. */
const PARALLEL = [1, 2, 3, 4, 5];

/** How many links download at once. */
export function DownloadsSection() {
  const client = useQueryClient();
  const settings = useQuery({ queryKey: SETTINGS_KEY, queryFn: api.settings });
  const save = useMutation({
    mutationFn: api.setSettings,
    // One at a time, so the last choice arrives last.
    scope: { id: 'settings' },
    onSettled: () => client.invalidateQueries({ queryKey: SETTINGS_KEY })
  });
  const parallel = save.isPending ? save.variables.parallel : settings.data?.parallel;
  return (
    <section className="appearance-group" aria-labelledby="downloads-title">
      <h2 id="downloads-title" className="appearance-group-title">
        {t('downloads.title')}
      </h2>
      <div className="dl-stack">
        {parallel !== undefined && (
          <fieldset className="dl-choice" style={{ marginTop: 0 }}>
            <legend>{t('parallel.title')}</legend>
            <div className="btn-group panel-choice">
              {PARALLEL.map((count) => (
                <label key={count} className={count === parallel ? 'btn btn-primary' : 'btn btn-outline-light'}>
                  <input type="radio" className="sr-only" name="parallel" checked={count === parallel} onChange={() => save.mutate({ parallel: count })} />
                  {count}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <p className="dl-note">{t('parallel.help')}</p>
        <Reveal>
          {save.error && (
            <p className="dl-note is-error" role="alert">
              {save.error.message}
            </p>
          )}
        </Reveal>
        <Reveal>
          {settings.error && (
            <p className="dl-note is-error" role="alert">
              {t('loadError', { error: settings.error.message })}
            </p>
          )}
        </Reveal>
      </div>
    </section>
  );
}
