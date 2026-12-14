import { useEffect, useRef, useState } from 'react';
import { WindowResizeGrips } from './WindowResizeGrips';
import { Copy, FolderOpen, Images, Inbox, Pin, Trash2, X } from 'lucide-react';
import { api, type ClipboardEntry } from '../bridge';
import { t } from '../core/i18n';
import { useApp } from '../store';

type Filter = 'all' | ClipboardEntry['kind'] | 'pinned';
const filters = { all:'全部',text:'文本',image:'图片',link:'链接',pinned:'已置顶' } as const;

function ClipboardImage({ id, enabled }: { id:string; enabled:boolean }) {
  const element=useRef<HTMLSpanElement>(null);
  const [preview,setPreview]=useState('');
  useEffect(()=>{
    if(!enabled||preview||!element.current)return;
    let active=true;
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      observer.disconnect();
      void api.clipboardPreview(id).then(value=>{if(active)setPreview(value);}).catch(()=>{});
    });
    observer.observe(element.current);
    return ()=>{active=false;observer.disconnect();};
  },[id,enabled,preview]);
  return <span className="clipboard-image" ref={element}>{preview&&<img alt={t('剪贴板图片')} src={preview} />}</span>;
}

export function ClipboardHistory({ popup=false, showRecordingControl=true, active: panelActive=true }: { popup?:boolean; showRecordingControl?:boolean; active?:boolean }) {
  const {state,notify,dispatch,isNative}=useApp();
  const config=state.settings.clipboardHistory;
  const enabled=config.enabled;
  const [query,setQuery]=useState('');
  const [loadedQuery,setLoadedQuery]=useState<string>();
  const [filter,setFilter]=useState<Filter>('all');
  const [entries,setEntries]=useState<ClipboardEntry[]>([]);
  const [selection,setSelection]=useState('');
  const [rev,setRev]=useState(0);
  const [failed,setFailed]=useState(false);
  const [loading,setLoading]=useState(true);
  const [confirmClear,setConfirmClear]=useState(false);
  const [sendingImages,setSendingImages]=useState(false);
  const search=useRef<HTMLInputElement>(null);
  const busy=useRef(false);
  const awaitingQuery=loadedQuery!==query.trim();
  const visible=(awaitingQuery?[]:entries).filter(entry=>filter==='all'||(filter==='pinned'?entry.pinned:entry.kind===filter))
    .sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.copiedAt-a.copiedAt);
  const selected=visible.find(entry=>entry.id===selection)??visible[0];

  const loaded = useRef<{query:string; rev:number} | null>(null);
  const visiblePanel = useRef(panelActive);
  useEffect(()=>{visiblePanel.current=panelActive;},[panelActive]);
  useEffect(()=>api.onClipboardHistory(()=>{
    loaded.current=null;
    if(visiblePanel.current)setRev(value=>value+1);
  }),[]);
  useEffect(()=>{
    if(!panelActive)return;
    if(loaded.current?.query===query.trim() && loaded.current.rev===rev)return;
    let active=true;
    const timer=setTimeout(()=>{
      void api.clipboardList(query.trim()).then(items=>{
        if(active){loaded.current={query:query.trim(),rev};setEntries(items);setFailed(false);setLoadedQuery(query.trim());}
      }).catch(()=>{if(active){loaded.current=null;setFailed(true);setLoadedQuery(query.trim());}}).finally(()=>{if(active)setLoading(false);});
    },query?150:0);
    return ()=>{active=false;clearTimeout(timer);};
  },[query,rev,panelActive]);
  useEffect(()=>{if(popup)search.current?.focus();},[popup]);

  async function act(action:()=>Promise<unknown>,done?:string) {
    if(busy.current)return;
    busy.current=true;
    try { await action(); if(done)notify(t(done)); }
    catch { notify(t('剪贴板操作失败')); }
    finally { busy.current=false; }
  }
  function restore(entry:ClipboardEntry,plain=false,paste=false) {
    void act(async()=>{
      const result=await api.clipboardRestore(entry.id,plain,paste);
      if(result==='copied')notify(t(paste?'已复制，请在目标窗口粘贴':'已复制到剪贴板'));
    });
  }
  function sendImages() {
    void act(async () => {
      setSendingImages(true);
      try {
        const { added, skipped, failed } = await api.clipboardStageImages();
        notify(failed ? t('已发送 {0} 张图片，{1} 张失败', added, failed)
          : added ? t('已发送 {0} 张图片到中转站', added)
          : t(skipped ? '全部图片已在中转站' : '剪贴板历史中没有图片'));
      } finally { setSendingImages(false); }
    });
  }
  return <section className={'clipboard-history'+(popup?' clipboard-popup':'')}
    onKeyDown={event=>{
      if(popup&&event.key==='Escape'){event.preventDefault();void api.closeSurface();return;}
      if(!selected||event.target instanceof HTMLSelectElement||event.target instanceof HTMLButtonElement)return;
      const index=visible.findIndex(entry=>entry.id===selected.id);
      if(event.key==='ArrowDown'||event.key==='ArrowUp'){
        event.preventDefault();
        const next=visible[Math.max(0,Math.min(visible.length-1,index+(event.key==='ArrowDown'?1:-1)))];
        setSelection(next.id);
        document.getElementById('clip-'+next.id)?.scrollIntoView({block:'nearest'});
      }else if(event.key==='Enter'){
        event.preventDefault();
        restore(selected,event.shiftKey,popup);
      }
    }}>
    {popup && <header className="clipboard-popup-title drag-region"><strong>{t('剪贴板历史')}</strong>
      <button className="icon-button" type="button" aria-label={t('关闭')} onClick={()=>void api.closeSurface()}><X size={16}/></button>
    </header>}
    {showRecordingControl && <div className="clipboard-recording">
      <span>{t('自动记录剪贴板')}</span>
      <button type="button" role="switch" aria-label={t('自动记录剪贴板')} aria-checked={enabled}
        className={'toggle'+(enabled?' on':'')} disabled={!isNative}
        onClick={()=>void dispatch({type:'settings.update',changes:{clipboardHistory:{...config,enabled:!enabled}}}).catch(()=>{})}>
        <span />
      </button>
    </div>}
    <div className="clipboard-toolbar">
      <input ref={search} type="search" aria-label={t('搜索剪贴板')} placeholder={t('搜索剪贴板')}
        value={query} onChange={event=>{setQuery(event.target.value);setSelection('');}} />
      <select aria-label={t('内容类型')} value={filter} onChange={event=>setFilter(event.target.value as Filter)}>
        {Object.entries(filters).map(([value,label])=><option key={value} value={value}>{t(label)}</option>)}
      </select>
      <button type="button" className="icon-button" aria-label={t('发送全部图片到中转站')} title={t('发送全部图片到中转站')}
        disabled={!isNative || sendingImages || confirmClear} aria-busy={sendingImages} onClick={sendImages}><Images size={15}/></button>
      <button type="button" className="icon-button" aria-label={t('清空剪贴板历史')} title={t('清空剪贴板历史')}
        onClick={()=>setConfirmClear(value=>!value)} aria-expanded={confirmClear}><Trash2 size={15}/></button>
    </div>
    {confirmClear && <div className="transfer-clear-confirm">
      <p>{t('清空包括置顶在内的全部历史？')}</p>
      <button className="button" type="button" onClick={()=>setConfirmClear(false)}>{t('取消')}</button>
      <button className="button danger" type="button" onClick={()=>void act(async()=>{await api.clipboardClear();setConfirmClear(false);})}>{t('确认清空')}</button>
    </div>}
    <div className="clipboard-entries">
      {failed ? <p role="status">{t('无法读取剪贴板历史')}</p>
        : loading || awaitingQuery ? <p role="status">{t('读取中…')}</p>
        : !visible.length ? <p role="status">{t(enabled?'没有匹配的剪贴板内容':'自动记录已关闭')}</p>
        : visible.map(entry=><div id={'clip-'+entry.id} className="clipboard-entry" data-context-row key={entry.id} data-selected={entry.id===selected?.id}>
          <button type="button" className="clipboard-entry-text" onFocus={()=>setSelection(entry.id)}
            onClick={()=>restore(entry)} onKeyDown={event=>{
              if(event.key==='Enter'&&popup){event.preventDefault();restore(entry,event.shiftKey,true);}
            }}>
            {entry.kind==='image'&&<ClipboardImage id={entry.id} enabled={panelActive}/>}
            <span><strong>{entry.kind==='image'?t('图片')+' '+entry.title:entry.title}</strong>
              <small>{entry.app} · {new Date(entry.copiedAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</small>
            </span>
          </button>
          <button type="button" data-context-action className="icon-button" title={t('复制')} aria-label={t('复制')} onClick={()=>restore(entry)}><Copy size={14}/></button>
          {isNative && entry.kind === 'image' && <button type="button" data-context-action className="icon-button"
            title={t('打开文件位置')} aria-label={t('打开文件位置')}
            onClick={() => void api.revealClipboardFile(entry.id).catch(() => notify(t('无法打开文件位置')))}>
            <FolderOpen size={14} />
          </button>}
          <button type="button" data-context-action className="icon-button" title={t('发送到中转站')} aria-label={t('发送到中转站')}
            onClick={()=>void act(()=>api.clipboardStage(entry.id),'已发送到中转站')}><Inbox size={14}/></button>
          <button type="button" data-context-action className="icon-button" title={t(entry.pinned?'取消置顶':'置顶')} aria-label={t(entry.pinned?'取消置顶':'置顶')}
            aria-pressed={entry.pinned} onClick={()=>void act(()=>api.clipboardPin(entry.id,!entry.pinned))}><Pin size={14}/></button>
          <button type="button" data-context-action className="icon-button" title={t('删除')} aria-label={t('删除')}
            onClick={()=>void act(()=>api.clipboardRemove(entry.id))}><Trash2 size={14}/></button>
        </div>)}
    </div>
    {popup && <small className="clipboard-hint">{t('回车粘贴 · Shift + 回车粘贴纯文本')}</small>}
    {popup && isNative && <WindowResizeGrips />}
  </section>;
}
