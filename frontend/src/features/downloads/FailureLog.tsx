import { useQuery } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import { useRef, useState } from 'react';

import { api, type Download } from '../../lib/api';
import { t } from '../../lib/i18n';
import { Reveal } from '../../lib/Reveal';

/** Copies what `element` shows. Browsers give `navigator.clipboard` only to
 *  an https page; on the others the old command copies the selection. */
async function copy(element: HTMLElement): Promise<boolean> {
  if (navigator.clipboard) {
    const refused = await navigator.clipboard.writeText(element.textContent).then(
      () => false,
      () => true
    );
    if (!refused) return true;
  }
  window.getSelection()?.selectAllChildren(element);
  return document.execCommand('copy');
}

/** What the program wrote before a download failed. */
export function FailureLog({ item }: { item: Download }) {
  // The time tells the log of one failure from that of the next.
  const { data, error } = useQuery({ queryKey: ['log', item.id, item.finished_at], queryFn: () => api.log(item.id) });
  const text = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState<boolean>();
  return (
    <Reveal>
      {error ? (
        <p className="dl-note is-error" role="alert">
          {error.message}
        </p>
      ) : (
        data && (
          <>
            <p className="dl-note">{t('log.help')}</p>
            <pre ref={text} className="dl-log" tabIndex={0} aria-label={t('action.details')}>
              {data.log}
            </pre>
            <div className="dl-actions">
              <button type="button" className="btn btn-outline-light" onClick={async () => text.current && setCopied(await copy(text.current))}>
                <Copy size={18} aria-hidden />
                {t('log.copy')}
              </button>
              <p className="dl-note dl-copied" role="status">
                {copied !== undefined && t(copied ? 'log.copied' : 'log.notCopied')}
              </p>
            </div>
          </>
        )
      )}
    </Reveal>
  );
}
