import { resolveLanguage, setLanguage, t } from './core/i18n';
import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import type { AppState, Action, DisplayInfo } from './core/types';
import { api, isNative } from './bridge';
import { createInitialState } from './core/model';
interface Store { state: AppState; dispatch: (action: Action) => Promise<void>; displays: DisplayInfo[]; notify: (message: string) => void; isNative: boolean }
const Context = createContext<Store | null>(null);
export function AppProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(createInitialState);
  const [systemLanguage, setSystemLanguage] = useState(() => navigator.language);
  const language = resolveLanguage(state.settings.language, systemLanguage);
  setLanguage(language);
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('');
  const notify = useCallback((text: string) => setMessage(text), []);
  useEffect(() => {
    let alive = true;
    let updates = 0;
    const off = api.onState(next => { updates++; if (alive) setState(next); });
    let displayUpdates = 0;
    const offDisplays = api.onDisplays(next => { displayUpdates++; if (alive) setDisplays(next); });
    Promise.all([api.getState(), api.getDisplays(), api.appearance().catch(() => ({ language: navigator.language }))])
      .then(([next, screens, appearance]) => {
        if (!alive) return;
        if (updates === 0) setState(next);
        setSystemLanguage(appearance.language);
        if (displayUpdates === 0) setDisplays(screens);
        setReady(true);
      }).catch(error => { if (alive) { notify(t("读取数据失败：{0}", error.message)); setReady(true); } });
    return () => { alive = false; off(); offDisplays(); };
  }, [notify]);
  useEffect(() => { if (!message) return; const id = setTimeout(() => setMessage(''), 4800); return () => clearTimeout(id); }, [message]);
  const dispatch = useCallback(async (action: Action) => {
    try { await api.dispatch(action); }
    catch (error) { notify(t("保存失败：{0}", error instanceof Error ? error.message : '请重试')); throw error; }
  }, [notify]);
  useEffect(() => { document.documentElement.dataset.reducedMotion = String(state.settings.reduceMotion); }, [state.settings.reduceMotion]);
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  return <Context.Provider value={{ state, dispatch, displays, notify, isNative }}>{ready ? children : <div className="loading-screen"><span className="loading-orbit" />{t('正在整理你的工作空间…')}</div>}{message && <div className="toast" role="status">{message}<button onClick={() => setMessage('')} aria-label={t('关闭提示')}>×</button></div>}</Context.Provider>;
}
export function useApp() { const value = useContext(Context); if (!value) throw new Error('AppProvider is missing'); return value; }
