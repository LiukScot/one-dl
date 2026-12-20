import { CircleStop, Download as SaveIcon, Infinity as NoLimit, RotateCcw, SlidersHorizontal, Trash2, Upload } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import { fileUrl, type Download, type SeedingChange, type Torrent } from '../../lib/api';
import { useConfirm } from '../../lib/confirm';
import { bytes, duration, ratio } from '../../lib/format';
import { t } from '../../lib/i18n';
import { Reveal } from '../../lib/Reveal';
import { limitReached, typedNumber, vpnQuestion } from './model';
import { useAsksFirst } from './useTorrents';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

const limited = (value: string, limit: string | null) => (limit === null ? value : t('seeding.of', { value, limit }));

/** What a finished torrent gave back, and the buttons that end or extend it. */
export function SeedingDetails({
  item,
  torrent,
  onChange,
  onRemove
}: {
  item: Download;
  torrent: Torrent;
  onChange: (change: SeedingChange) => void;
  onRemove: () => void;
}) {
  const confirm = useConfirm();
  const [own, setOwn] = useState<string | null>(null);
  const { stopped } = torrent;
  // Its files are gone: nothing can start it again.
  const canSeed = stopped !== 'files';
  const withoutVpn = useAsksFirst() && stopped === 'vpn';
  const byLimit = stopped === 'ratio' || stopped === 'time';
  // The limits in Settings can be higher now than when they stopped it.
  const canRestart = canSeed && stopped !== null && !(byLimit && limitReached(torrent));
  // A new limit restarts a torrent the old one stopped.
  const limit = (change: SeedingChange) => onChange(byLimit ? { ...change, active: true } : change);
  const typed = own === null ? null : typedNumber(own);

  const saveOwn = (event: FormEvent) => {
    event.preventDefault();
    if (!typed) return;
    limit({ limit: 'own', ratio: typed });
    setOwn(null);
  };
  const again = async () => {
    if (!withoutVpn) onChange({ active: true });
    else if (await confirm(vpnQuestion(t('seeding.againWithoutVpn')))) onChange({ active: true, without_vpn: true });
  };

  return (
    <div>
      <dl className="dl-stats">
        <Stat label={t('seeding.ratio')} value={limited(ratio(torrent.ratio), torrent.ratio_limit === null ? null : ratio(torrent.ratio_limit))} />
        <Stat label={t('seeding.uploaded')} value={bytes(torrent.uploaded)} />
        <Stat
          label={t('seeding.time')}
          value={limited(duration(torrent.seeding_seconds), torrent.seconds_limit === null ? null : duration(torrent.seconds_limit))}
        />
        <Stat label={t('seeding.peers')} value={t('seeding.connected', { count: torrent.peers })} />
      </dl>
      <div className="dl-actions">
        {!stopped && (
          <button type="button" className="btn btn-outline-light" onClick={() => onChange({ active: false })}>
            <CircleStop size={18} aria-hidden />
            {t('seeding.stop')}
          </button>
        )}
        {canRestart && (
          <button type="button" className="btn btn-outline-light" onClick={again}>
            <Upload size={18} aria-hidden />
            {t(withoutVpn ? 'seeding.againWithoutVpn' : 'seeding.again')}
          </button>
        )}
        {canSeed && !withoutVpn && (
          <>
            {torrent.limit !== 'settings' && (
              <button type="button" className="btn btn-outline-light" onClick={() => limit({ limit: 'settings' })}>
                <RotateCcw size={18} aria-hidden />
                {t('seeding.usual')}
              </button>
            )}
            {torrent.limit !== 'none' && (
              <button type="button" className="btn btn-outline-light" onClick={() => limit({ limit: 'none' })}>
                <NoLimit size={18} aria-hidden />
                {t('seeding.noLimit')}
              </button>
            )}
            <button type="button" className="btn btn-outline-light" aria-expanded={own !== null} onClick={() => setOwn(own === null ? '' : null)}>
              <SlidersHorizontal size={18} aria-hidden />
              {t('seeding.ownRatio')}
            </button>
          </>
        )}
        {item.files.length === 1 && stopped !== 'files' && (
          <a className="btn btn-outline-light" href={fileUrl(item.id, 0)} download>
            <SaveIcon size={18} aria-hidden />
            {t('action.save')}
          </a>
        )}
        <button type="button" className="btn btn-outline-light" onClick={onRemove}>
          <Trash2 size={18} aria-hidden />
          {t('action.removeFiles')}
        </button>
      </div>
      <Reveal>
        {own !== null && (
          <form className="dl-own-ratio" onSubmit={saveOwn}>
            <label htmlFor={`ratio-${item.id}`}>{t('seeding.ownLabel')}</label>
            <input
              id={`ratio-${item.id}`}
              className="form-control dl-field"
              inputMode="decimal"
              autoComplete="off"
              autoFocus
              value={own}
              onChange={(event) => setOwn(event.target.value)}
            />
            <button type="submit" className="btn btn-primary" disabled={!typed}>
              {t('seeding.set')}
            </button>
          </form>
        )}
      </Reveal>
    </div>
  );
}
