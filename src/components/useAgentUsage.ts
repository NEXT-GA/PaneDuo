import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { dayKey, type Provider, type UsageReport } from '../core/agent-usage';
import { WidgetSnapshot } from '../core/widget-snapshot';

const providers = ['codex','antigravity'] as const;
const samples = {
  codex: new WidgetSnapshot<UsageReport>(15_000),
  antigravity: new WidgetSnapshot<UsageReport>(60_000),
};
let sampleDay = dayKey(Date.now());

export function useAgentUsage(active: boolean) {
  const [now, setNow] = useState(Date.now);
  const [reports, setReports] = useState<Partial<Record<Provider, UsageReport>>>({});
  const [busy, setBusy] = useState(false);
  const refresh = useRef(() => {});
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const reading = new Map<Provider, Promise<UsageReport>>();
    function tick(refresh = false) {
      if (document.hidden || cancelled) return;
      const time = Date.now();
      setNow(time);
      const day = dayKey(time);
      if (sampleDay !== day) {
        for (const provider of providers) samples[provider].invalidate();
        sampleDay = day;
        reading.clear();
        setReports({});
      }
      for (const provider of providers) {
        if (reading.has(provider)) continue;
        const sample = samples[provider];
        const task = sample.read(() => invoke<UsageReport>('agent_usage', {provider, refresh})
          .catch(():UsageReport => ({status:'unavailable', limits:[]})), refresh);
        if (!task) continue;
        reading.set(provider,task);
        setBusy(true);
        void task.then(report => {
          if (cancelled || reading.get(provider) !== task) return;
          reading.delete(provider);
          setReports(current => ({...current,[provider]:report}));
          if (!reading.size) setBusy(false);
        });
      }
    }
    const resume = () => {
      if (document.hidden) return;
      setReports({codex:samples.codex.current?.value, antigravity:samples.antigravity.current?.value});
      setBusy(reading.size > 0);
      tick();
    };
    refresh.current = () => tick(true);
    resume();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', resume);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      refresh.current = () => {};
      document.removeEventListener('visibilitychange', resume);
    };
  }, [active]);
  return {reports, now, busy: active && busy, refresh: () => refresh.current()};
}
