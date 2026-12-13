import { Download } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { api } from '../bridge';
import { t } from '../core/i18n';
import type { PaletteExportFormat } from '../core/palette-export';
import { useApp } from '../store';

const formats: readonly [PaletteExportFormat, string][] = [
  ['css', '复制 CSS 变量'],
  ['tailwind3', '复制 Tailwind v3'],
  ['tailwind4', '复制 Tailwind v4'],
  ['ase', '导出 Adobe ASE'],
  ['illustrator', '发送到 Illustrator 色板'],
];

export function PaletteExportButton({ colors, name, label, disabled }: {
  colors: string[]; name?: string; label: string; disabled?: boolean;
}) {
  const { isNative, notify } = useApp();
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);

  function position(button: HTMLButtonElement) {
    if (!menu.current) return;
    const anchor = button.getBoundingClientRect();
    const gap = 6;
    const width = Math.min(228, window.innerWidth - gap * 2);
    const below = window.innerHeight - anchor.bottom - gap * 2;
    const above = anchor.top - gap * 2;
    const opensBelow = below >= 176 || below >= above;
    Object.assign(menu.current.style, {
      width: width + 'px',
      left: Math.max(gap, Math.min(anchor.right - width, window.innerWidth - width - gap)) + 'px',
      maxHeight: (opensBelow ? below : above) + 'px',
      top: opensBelow ? (anchor.bottom + gap) + 'px' : 'auto',
      bottom: opensBelow ? 'auto' : (window.innerHeight - anchor.top + gap) + 'px',
    });
  }

  async function run(format: PaletteExportFormat) {
    menu.current?.hidePopover();
    setBusy(true);
    try {
      const message = await api.exportColorPalette(colors, format, name);
      if (message) notify(message);
    } catch (error) {
      const label = format !== 'illustrator' ? '无法导出色卡'
        : String(error).includes('ILLUSTRATOR_UNAVAILABLE') ? '无法连接 Illustrator' : '无法将色卡发送到 Illustrator';
      notify(t(label));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" className="button palette-export-button" aria-label={label} title={label}
      popoverTarget={id} disabled={disabled || !isNative || busy || !colors.length}
      onClick={event => position(event.currentTarget)}><Download size={15} />{t('导出')}</button>
    <div id={id} ref={menu} popover="auto" className="palette-export-popover" role="group" aria-label={label}>
      {formats.map(([value, text]) => <button type="button" key={value} onClick={() => void run(value)}>{t(text)}</button>)}
    </div>
  </>;
}
