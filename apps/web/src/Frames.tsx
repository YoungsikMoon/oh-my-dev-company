import { t as tr } from './i18n.ts';
import { useState } from 'react';
import { X, ZoomIn, ZoomOut } from 'lucide-react';
import { frameLabel, type Frame } from './skillRunFiles';
import './frames.css';

export function Frames({ frames, remove }: { frames: Frame[]; remove?: (index: number) => void }) {
  const [expanded, setExpanded] = useState<Frame>();
  if (!frames.length) return null;
  return (
    <div className="sr-frames">
      {frames.map((frame, index) => {
        const label = frameLabel(frame, index);
        return (
          <figure key={index} className={expanded === frame ? 'sr-enlarged' : undefined}>
            <button
              type="button"
              className="sr-zoom"
              aria-label={label + (expanded === frame ? tr('desk.minimize') : tr('chat.zoomIn'))}
              aria-expanded={expanded === frame}
              onClick={() => setExpanded(expanded === frame ? undefined : frame)}
            >
              <img src={frame.url} alt={label} />
              {expanded === frame ? <ZoomOut size={20} /> : <ZoomIn size={20} />}
            </button>
            <figcaption className="mg-line">
              {label}
              {remove && (
                <button
                  className="icon"
                  type="button"
                  aria-label={label + tr('desk.exclude')}
                  onClick={() => {
                    if (expanded === frame) setExpanded(undefined);
                    remove(index);
                  }}
                >
                  <X size={15} />
                </button>
              )}
            </figcaption>
          </figure>
        );
      })}
    </div>
  );
}
