import { FileAudio, FileVideo, Image, Link2, Magnet } from 'lucide-react';
import { useState } from 'react';

import { thumbnailUrl, type Download } from '../../lib/api';
import { t } from '../../lib/i18n';
import { useOverlay } from '../../lib/navigation';
import { viewable } from '../viewer/Viewer';
import { title } from './model';

export function KindIcon({ kind }: { kind: string | null }) {
  if (kind === 'torrent') return <Magnet aria-hidden />;
  if (kind === 'image') return <Image aria-hidden />;
  if (kind === 'audio') return <FileAudio aria-hidden />;
  return kind === null ? <Link2 aria-hidden /> : <FileVideo aria-hidden />;
}

/** The picture of a download. A finished one opens its files. */
export function Thumb({ item }: { item: Download }) {
  const [missing, setMissing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const { open } = useOverlay('viewer');
  const picture = (
    <>
      <KindIcon kind={item.torrent ? 'torrent' : item.status === 'queued' ? null : item.kind} />
      {item.status === 'done' && !missing && (
        <img
          src={thumbnailUrl(item.id)}
          alt=""
          loading="lazy"
          data-loaded={loaded || undefined}
          onLoad={() => setLoaded(true)}
          onError={() => setMissing(true)}
        />
      )}
    </>
  );
  if (viewable(item).length === 0) return <span className="dl-thumb">{picture}</span>;
  return (
    <button type="button" className="dl-thumb" aria-label={t('viewer.open', { name: title(item) })} onClick={() => open(item.id)}>
      {picture}
    </button>
  );
}
