import { currentLanguage, t } from './i18n';

export type Provider = 'codex' | 'antigravity';
export interface UsageWindow {
  label?: string;
  windowMinutes?: number | null;
  usedPercent: number | null;
  resetsAt: number | null;
}
export interface UsageDay {
  date: string;
  total: number;
  input: number;
  cached: number;
  output: number;
  reasoning: number;
  sessions: number;
  models: Record<string, number>;
  buckets: number[];
  partial: boolean;
}
export interface UsageReport {
  status: 'ok' | 'missing' | 'offline' | 'unavailable';
  limits: UsageWindow[];
  asOf?: number;
  plan?: string;
  today?: UsageDay;
}

const pad = (n: number) => String(n).padStart(2, '0');
export function dayKey(timestamp: number) {
  const d = new Date(timestamp);
  return [d.getFullYear(), pad(d.getMonth()+1), pad(d.getDate())].join('-');
}

export function localTimestamp(timestamp: number) {
  const d = new Date(timestamp);
  return dayKey(timestamp) + ' ' + [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join(':');
}

export function countdown(at: number | null, now: number) {
  if (!at || !Number.isFinite(at)) return t('未提供重置时间');
  if (now >= at) return t('等待额度更新');
  const seconds = Math.ceil((at-now)/1000);
  if (seconds < 60) return t('{0} 秒后重置', seconds);
  const hours = Math.floor(seconds/3600);
  const minutes = Math.floor(seconds/60)%60;
  if (hours >= 24) return t('{0} 天 {1} 小时后重置', Math.floor(hours/24), hours%24);
  if (hours) return t('{0} 小时 {1} 分后重置', hours, minutes);
  return t('{0} 分 {1} 秒后重置', minutes, seconds%60);
}

export function remainingPercent({usedPercent, resetsAt}: UsageWindow, now:number) {
  if (usedPercent == null || !Number.isFinite(usedPercent) || (resetsAt != null && resetsAt <= now)) return null;
  return Number(Math.max(0, Math.min(100, 100 - usedPercent)).toFixed(1));
}

export function windowLabel({windowMinutes: minutes, label}: UsageWindow) {
  if (!minutes) return label || t('额度');
  if (minutes === 10080) return t('每周');
  if (minutes === 1440) return t('每日');
  return minutes % 60 === 0 ? t('{0} 小时', minutes / 60) : t('{0} 分钟', minutes);
}

export function tokens(value: number) {
  const en = currentLanguage() === 'en';
  const [divisor, suffix] = en
    ? value >= 1e9 ? [1e9,'B'] : value >= 1e6 ? [1e6,'M'] : value >= 1e3 ? [1e3,'K'] : [1,'']
    : value >= 1e8 ? [1e8,'亿'] : value >= 1e4 ? [1e4,'万'] : [1,''];
  const count = value / divisor;
  return { amount:count.toLocaleString('en-US', {maximumFractionDigits:count < 10 ? 2 : count < 100 ? 1 : 0}), suffix };
}

// The chart is cumulative, but the underlying data uses 15-minute increments.
// Do not draw into future intervals or carry yesterday's total past midnight.
export function dailyOverview(reports: (UsageReport | undefined)[], now: number) {
  const d = new Date(now);
  const day = dayKey(now);
  const days = reports.flatMap(report => report?.today?.date === day ? [report.today] : []);
  if (!days.length) return null;
  const values = [0];
  let cumulative = 0;
  for (let i = 0; i <= d.getHours()*4 + Math.floor(d.getMinutes()/15); ++i) {
    cumulative += days.reduce((sum, entry) => sum + (entry.buckets[i] || 0), 0);
    values.push(cumulative);
  }
  return {
    total: days.reduce((sum, entry) => sum + entry.total, 0),
    sessions: days.reduce((sum, entry) => sum + entry.sessions, 0),
    partial: days.some(entry => entry.partial),
    values,
  };
}
