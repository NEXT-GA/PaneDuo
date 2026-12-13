import { ChevronDown, RefreshCw } from 'lucide-react';
import { useId, useState } from 'react';
import { useApp } from '../store';
import { t } from '../core/i18n';
import {
  countdown, dailyOverview, dayKey, localTimestamp, remainingPercent, tokens, windowLabel,
  type Provider, type UsageDay, type UsageReport, type UsageWindow,
} from '../core/agent-usage';
import { useAgentUsage } from './useAgentUsage';
import './agent-usage.css';

function TokenCount({ value, unit = false }: { value:number; unit?:boolean }) {
  const { amount, suffix } = tokens(value);
  return <span className="usage-count" title={value.toLocaleString() + ' tokens'}>
    <strong>{amount}</strong><span>{suffix}{unit && ' tokens'}</span>
  </span>;
}

function Trend({ values }: { values:number[] }) {
  const id = useId().replaceAll(':','');
  const top = values.at(-1) || 1;
  const points = values.map((v, i) => (4 + i * 112 / (values.length-1)) + ',' + (34 - v * 29 / top));
  return <svg className="usage-trend" viewBox="0 0 120 40" aria-label={t('今日累计用量')} role="img">
    <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop stopColor="currentColor" stopOpacity=".28" />
      <stop offset="1" stopColor="currentColor" stopOpacity="0" />
    </linearGradient></defs>
    <polygon points={points.join(' ') + ' 116,39 4,39'} fill={'url(#'+id+')'} />
    <polyline points={points.join(' ')} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    <circle cx="116" cy={top === values.at(-1) ? 5 : 34} r="3" fill="currentColor" />
  </svg>;
}

function Quota({ item, now, sharedLabel }: { item:UsageWindow; now:number; sharedLabel?:string }) {
  const expired = !!item.resetsAt && item.resetsAt <= now;
  const remaining = remainingPercent(item, now);
  const summary = remaining == null ? '—' : t('剩余 {0}%', remaining);
  const date = item.resetsAt ? localTimestamp(item.resetsAt) : '';
  const label = item.windowMinutes && item.label && item.label !== sharedLabel
    ? item.label + ' · ' + windowLabel(item) : windowLabel(item);
  return <div className="usage-limit" data-expired={expired}>
    <div className="usage-caption">
      <span title={label}>{label}</span>
      <strong>{summary}</strong>
    </div>
    <div className="usage-track" role={remaining == null ? undefined : 'meter'} aria-label={label}
      aria-valuetext={summary} aria-valuenow={remaining ?? undefined} aria-valuemin={0} aria-valuemax={100} data-low={remaining != null && remaining <= 10}>
      {remaining != null && <i style={{width:remaining+'%'}} />}
    </div>
    <span>{countdown(item.resetsAt, now)}</span>
    {item.resetsAt && <time dateTime={new Date(item.resetsAt).toISOString()} title={t('本地时间')+' · '+date}>
      {date}
    </time>}
  </div>;
}

function Breakdown({ day }: { day:UsageDay }) {
  const models = Object.entries(day.models).sort((a,b) => b[1]-a[1]);
  const metrics = [
    [t('非缓存输入'), day.input-day.cached], [t('输出'), day.output],
    [t('缓存读取'), day.cached], [t('其中推理'), day.reasoning],
  ] as const;
  return <div className="usage-details">
    {models.map(([model, count]) => <div className="usage-model" key={model}>
      <span title={model}>{model}</span><TokenCount value={count} />
      <div className="usage-track"><i style={{width:(count/Math.max(day.total,1)*100)+'%'}} /></div>
    </div>)}
    <dl>{metrics.map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd><TokenCount value={value} /></dd></div>)}
      <div><dt>{t('缓存命中')}</dt><dd>{day.input ? Math.round(day.cached*100/day.input)+'%' : '—'}</dd></div>
      <div><dt>{t('会话数')}</dt><dd>{day.sessions}</dd></div>
    </dl>
    {day.partial && <small>{t('部分记录无法统计')}</small>}
  </div>;
}

function ProviderUsage({ id, report, now }: { id:Provider; report?:UsageReport; now:number }) {
  const [open, setOpen] = useState(false);
  const name = id === 'codex' ? 'Codex' : 'Antigravity';
  const day = report?.today?.date === dayKey(now) ? report.today : undefined;
  const limits = report?.limits ?? [];
  const group = limits.length && limits.every(item => item.windowMinutes && item.label === limits[0].label)
    ? limits[0].label : undefined;
  const status = !report ? t('读取中…') : report.status === 'missing' ? t('未发现本地记录')
    : report.status === 'offline' ? t('未运行') : report.status === 'unavailable' ? t('暂时无法读取')
    : !limits.length ? t('暂无额度记录') : '';
  const detail = [group,report?.plan].filter(Boolean).join(' · ');
  const stamp = report?.asOf ? localTimestamp(report.asOf) : '';
  const stale = stamp && (report?.status !== 'ok' || now - report.asOf! > 3600_000);
  const expandable = !!day?.total;
  const heading = <>
    <span className="usage-provider-icon" aria-hidden="true" /><strong>{name}</strong>
    <span className="usage-plan" title={detail}>{detail}</span>
    {day && <TokenCount value={day.total} />}
    {!day && status && <small>{status}</small>}
    {expandable && <ChevronDown size={14} aria-hidden="true" />}
  </>;
  const updated = stamp && t('额度记录于 {0}', stamp);
  return <section className="usage-provider" aria-label={name} data-provider={id}>
    {expandable
      ? <button type="button" className="usage-name" title={updated || undefined} aria-expanded={open}
          onClick={() => setOpen(value=>!value)}>{heading}</button>
      : <div className="usage-name" title={updated || undefined}>{heading}</div>}
    {(stale || (day && status)) && <small className="usage-status">{[day && status, stale && updated].filter(Boolean).join(' · ')}</small>}
    {!!limits.length && <div className="usage-limits">
      {limits.map((item, i) => <Quota key={i} item={item} now={now} sharedLabel={group} />)}
    </div>}
    {open && expandable && <Breakdown day={day} />}
  </section>;
}

export function AgentUsage({ active, moving }: { active: boolean; moving?: 'source' | 'target' }) {
  const { isNative } = useApp();
  const { reports, now, busy, refresh } = useAgentUsage(active && isNative);
  const overview = dailyOverview(Object.values(reports), now);
  return <section className="desk-widget" data-widget="agentUsage" data-widget-moving={moving}>
    <header className="desk-widget-bar" aria-label={t('AI 用量')}> 
      <strong>{t('AI 用量')}</strong>
      <span>{t('今日')}</span>
      <button type="button" className="icon-button" aria-label={t('刷新用量')} title={t('刷新用量')}
        disabled={!isNative || !active || busy} onClick={refresh}>
        <RefreshCw size={13} className={busy ? 'spin' : undefined} />
      </button>
    </header>
    <div className="desk-widget-body agent-usage">
      <div className="usage-hero">
        {overview ? <><TokenCount value={overview.total} unit /><Trend values={overview.values} /></>
          : <small role="status">{!isNative ? t('请在桌面端查看用量') : busy ? t('正在读取本地用量…') : t('暂无今日用量记录')}</small>}
      </div>
      {isNative && <><ProviderUsage id="codex" report={reports.codex} now={now} />
        <ProviderUsage id="antigravity" report={reports.antigravity} now={now} /></>}
      {overview && <footer>
        <span>{overview.partial ? t('部分记录无法统计') : t('本地时间')}</span>
        <span>{t('今日 {0} 个会话',overview.sessions)}</span>
      </footer>}
    </div>
  </section>;
}
