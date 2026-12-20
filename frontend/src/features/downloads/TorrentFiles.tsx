import { useMutation } from '@tanstack/react-query';
import { File, FileAudio, FileVideo, Image, ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { api, type Draft } from '../../lib/api';
import { bytes } from '../../lib/format';
import { t } from '../../lib/i18n';
import { Reveal } from '../../lib/Reveal';
import { ChoiceList } from './ChoiceList';
import { asksFirst, fileKind, type FileKind } from './model';
import { useTorrents } from './useTorrents';

const ICONS: Record<FileKind, typeof File> = { video: FileVideo, audio: FileAudio, image: Image, other: File };

export function VpnWarning() {
  return (
    <div className="dl-warning" role="alert">
      <ShieldAlert size={20} aria-hidden />
      <div>
        <strong>{t('torrent.warning.title')}</strong> {t('torrent.warning.text')}
      </div>
    </div>
  );
}

/** The files of a torrent the server has read: the user picks some and starts
 *  it. `consented` says the user already accepted to go without a VPN. */
export function TorrentFiles({
  draft,
  consented,
  incognito,
  onAdded,
  onCancel
}: {
  draft: Draft;
  consented: boolean;
  incognito: boolean;
  onAdded: () => Promise<void>;
  onCancel: () => void;
}) {
  const [chosen, setChosen] = useState(() => new Set(draft.files.map((file) => file.index)));
  const torrents = useTorrents();
  const warn = !consented && torrents.data !== undefined && asksFirst(torrents.data);
  const add = useMutation({
    mutationFn: () => api.addTorrent(draft.hash, [...chosen], consented || warn, incognito),
    onSuccess: onAdded
  });
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const size = bytes(draft.files.reduce((sum, file) => sum + (chosen.has(file.index) ? file.size : 0), 0));
  const error = add.error ?? torrents.error;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate();
  };

  return (
    <form onSubmit={submit}>
      <h2 id="add-title" ref={heading} tabIndex={-1} className="appearance-group-title dl-sheet-title" style={{ outline: 'none' }}>
        {draft.name} · {t('torrent.label')}
      </h2>
      <ChoiceList
        options={draft.files.map((file) => ({ id: file.index, Icon: ICONS[fileKind(file.path)], title: file.path, detail: bytes(file.size) }))}
        all="torrent.allFiles"
        chosen={chosen}
        onChange={setChosen}
      />
      {warn && <VpnWarning />}
      {torrents.data?.vpn === 'off' && (
        <p className="dl-note" style={{ marginTop: '0.875rem' }}>
          {t('torrent.vpnOff')}
        </p>
      )}
      <Reveal>
        {error && (
          <p className="dl-detail is-error" role="alert">
            {error.message}
          </p>
        )}
      </Reveal>
      <div className="dl-actions" style={{ justifyContent: 'flex-end', marginTop: '1rem' }}>
        <button type="button" className="btn btn-outline-light" onClick={onCancel}>
          {t('action.cancel')}
        </button>
        <button type="submit" className="btn btn-primary" disabled={!torrents.data || add.isPending || chosen.size === 0}>
          {t(warn ? 'torrent.downloadWithoutVpn' : 'torrent.download', { size })}
        </button>
      </div>
    </form>
  );
}
