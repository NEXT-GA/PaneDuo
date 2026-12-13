import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { dayKey, type Provider, type UsageReport } from '../core/agent-usage';

const inFlight: Partial<Record<Provider, Promise<UsageReport>>> = {};
function load(provider: Provider, refresh: boolean) {
  return inFlight[provider] ??= invoke<UsageReport>('agent_usage', {provider, refresh})
    .finally(() => { delete inFlight[provider]; });
}

export function useAgentUsage(active: boolean) {
  const [now, setNow] = useState(Date.now);
  const [reports, setReports] = useState<Partial<Record<Provider, UsageReport>>>({});
  const [busy, setBusy] = useState(false);
  const refresh = useRef(() => {});
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let lastDay = dayKey(Date.now());
    const next = {codex:0, antigravity:0};
    const reading = new Set<Provider>();
    function tick(force = false) {
      if (document.hidden || cancelled) return;
      const time = Date.now();
      setNow(time);
      const day = dayKey(time);
      if (lastDay !== day) {
        next.codex = next.antigravity = 0;
        lastDay = day;
      }
      for (const provider of ['codex','antigravity'] as const) {
        if (reading.has(provider) || (!force && time < next[provider])) continue;
        reading.add(provider);
        setBusy(true);
        void load(provider, force).then(report => {
          if (!cancelled) setReports(current => ({...current,[provider]:report}));
        }).catch(() => {
          if (!cancelled) setReports(current => ({...current,[provider]:{status:'unavailable', limits:[]}}));
        }).finally(() => {
          reading.delete(provider);
          const received = Date.now();
          next[provider] = dayKey(received) === day ? received + (provider === 'codex' ? 15000 : 60000) : 0;
          if (!cancelled && !reading.size) setBusy(false);
        });
      }
    }
    const visibility = () => {
      next.codex = next.antigravity = 0;
      tick();
    };
    refresh.current = () => tick(true);
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      refresh.current = () => {};
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [active]);
  return {reports, now, busy: active && busy, refresh: () => refresh.current()};
}
