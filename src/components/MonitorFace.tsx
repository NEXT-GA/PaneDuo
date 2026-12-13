import type { ReactNode } from 'react';

export function MonitorFace({ number, children, stand = false }: {
  number: number; children?: ReactNode; stand?: boolean;
}) {
  return <>
    <span className="prefs-monitor-face" aria-hidden="true">
      <span className="prefs-monitor-glass">
        <strong>{number}</strong>
        {children && <span className="prefs-monitor-labels">{children}</span>}
      </span>
    </span>
    {stand && <span className="prefs-monitor-stand" aria-hidden="true" />}
  </>;
}
