// 预览舞台：多窗格并排查看模型产物（HTML / 开发服务器 / 视频 / 外部地址），每个窗格独立设备、缩放与 F12 面板。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Columns2, FolderTree, Grid2x2, MonitorPlay, Plus, Rows2, Square, Server, StopCircle, Link2, Link2Off } from 'lucide-react';
import type { PreviewSession } from '../../shared/types';
import { del, get, post } from '../api';
import { useWb } from '../state';
import { go, useLocal, useRoute } from '../lib/router';
import { cls, isVideo } from '../lib/format';
import { Badge, Btn, Empty, IconBtn, Seg, Select } from '../ui/kit';
import { toast } from '../ui/toast';
import { resolveArtifact } from '../components/artifact';
import { useNamer } from '../components/common';
import { Pane, type PaneSrc, type PaneState } from '../stage/Pane';
import { OpenDialog } from '../stage/OpenDialog';
import { ProcOutput } from '../stage/DevTools';
import { StageTabMenu } from '../stage/StageTabMenu';
import { ArtifactTree } from '../stage/ArtifactTree';
import { hasHumanScore, stageRunLookup, type StageScoreTransition, type StageSidebar } from '../stage/runScoring';
import { workspaceForRun } from '../../shared/artifact-selection';

type Layout = '1' | 'cols' | 'rows' | 'grid';
const newId = () => Math.random().toString(36).slice(2, 9);

export default function Stage({ sidebar }: { sidebar: StageSidebar }) {
  const wb = useWb();
  const route = useRoute();
  const nm = useNamer();
  const [panes, setPanes] = useLocal<PaneState[]>('stage.panes', []);
  const [layout, setLayout] = useLocal<Layout>('stage.layout', 'cols');
  const [sync, setSync] = useLocal('stage.sync', false);
  const [focus, setFocus] = useState<string | null>(null);
  const [swappedId, setSwappedId] = useState<string | null>(null);
  const swappedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(swappedTimer.current), []);
  const [openDlg, setOpenDlg] = useState(false);
  const [showProcs, setShowProcs] = useState(false);
  const [treeVisited, setTreeVisited] = useState(false);
  useEffect(() => { if (sidebar.treeOpen) setTreeVisited(true); }, [sidebar.treeOpen]);
  const handled = useRef('');
  const opening = useRef(new Set<string>());
  const [tabMenu, setTabMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const activeId = panes.some((p) => p.id === focus) ? focus : panes[0]?.id;
  const paneList = useRef(panes);
  paneList.current = panes;
  const changePanes = (change: (current: PaneState[]) => PaneState[]) => {
    const next = change(paneList.current);
    paneList.current = next;
    setPanes(next);
  };
  const matchRun = useMemo(() => stageRunLookup(wb.store, wb.session.root), [wb.store, wb.session.root]);
  const liveRef = useRef({ wb, nm, sync, focus, matchRun });
  liveRef.current = { wb, nm, sync, focus, matchRun };

  const addPane = (p: Omit<PaneState, 'id' | 'device' | 'zoom' | 'rotate' | 'devtools'> & Partial<PaneState>, replaceFocused = false) => {
    const existing = !replaceFocused && paneList.current.find(({ src }) => src.type === 'session' ? p.src.type === 'session' && p.src.sid === src.sid : p.src.type === 'video' && p.src.path === src.path);
    if (existing) {
      if (p.artifactRef && p.artifactRef !== existing.artifactRef) update(existing.id, { artifactRef: p.artifactRef });
      setFocus(existing.id);
      return;
    }
    const base = paneList.current.find((x) => x.id === focus) || paneList.current[0];
    const np: PaneState = { id: newId(), device: sync && base ? base.device : 'fill', zoom: 'fit', rotate: false, devtools: false, ...p };
    changePanes((current) => replaceFocused && base
      ? current.map((x) => x.id === base.id ? { ...np, device: x.device, zoom: x.zoom, devtools: x.devtools } : x)
      : [...current, np]);
    setFocus(np.id);
  };
  const openSession = (s: PreviewSession, replace = false, artifactRef?: string) => addPane({ src: { type: 'session', sid: s.id }, artifactRef }, replace);

  // 深链：?session= / ?path= / ?url= / ?open=ws:<ref>,run:<id>
  useEffect(() => {
    const key = route.query.toString();
    if (!key) { handled.current = ''; return; }
    if (!wb.store || handled.current === key) return;
    handled.current = key;
    const q = route.query;
    const hash = location.hash;
    const id = q.get('score');
    if (id) sidebar.openScore(id);
    void (async () => {
      try {
        if (q.get('session')) openSession(wb.previews.find((p) => p.id === q.get('session')) || (await get<PreviewSession>(`/api/preview/${q.get('session')}`)));
        if (q.get('path')) {
          const p = q.get('path')!;
          if (isVideo(p)) addPane({ src: { type: 'video', path: p, label: p.split('/').pop()! } });
          else openSession(await post<PreviewSession>('/api/preview', { path: p }));
        }
        if (q.get('url')) openSession(await post<PreviewSession>('/api/preview', { url: q.get('url') }));
        if (q.get('ref')) await openRef('ws:' + q.get('ref'));
        if (q.get('open')) {
          const list = q.get('open')!.split(',').filter(Boolean);
          if (list.length > 1) setLayout(list.length > 2 ? 'grid' : 'cols');
          for (const x of list) await openRef(x);
        }
      } catch (e: any) { toast.error(e.message); }
      if (location.hash === hash) go('stage', [], undefined, true);
    })();
  }, [route.query.toString(), wb.store]); // eslint-disable-line

  async function openRef(x: string) {
    const store = wb.store;
    if (!store || opening.current.has(x)) return;
    const current = paneList.current.find((pane) => pane.artifactRef === x && (pane.src.type === 'video' || wb.previews.some((session) => pane.src.type === 'session' && session.id === pane.src.sid)));
    if (current) { setFocus(current.id); return; }
    const ws = x.startsWith('ws:') ? store.workspaces.find((w) => w.ref === x.slice(3)) : undefined;
    const run = x.startsWith('run:') ? store.runs.find((r) => r.run_id === x.slice(4)) : ws?.grader_run_id ? store.runs.find((r) => r.run_id === ws.grader_run_id) : undefined;
    const label = ws ? nm.ref(ws.ref) : run ? nm.run(run) : x;
    const a = resolveArtifact(ws || (run ? workspaceForRun(run, store.workspaces) : undefined), run, label);
    if (a.kind === 'video') addPane({ src: { type: 'video', path: a.path, label }, artifactRef: x });
    else if (a.kind === 'static') {
      opening.current.add(x);
      try {
        const s = await post<PreviewSession>('/api/preview', a.body);
        wb.upsertPreview(s);
        openSession(s, false, x);
      } finally { opening.current.delete(x); }
    } else toast.warn(`${label}：${a.reason}`);
  }
  const openRefAction = useRef(openRef);
  openRefAction.current = openRef;
  const openFromTree = useCallback((ref: string) => void openRefAction.current(ref).catch((error) => toast.error(error.message)), []);

  const transitionScorePane = useCallback(async ({ fromRunId, toRunId }: StageScoreTransition) => {
    const paneRunId = (p: PaneState): string | undefined => {
      const { wb: curWb, matchRun: curMatch } = liveRef.current;
      const src = p.src;
      const session = src.type === 'session' ? curWb.previews.find((s) => s.id === src.sid) : undefined;
      const proc = session?.kind === 'proxy' ? curWb.procs.find((process) => process.id === session.proc_id || process.session_id === session.id) : undefined;
      const path = src.type === 'video' ? src.path : session?.kind === 'static' && session.root ? `${session.root}/${session.entry || ''}` : proc?.cwd;
      const match = src.type === 'video' || (session && session.kind !== 'url')
        ? curMatch(p.artifactRef, path)
        : p.artifactRef
          ? curMatch(p.artifactRef, undefined)
          : undefined;
      return match?.run?.run_id;
    };

    const { wb: curWb, nm: curNm } = liveRef.current;
    const store = curWb.store;
    if (!store) return;

    const toRun = store.runs.find((r) => r.run_id === toRunId);
    const toWs = toRun ? workspaceForRun(toRun, store.workspaces) : undefined;
    const artifactRef = toWs ? `ws:${toWs.ref}` : `run:${toRunId}`;
    const label = toWs ? curNm.ref(toWs.ref) : toRun ? curNm.run(toRun) : toRunId;

    const initialOldIds = new Set(paneList.current.filter((p) => paneRunId(p) === fromRunId).map((p) => p.id));
    const alreadyOpen = paneList.current.find((p) => !initialOldIds.has(p.id) && (p.artifactRef === artifactRef || paneRunId(p) === toRunId));

    let nextSrc: PaneSrc | null = null;
    if (!alreadyOpen && toRun) {
      const a = resolveArtifact(toWs, toRun, label);
      if (a.kind === 'video') {
        nextSrc = { type: 'video', path: a.path, label };
      } else if (a.kind === 'static') {
        try {
          const s = await post<PreviewSession>('/api/preview', a.body);
          liveRef.current.wb.upsertPreview(s);
          nextSrc = { type: 'session', sid: s.id };
        } catch (e: any) {
          toast.error(`${label} 预览打开失败：${e?.message || e}`);
        }
      } else {
        toast.warn(`${label}：${a.reason}`);
      }
    }

    const oldPanes = paneList.current.filter((p) => paneRunId(p) === fromRunId);
    const oldIds = new Set(oldPanes.map((p) => p.id));
    const liveExisting = paneList.current.find((p) => !oldIds.has(p.id) && (
      p.artifactRef === artifactRef
      || paneRunId(p) === toRunId
      || (nextSrc?.type === 'session' && p.src.type === 'session' && p.src.sid === nextSrc.sid)
      || (nextSrc?.type === 'video' && p.src.type === 'video' && p.src.path === nextSrc.path)
    ));

    let nextFocusId: string | null = null;
    let freshPaneId: string | null = null;

    if (liveExisting) {
      changePanes((current) => current.filter((p) => !oldIds.has(p.id)));
      nextFocusId = liveExisting.id;
    } else if (nextSrc) {
      const firstOldIdx = paneList.current.findIndex((p) => oldIds.has(p.id));
      const oldTemplate = firstOldIdx >= 0 ? paneList.current[firstOldIdx] : undefined;
      const fallbackBase = paneList.current.find((x) => x.id === liveRef.current.focus) || paneList.current[0];
      const np: PaneState = {
        id: newId(),
        src: nextSrc,
        artifactRef,
        device: oldTemplate ? oldTemplate.device : liveRef.current.sync && fallbackBase ? fallbackBase.device : 'fill',
        zoom: oldTemplate ? oldTemplate.zoom : 'fit',
        rotate: oldTemplate ? oldTemplate.rotate : false,
        devtools: oldTemplate ? oldTemplate.devtools : false,
        ...(oldTemplate?.custom ? { custom: oldTemplate.custom } : {}),
      };
      changePanes((current) => {
        if (firstOldIdx < 0) return [...current.filter((p) => !oldIds.has(p.id)), np];
        const out: PaneState[] = [];
        let inserted = false;
        for (const p of current) {
          if (oldIds.has(p.id)) {
            if (!inserted) { out.push(np); inserted = true; }
          } else out.push(p);
        }
        if (!inserted) out.push(np);
        return out;
      });
      nextFocusId = np.id;
      freshPaneId = np.id;
    } else if (oldIds.size) {
      changePanes((current) => current.filter((p) => !oldIds.has(p.id)));
    }

    if (nextFocusId) setFocus(nextFocusId);
    if (freshPaneId) {
      clearTimeout(swappedTimer.current);
      setSwappedId(freshPaneId);
      swappedTimer.current = window.setTimeout(() => setSwappedId(null), 320);
    }

    // 仅回收已被关闭且无其他窗格引用的后端 static 预览会话，防止连评数十项后触及端口上限
    if (oldPanes.length) {
      const remainingSids = new Set(paneList.current.flatMap((p) => (p.src.type === 'session' ? [p.src.sid] : [])));
      const closedStaticSids = new Set<string>();
      for (const op of oldPanes) {
        if (op.src.type !== 'session') continue;
        const sid = op.src.sid;
        if (remainingSids.has(sid)) continue;
        const sess = liveRef.current.wb.previews.find((s) => s.id === sid);
        if (sess?.kind === 'static') closedStaticSids.add(sess.id);
      }
      for (const sid of closedStaticSids) {
        void del(`/api/preview/${encodeURIComponent(sid)}`).then(() => liveRef.current.wb.removePreview(sid), () => {});
      }
    }
  }, []);

  useEffect(() => {
    sidebar.registerScoreTransition(transitionScorePane);
    return () => sidebar.registerScoreTransition(null);
  }, [sidebar.registerScoreTransition, transitionScorePane]);

  const update = (id: string, patch: Partial<PaneState>) => changePanes((ps) => ps.map((p) => {
    if (p.id === id) return { ...p, ...patch };
    if (sync && (patch.device || patch.zoom || patch.rotate !== undefined || patch.custom)) {
      const { device, zoom, rotate, custom } = patch;
      return { ...p, ...(device ? { device } : {}), ...(zoom ? { zoom } : {}), ...(rotate !== undefined ? { rotate } : {}), ...(custom ? { custom } : {}) };
    }
    return p;
  }));
  const close = (id: string) => changePanes((ps) => ps.filter((p) => p.id !== id));
  // 窗格被 memo：回调经 ref 调到最新实现（update 依赖 sync 等最新状态）
  const act = useRef({ update, close, setFocus, openScore: sidebar.openScore });
  act.current = { update, close, setFocus, openScore: sidebar.openScore };
  // 清理引用了已关闭会话的窗格：保留，显示“已关闭”，由用户关闭

  const running = wb.procs.filter((p) => p.status === 'running');
  const visible = panes.slice(0, 4);
  if (activeId && !visible.some((p) => p.id === activeId)) visible[visible.length - 1] = panes.find((p) => p.id === activeId)!;
  const shown = layout === '1' ? panes.filter((p) => p.id === activeId).slice(0, 1) : visible;
  const paneLabel = (p: PaneState) => p.src.type === 'video' ? p.src.label : wb.previews.find((s) => p.src.type === 'session' && s.id === p.src.sid)?.label || '已关闭';
  const unusedSessions = wb.previews.filter((s) => !panes.some((p) => p.src.type === 'session' && p.src.sid === s.id));

  return (
    <div className="stage">
      <div className="stage-bar">
        <Btn tone="primary" size="sm" icon={<Plus size={14} />} onClick={() => setOpenDlg(true)}>打开产物</Btn>
        <Seg size="xs" label="布局" value={layout} onChange={setLayout} options={[
          { value: '1', label: <Square size={13} />, title: '单窗格' },
          { value: 'cols', label: <Columns2 size={13} />, title: '左右并排' },
          { value: 'rows', label: <Rows2 size={13} />, title: '上下并排' },
          { value: 'grid', label: <Grid2x2 size={13} />, title: '2×2 网格' },
        ]} />
        <IconBtn label="运行产物" active={sidebar.treeOpen} aria-controls="stage-artifact-panel" onClick={sidebar.toggleTree}><FolderTree size={16} /></IconBtn>
        <IconBtn label={sync ? '设备/缩放同步：开（改一个窗格，全部跟随）' : '设备/缩放同步：关'} active={sync} onClick={() => setSync(!sync)}>{sync ? <Link2 size={15} /> : <Link2Off size={15} />}</IconBtn>
        <div className="stage-tabs">
          {panes.map((p) => {
            const s = p.src.type === 'session' ? wb.previews.find((x) => x.id === (p.src as { sid: string }).sid) : undefined;
            const label = p.src.type === 'video' ? p.src.label : s?.label || '已关闭';
            return <button key={p.id} id={"stage-tab-" + p.id} className={cls('stage-tab', activeId === p.id && 'on')} onClick={() => setFocus(p.id)} onContextMenu={(e) => { e.preventDefault(); setFocus(p.id); setTabMenu({ id: p.id, x: e.clientX, y: e.clientY }); }}
              onKeyDown={(e) => { if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); setTabMenu({ id: p.id, x: r.left, y: r.bottom }); } }} title={label}>{p.src.type === 'video' ? '▶ ' : ''}<span className="ellipsis">{label}</span>{s && s.counts.error > 0 && <span className="err-badge">{s.counts.error}</span>}</button>;
          })}
        </div>
        <div className="grow" />
        {unusedSessions.length > 0 && (
          <Select size="sm" value="" onChange={(id) => { const s = wb.previews.find((x) => x.id === id); if (s) openSession(s); }} label="已打开的预览会话" placeholder={`会话（${wb.previews.length}）`} place="bottom-end"
            options={unusedSessions.map((s) => ({ value: s.id, label: s.label, desc: s.kind === 'proxy' ? '开发服务器' : s.kind === 'url' ? '外部地址' : '静态' }))} />
        )}
        {!sidebar.scoreId && wb.store?.runs.some(hasHumanScore) && (
          <Select size="sm" value="" onChange={sidebar.openScore} label="打开评分面板" placeholder="评分面板" place="bottom-end" searchable
            options={wb.store.runs.filter(hasHumanScore).map((r) => ({ value: r.run_id, label: `${r.tkey} · ${nm.model(r.vendor, r.model)} · r${r.run_index ?? '?'}`, desc: r.score?.pending.length ? `待评 ${r.score.pending.length}` : '已完成' }))} />
        )}
        <Btn size="sm" tone={showProcs ? 'primary' : 'default'} icon={<Server size={14} />} onClick={() => setShowProcs(!showProcs)}>开发服务器{running.length ? ` · ${running.length}` : ''}</Btn>
      </div>
      {showProcs && <ProcsPanel onOpen={(s) => openSession(s)} />}
      {!panes.length ? (
        <div className="stage-empty">
          <Empty icon={<MonitorPlay size={34} />} title="预览舞台" action={<Btn tone="primary" icon={<Plus size={15} />} onClick={() => setOpenDlg(true)}>打开产物</Btn>}>
            <p>在同一个地方查看所有模型产出：完整 HTML（含本地资源与脚本）、模型的开发服务器（含热更新）、视频、外部地址。</p>
            <ul className="feature-list">
              <li>设备预设、横竖屏、缩放 / 适应、全屏，最多 4 个窗格并排对比</li>
              <li>类 F12 面板：控制台（执行 JS）、网络、帧率与内存；报错同时供 CLI 读取</li>
              <li>{wb.session.desktop ? '桌面版：原生 Chromium 内核、真实 DevTools、移动端 UA / 触摸模拟、截图' : '需要原生 DevTools 与移动端 UA 模拟时，使用桌面版（Bench Workbench.exe）'}</li>
            </ul>
          </Empty>
        </div>
      ) : (
        <div className={cls('stage-grid', `lay-${layout}`, `n-${shown.length}`)}>
          {shown.map((p) => {
            const src = p.src;
            const session = src.type === 'session' ? wb.previews.find((s) => s.id === src.sid) : undefined;
            const proc = session?.kind === 'proxy' ? wb.procs.find((process) => process.id === session.proc_id || process.session_id === session.id) : undefined;
            const path = src.type === 'video' ? src.path : session?.kind === 'static' && session.root ? `${session.root}/${session.entry || ''}` : proc?.cwd;
            const match = src.type === 'video' || (session && session.kind !== 'url') ? matchRun(p.artifactRef, path) : undefined;
            const scoreId = hasHumanScore(match?.run) ? match?.run?.run_id : undefined;
            const scoreUnavailable = match && !scoreId ? match.run?.score ? '这次运行没有可用的人工评分项' : '运行尚无评分结果，暂不可人工评分' : undefined;
            return <Pane key={p.id} pane={p} session={session} focused={activeId === p.id} swapped={swappedId === p.id} scoreId={scoreId} scoring={!!scoreId && scoreId === sidebar.scoreId}
              scoreUnavailable={scoreUnavailable} onScore={(id) => { act.current.setFocus(p.id); act.current.openScore(id); }}
              onFocus={() => act.current.setFocus(p.id)} onChange={(patch) => act.current.update(p.id, patch)} onClose={() => act.current.close(p.id)} dtHeight={shown.length > 2 ? 200 : 280} />;
          })}
        </div>
      )}
      {tabMenu && <StageTabMenu x={tabMenu.x} y={tabMenu.y} selected={tabMenu.id} tabs={panes.map((p) => ({ id: p.id, label: paneLabel(p) }))}
        onDismiss={() => { document.getElementById('stage-tab-' + tabMenu.id)?.focus({ preventScroll: true }); setTabMenu(null); }} onSelect={setFocus} onCloseTab={() => close(tabMenu.id)}
        onCloseOthers={() => { changePanes((ps) => ps.filter((p) => p.id === tabMenu.id)); setFocus(tabMenu.id); }}
        onOpen={openFromTree} />}
      {openDlg && <OpenDialog onClose={() => setOpenDlg(false)} onOpenSession={(s, rep) => openSession(s, rep)} onOpenVideo={(path, label) => addPane({ src: { type: 'video', path, label } })} onOpenRef={openFromTree} />}
      {sidebar.treeMount && (treeVisited || sidebar.treeOpen) && createPortal(<ArtifactTree onOpen={openFromTree} openOnSelect />, sidebar.treeMount)}
    </div>
  );
}

function ProcsPanel({ onOpen }: { onOpen: (s: PreviewSession) => void }) {
  const wb = useWb();
  const [sel, setSel] = useState<string | null>(null);
  const procs = useMemo(() => [...wb.procs].sort((a, b) => b.started_at - a.started_at), [wb.procs]);
  const cur = procs.find((p) => p.id === sel) || procs[0];
  if (!procs.length) return <div className="procs-panel muted small pad">没有开发服务器进程。点“打开产物 → 开发服务器”在模型工作区里运行 <code>npm run dev</code> 等命令，地址会自动接入预览。</div>;
  return (
    <div className="procs-panel">
      <div className="procs-list">
        {procs.map((p) => (
          <button key={p.id} className={cls('proc-i', cur?.id === p.id && 'on')} onClick={() => setSel(p.id)}>
            <Badge tone={p.status === 'running' ? 'ok' : p.status === 'failed' ? 'bad' : 'muted'} dot>{p.status === 'running' ? '运行中' : p.status === 'failed' ? `失败 ${p.code}` : '已退出'}</Badge>
            <span className="mono small ellipsis grow">{p.cmd}</span>
            <span className="muted xs ellipsis">{p.cwd.split(/[\\/]/).slice(-3).join('/')}</span>
          </button>
        ))}
      </div>
      {cur && (
        <div className="procs-out">
          <div className="row gap-s">
            <span className="mono small">{cur.url || '等待地址…'}</span>
            <div className="grow" />
            {cur.session_id && <Btn size="xs" onClick={() => { const s = wb.previews.find((x) => x.id === cur.session_id); if (s) onOpen(s); }}>在窗格打开</Btn>}
            {!cur.session_id && cur.url && <Btn size="xs" onClick={() => void post<PreviewSession>('/api/preview', { target: cur.url, label: cur.name }).then(onOpen, (e) => toast.error(e.message))}>接入代理</Btn>}
            {cur.status === 'running' ? <Btn size="xs" tone="danger" icon={<StopCircle size={13} />} onClick={() => void post(`/api/procs/${cur.id}/stop`)}>停止</Btn>
              : <Btn size="xs" tone="ghost" onClick={() => void del(`/api/procs/${cur.id}`).then(() => wb.refresh(['procs']))}>移除</Btn>}
          </div>
          <ProcOutput id={cur.id} height={180} />
        </div>
      )}
    </div>
  );
}
