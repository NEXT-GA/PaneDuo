import { useEffect, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { api, isNative, openNear } from '../bridge';
import { t } from '../core/i18n';
import { hexColor } from '../core/image-palette';

type RGB = [number, number, number];
const channels = [1, 3, 5];
const channelNames = ['R', 'G', 'B'];
const readRGB = (hex: string) => channels.map(offset => parseInt(hex.slice(offset, offset + 2), 16)) as RGB;
const unit = (value: number) => Math.max(0, Math.min(1, value));

function toHSV([r, g, b]: RGB, previousHue = 0) {
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  const hue = delta ? (max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta) * 60 : previousHue;
  return { h: (hue + 360) % 360, s: max ? delta / max : 0, v: max / 255 };
}

function fromHSV({ h, s, v }: ReturnType<typeof toHSV>): RGB {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [channel(5), channel(3), channel(1)];
}

export function ColorComparison({ original }: { original: string }) {
  const [adjusted, setAdjusted] = useState(() => hexColor(readRGB(original).map(value => Math.round(value * .65 + 255 * .35)) as RGB));
  const [preview, setPreview] = useState<string>();
  useEffect(() => api.onComparisonColor((source, hex) => {
    if (source === original) setAdjusted(hex);
  }), [original]);

  return <div className="color-picker-strip">
    <span role="img" aria-label={t('原色') + ' ' + original} title={t('原色') + ' ' + original} style={{ backgroundColor: original }} />
    <button type="button" title={t('调整对比色') + ' ' + adjusted} aria-label={t('调整对比色') + ' ' + adjusted}
      aria-haspopup="dialog" style={{ backgroundColor: adjusted }} onClick={event => {
        const card = event.currentTarget.closest<HTMLElement>('.screen-color-widget');
        if (isNative && card) void openNear('color-comparison', card, `${original}:${adjusted}`).catch(() => {});
        else setPreview(adjusted);
      }} />
    {preview && createPortal(<div className="color-comparison-preview">
      <ColorComparisonPanel original={original} initial={preview} onChange={setAdjusted} onClose={() => setPreview(undefined)} />
    </div>, document.body)}
  </div>;
}

export function ColorComparisonPanel({ original, initial, onChange, onClose }: {
  original: string; initial: string; onChange: (hex: string) => void; onClose: () => void;
}) {
  const [color, setColor] = useState(() => toHSV(readRGB(initial)));
  const rgb = fromHSV(color);
  const adjusted = hexColor(rgb);
  useEffect(() => { onChange(adjusted); }, [adjusted, onChange]);

  function updatePlane(event: PointerEvent<HTMLButtonElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    setColor(previous => ({ ...previous,
      s: unit((event.clientX - bounds.left) / bounds.width),
      v: unit(1 - (event.clientY - bounds.top) / bounds.height),
    }));
  }

  return <section className="color-comparison-dialog" role="dialog" aria-labelledby="color-comparison-title"
      onKeyDown={event => { if (event.key === 'Escape') onClose(); }}>
      <header><strong id="color-comparison-title">{t('调整对比色')}</strong>
        <button type="button" className="icon-button" aria-label={t('关闭')} onClick={onClose}><X size={16} /></button>
      </header>
      <div className="color-comparison-body">
        <button type="button" className="color-comparison-plane" aria-label={t('调节饱和度和明度')}
          style={{ backgroundColor: `hsl(${color.h} 100% 50%)` }}
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            updatePlane(event);
          }}
          onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) updatePlane(event); }}
          onKeyDown={event => {
            const { key } = event;
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return;
            event.preventDefault();
            const step = event.shiftKey ? .05 : .01;
            setColor(previous => ({ ...previous,
              s: unit(previous.s + (key === 'ArrowRight' ? step : key === 'ArrowLeft' ? -step : 0)),
              v: unit(previous.v + (key === 'ArrowUp' ? step : key === 'ArrowDown' ? -step : 0)),
            }));
          }}>
          <span style={{ left: `${color.s * 100}%`, top: `${(1 - color.v) * 100}%`, backgroundColor: adjusted }} />
        </button>
        <input className="color-comparison-hue" type="range" min={0} max={359} aria-label={t('色相')}
          value={Math.floor(color.h)} onChange={event => setColor({ ...color, h: Number(event.target.value) })} />
        <div className="color-comparison-rgb">
          {rgb.map((value, index) => <label key={channelNames[index]}>{channelNames[index]}
            <input type="number" min={0} max={255} step={1} value={value} onChange={event => {
              const next = [...rgb] as RGB;
              next[index] = Math.round(unit(Number(event.target.value) / 255) * 255);
              setColor(toHSV(next, color.h));
            }} />
          </label>)}
        </div>
        <div className="color-comparison-samples">
          {[[t('原色'), original], [t('对比色'), adjusted]].map(([label, hex]) => <div key={label}>
            <span style={{ backgroundColor: hex }} /><div>{label} <code>{hex}</code></div>
          </div>)}
        </div>
      </div>
    </section>;
}
