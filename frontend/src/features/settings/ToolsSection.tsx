import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, Image, RefreshCw, SquarePlay } from 'lucide-react';

import { api, type Tools } from '../../lib/api';
import { when } from '../../lib/format';
import { t } from '../../lib/i18n';
import { Reveal } from '../../lib/Reveal';

const TOOLS_KEY = ['tools'];

function problem(tool: Tools['tools'][number]): string | null {
  if (tool.failure) return t(`tools.failure.${tool.failure}`);
  return tool.version === null ? t('tools.missing') : null;
}

function state({ checking, checked_at }: Tools): string {
  if (checking) return t('tools.checking');
  return checked_at === null ? t('tools.notChecked') : t('tools.checked', { when: when(checked_at) });
}

/** The versions of yt-dlp and gallery-dl in use, which the server updates by
 *  itself, and a button to check now. */
export function ToolsSection() {
  const client = useQueryClient();
  const tools = useQuery({
    queryKey: TOOLS_KEY,
    queryFn: api.tools,
    refetchInterval: (query) => (query.state.data?.checking ? 1000 : false)
  });
  const check = useMutation({ mutationFn: api.checkTools, onSuccess: (data) => client.setQueryData(TOOLS_KEY, data) });
  const failure = tools.error ?? check.error;
  return (
    <section className="appearance-group" aria-labelledby="tools-title">
      <h2 id="tools-title" className="appearance-group-title">
        {t('tools.title')}
      </h2>
      <div className="dl-stack">
        {tools.data && (
          <>
            <ul className="list-group-segmented dl-settings-list">
              {tools.data.tools.map((tool) => {
                const error = problem(tool);
                return (
                  <li key={tool.name} className="list-group-item">
                    <div className="dl-row">
                      <div className="dl-thumb">{tool.name === 'yt-dlp' ? <SquarePlay aria-hidden /> : <Image aria-hidden />}</div>
                      <div className="dl-text">
                        <div className="dl-title">{tool.name}</div>
                        <div className="dl-detail">{t(`tools.${tool.name}`)}</div>
                      </div>
                      {tool.version && <span className="dl-version">{tool.version}</span>}
                    </div>
                    <Reveal>
                      {error && (
                        <p className="dl-problem">
                          <CircleAlert size={18} aria-hidden />
                          {error}
                        </p>
                      )}
                    </Reveal>
                  </li>
                );
              })}
            </ul>
            <p className="dl-note" role="status">
              {state(tools.data)}
            </p>
            <div className="dl-actions">
              <button
                type="button"
                className="btn btn-outline-light"
                disabled={tools.data.checking || check.isPending}
                onClick={() => check.mutate()}
              >
                <RefreshCw size={18} aria-hidden />
                {t('tools.check')}
              </button>
            </div>
          </>
        )}
        <Reveal>
          {failure && (
            <p className="dl-note is-error" role="alert">
              {t('loadError', { error: failure.message })}
            </p>
          )}
        </Reveal>
      </div>
    </section>
  );
}
