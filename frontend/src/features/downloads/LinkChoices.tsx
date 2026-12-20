import { ChevronDown, ChevronUp } from 'lucide-react';
import { useState } from 'react';

import type { Choices } from '../../lib/api';
import { t } from '../../lib/i18n';
import { Reveal } from '../../lib/Reveal';
import { choicesLine } from './model';

const OPTIONS = {
  media: ['video', 'audio'],
  quality: ['best', '1080p', '720p', '480p'],
  video_format: ['original', 'mp4', 'mkv'],
  audio_format: ['original', 'm4a', 'mp3']
} as const satisfies { [Key in keyof Choices]?: readonly Choices[Key][] };

/** How the link is saved: one row with the choices, which opens to change
 *  them. `choices` is undefined until the server has said the last ones. */
export function LinkChoices({ choices, note, onChange }: { choices: Choices | undefined; note: string; onChange: (choices: Choices) => void }) {
  const [open, setOpen] = useState(false);

  const group = (key: keyof typeof OPTIONS, current: Choices) => (
    <fieldset className="dl-choice">
      <legend>{t(`choices.${key}`)}</legend>
      <div className="btn-group panel-choice">
        {OPTIONS[key].map((option) => (
          <label key={option} className={option === current[key] ? 'btn btn-primary' : 'btn btn-outline-light'}>
            <input
              type="radio"
              className="sr-only"
              name={key}
              checked={option === current[key]}
              onChange={() => onChange({ ...current, [key]: option })}
            />
            {t(`choices.${key}.${option}` as Parameters<typeof t>[0])}
          </label>
        ))}
      </div>
    </fieldset>
  );

  return (
    <>
      <button
        type="button"
        className="dl-row dl-wrap dl-choices"
        aria-expanded={open}
        disabled={!choices}
        onClick={() => {
          // iOS leaves the focus in the link field, whose keyboard would cover the choices.
          if (document.activeElement instanceof HTMLTextAreaElement) document.activeElement.blur();
          setOpen(!open);
        }}
      >
        <span className="dl-text">
          <span className="dl-title block">{choices ? choicesLine(choices) : t('choices.title')}</span>
          <span className="dl-detail block">{note}</span>
        </span>
        {open ? <ChevronUp size={20} aria-hidden /> : <ChevronDown size={20} aria-hidden />}
      </button>
      <Reveal>
        {open && choices && (
          <>
            {group('media', choices)}
            <Reveal>{choices.media === 'audio' && group('audio_format', choices)}</Reveal>
            <Reveal>
              {choices.media !== 'audio' && (
                <>
                  {group('quality', choices)}
                  {group('video_format', choices)}
                  <Reveal>
                    {choices.quality === 'best' && choices.video_format === 'mp4' && <p className="dl-detail dl-choice-note">{t('choices.mp4Best')}</p>}
                  </Reveal>
                  <label className="dl-row dl-wrap dl-choice">
                    <span className="dl-text">
                      <span className="dl-title block">{t('choices.subtitles')}</span>
                      <span className="dl-detail block">{t('choices.subtitlesHelp')}</span>
                    </span>
                    <input
                      type="checkbox"
                      role="switch"
                      className="form-check-input"
                      checked={choices.subtitles}
                      onChange={() => onChange({ ...choices, subtitles: !choices.subtitles })}
                    />
                  </label>
                </>
              )}
            </Reveal>
          </>
        )}
      </Reveal>
    </>
  );
}
