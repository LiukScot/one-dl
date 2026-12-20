import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleAlert } from 'lucide-react';
import { useState } from 'react';

import { api, type Torrents, type TorrentSettings } from '../../lib/api';
import { fieldNumber } from '../../lib/format';
import { t, type Key } from '../../lib/i18n';
import { Reveal } from '../../lib/Reveal';
import { typedNumber } from '../downloads/model';
import { TORRENTS_KEY, useTorrents } from '../downloads/useTorrents';

const MEGABYTE = 1_000_000;
const SAVE_KEY = ['torrent-settings'];

/** A limit, saved when the field loses the focus or on Enter. */
function LimitRow({ name, help, value, onSave }: { name: Key; help: Key; value: number | null; onSave: (value: number | null) => void }) {
  // What the user is typing, null when the field shows the value in use.
  const [text, setText] = useState<string | null>(null);
  const typed = text === null ? value : typedNumber(text);
  const [checked, setChecked] = useState(false);
  const wrong = checked && typed === undefined;
  const save = () => {
    setChecked(true);
    if (typed === undefined) return;
    setText(null);
    if (typed !== value) onSave(typed);
  };
  return (
    <li className="list-group-item">
      <div className="dl-row dl-wrap">
        <div className="dl-text">
          <div className="dl-title">{t(name)}</div>
          <div className="dl-detail">{t(help)}</div>
        </div>
        <input
          className="form-control dl-field"
          inputMode="decimal"
          autoComplete="off"
          aria-label={t(name)}
          aria-invalid={wrong}
          placeholder={t('torrents.none')}
          value={text ?? (value === null ? '' : fieldNumber(value))}
          onChange={(event) => {
            setText(event.target.value);
            setChecked(false);
          }}
          onBlur={save}
          onKeyDown={(event) => event.key === 'Enter' && save()}
        />
      </div>
      <Reveal>
        {wrong && (
          <p className="dl-problem" role="alert">
            <CircleAlert size={18} aria-hidden />
            {t('torrents.notNumber', { text: text ?? '' })}
          </p>
        )}
      </Reveal>
    </li>
  );
}

/** When torrents ask, how long they seed and how fast they go. Each change is
 *  saved at once. */
export function TorrentsSection() {
  const client = useQueryClient();
  const torrents = useTorrents();
  const save = useMutation({
    mutationKey: SAVE_KEY,
    mutationFn: api.setTorrents,
    // One at a time: each request carries every setting, so the last must arrive last.
    scope: { id: 'torrent-settings' },
    // While another save waits, the server still has the values before it.
    onSettled: () => (client.isMutating({ mutationKey: SAVE_KEY }) === 1 ? client.invalidateQueries({ queryKey: TORRENTS_KEY }) : undefined)
  });
  const change = async (patch: Partial<TorrentSettings>) => {
    // An answer on its way would put the old values back.
    await client.cancelQueries({ queryKey: TORRENTS_KEY });
    const current = client.getQueryData<Torrents>(TORRENTS_KEY);
    if (!current) return;
    const settings = { ...current.settings, ...patch };
    client.setQueryData<Torrents>(TORRENTS_KEY, { ...current, settings });
    save.mutate(settings);
  };
  const speedLimit = (value: number | null) => (value === null ? null : Math.round(value * MEGABYTE));
  const inMegabytes = (value: number | null) => (value === null ? null : value / MEGABYTE);
  const { data } = torrents;
  return (
    <section className="appearance-group" aria-labelledby="torrents-title">
      <h2 id="torrents-title" className="appearance-group-title">
        {t('torrents.title')}
      </h2>
      <div className="dl-stack">
        {data && (
          <>
            <ul className="list-group-segmented dl-settings-list">
              <li className="list-group-item">
                <label className="dl-row dl-wrap">
                  <span className="dl-text">
                    <span className="dl-title block">{t('torrents.ask')}</span>
                    <span className="dl-detail block">{t('torrents.askHelp')}</span>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    className="form-check-input"
                    checked={data.settings.ask_without_vpn}
                    onChange={(event) => change({ ask_without_vpn: event.target.checked })}
                  />
                </label>
              </li>
              <LimitRow name="torrents.ratio" help="torrents.ratioHelp" value={data.settings.ratio} onSave={(ratio) => change({ ratio })} />
              <LimitRow
                name="torrents.days"
                help="torrents.daysHelp"
                value={data.settings.days}
                onSave={(days) => change({ days: days === null ? null : Math.round(days) })}
              />
              <LimitRow
                name="torrents.download"
                help="torrents.speedHelp"
                value={inMegabytes(data.settings.download_limit)}
                onSave={(limit) => change({ download_limit: speedLimit(limit) })}
              />
              <LimitRow
                name="torrents.upload"
                help="torrents.speedHelp"
                value={inMegabytes(data.settings.upload_limit)}
                onSave={(limit) => change({ upload_limit: speedLimit(limit) })}
              />
            </ul>
            <p className="dl-note">{t(data.reachable ? 'torrents.reachable' : 'torrents.notReachable', { port: data.port })}</p>
          </>
        )}
        <Reveal>
          {save.error && (
            <p className="dl-note is-error" role="alert">
              {save.error.message}
            </p>
          )}
        </Reveal>
        <Reveal>
          {torrents.error && (
            <p className="dl-note is-error" role="alert">
              {t('loadError', { error: torrents.error.message })}
            </p>
          )}
        </Reveal>
      </div>
    </section>
  );
}
