// 全局数据层：会话、题库规范、存储文件、汇总、任务、预览会话与进程。SSE 事件驱动增量刷新。
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Aggregate, BenchStore, BoardView, JobInfo, LogEntry, PreviewSession, ProcInfo, RequestEntry, SessionInfo, SpecData, StoreRun, WbEvent } from '../shared/types';
import type { HarnessInfo } from '../server/harness';
import { boot, connectEvents, get, post, type Conn } from './api';
import { bus, jobKey, useBus } from './lib/bus';
import { forgetJobSeeds } from './components/jobview';
import { go, normView } from './lib/router';
import { toast } from './ui/toast';
export type { HarnessInfo };

// ---------- 高频流数据（日志、任务输出）：外部存储见 lib/bus（与桌面宠物共用） ----------
export { bus, jobKey, useBus };
export const logKey = (sid: string) => 'log:' + sid;
export const reqKey = (sid: string) => 'req:' + sid;
export const procKey = (id: string) => 'proc:' + id;
export const navKey = (sid: string) => 'nav:' + sid;
export const perfKey = (sid: string) => 'perf:' + sid;

export async function seedLogs(sid: string) {
  const [logs, reqs] = await Promise.all([
    get<LogEntry[]>(`/api/preview/${sid}/logs`, { since: 0 }).catch(() => []),
    get<RequestEntry[]>(`/api/preview/${sid}/requests`, { since: 0 }).catch(() => []),
  ]);
  bus.set(logKey(sid), logs);
  bus.set(reqKey(sid), reqs);
}

// ---------- 上下文 ----------
export interface Wb {
  session: SessionInfo;
  spec: SpecData | null;
  store: BenchStore | null;
  agg: Aggregate | null;
  /** 榜单视图（历史版 / v2 简化版 / v2 完整版）：全站的汇总数据都跟随它 */
  view: BoardView;
  setView: (v: BoardView) => void;
  jobs: JobInfo[];
  previews: PreviewSession[];
  procs: ProcInfo[];
  conn: Conn;
  refresh: (what?: ('spec' | 'store' | 'agg' | 'jobs' | 'previews' | 'procs' | 'harness')[]) => Promise<void>;
  /** 用接口回执就地更新一次运行（不等全量刷新）；随后的 SSE 刷新会再校准一次 */
  patchRun: (runId: string, patch: Partial<StoreRun>) => void;
  /** 就地写入/移除预览会话，避免等待 SSE 推送期间窗格短暂显示“已关闭” */
  upsertPreview: (session: PreviewSession) => void;
  removePreview: (id: string) => void;
  runJob: (body: Record<string, unknown>, label?: string) => Promise<JobInfo | null>;
  blind: boolean;
  setBlind: (b: boolean) => void;
  harness: HarnessInfo[];
  /** 当前测评模型（“供应商/模型”），题目页复制提示词时默认用它 */
  current: string;
  setCurrent: (key: string) => void;
}
const Ctx = createContext<Wb | null>(null);
export const useWb = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('WbProvider 缺失');
  return c;
};

export function WbProvider({ children, fallback }: { children: ReactNode; fallback: (err: string | null, retry: () => void) => ReactNode }) {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [spec, setSpec] = useState<SpecData | null>(null);
  const [store, setStore] = useState<BenchStore | null>(null);
  const [agg, setAgg] = useState<Aggregate | null>(null);
  const [view, setViewS] = useState<BoardView>(() => { const v = localStorage.getItem('wb.view'); return v === 'simple' || v === 'full' ? v : 'history'; });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [jobs, setJobs] = useState<JobInfo[]>([]);
  const [previews, setPreviews] = useState<PreviewSession[]>([]);
  const [procs, setProcs] = useState<ProcInfo[]>([]);
  const [conn, setConn] = useState<Conn>('connecting');
  const [blind, setBlindS] = useState(() => localStorage.getItem('wb.blind') === '1');
  const setBlind = (b: boolean) => { localStorage.setItem('wb.blind', b ? '1' : '0'); setBlindS(b); };
  const [harness, setHarness] = useState<HarnessInfo[]>([]);
  const [current, setCurrentS] = useState(() => localStorage.getItem('wb.current') || '');
  const setCurrent = useCallback((k: string) => {
    localStorage.setItem('wb.current', k);
    setCurrentS(k);
    void post('/api/settings', { current_model: k }).catch(() => {});
  }, []);
  const storeTimer = useRef<number | undefined>(undefined);
  const blindRef = useRef(blind);
  blindRef.current = blind;

  const refresh = useCallback<Wb['refresh']>(async (what = ['spec', 'store', 'agg', 'jobs', 'previews', 'procs', 'harness']) => {
    const tasks: Promise<unknown>[] = [];
    if (what.includes('spec')) tasks.push(get<SpecData>('/api/spec').then(setSpec));
    if (what.includes('store')) tasks.push(get<BenchStore>('/api/store').then((s) => {
      setStore(s);
      const local = localStorage.getItem('wb.current');
      const key = local ?? s.settings.current_model ?? '';
      if (key && (s.model_deletions?.[key] || !s.models.some((m) => `${m.vendor}/${m.name}` === key))) {
        localStorage.setItem('wb.current', '');
        setCurrentS('');
      } else if (local === null) setCurrentS(key);
    }));
    if (what.includes('agg')) tasks.push(get<Aggregate>('/api/aggregate', { view: viewRef.current }).then(setAgg));
    if (what.includes('jobs')) tasks.push(get<JobInfo[]>('/api/jobs').then(setJobs));
    if (what.includes('previews')) tasks.push(get<PreviewSession[]>('/api/preview').then(setPreviews));
    if (what.includes('procs')) tasks.push(get<ProcInfo[]>('/api/procs').then(setProcs));
    if (what.includes('harness')) tasks.push(get<HarnessInfo[]>('/api/harness').then(setHarness).catch(() => {}));
    const rs = await Promise.allSettled(tasks);
    const bad = rs.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
    if (bad) toast.error('刷新失败：' + (bad.reason?.message || bad.reason));
  }, []);

  const setView = useCallback((v: BoardView) => {
    localStorage.setItem('wb.view', v);
    viewRef.current = v;
    setViewS(v);
    void refresh(['agg']);
  }, [refresh]);

  const patchRun = useCallback<Wb['patchRun']>((runId, patch) => {
    setStore((s) => (s ? { ...s, runs: s.runs.map((r) => (r.run_id === runId ? { ...r, ...patch } : r)) } : s));
  }, []);

  const upsertPreview = useCallback<Wb['upsertPreview']>((s) => {
    setPreviews((ps) => [...ps.filter((p) => p.id !== s.id), s].sort((a, b) => a.created_at - b.created_at));
  }, []);

  const removePreview = useCallback<Wb['removePreview']>((id) => {
    setPreviews((ps) => ps.filter((p) => p.id !== id));
  }, []);

  const start = useCallback(() => {
    setErr(null);
    boot().then((s) => { setSession(s); return refresh(); }).catch((e) => setErr(e.message || String(e)));
  }, [refresh]);
  useEffect(start, [start]);

  // SSE
  useEffect(() => {
    if (!session) return;
    const onEvent = (e: WbEvent) => {
      switch (e.type) {
        case 'context-audit': window.dispatchEvent(new CustomEvent('wb-context-audit', { detail: e })); break;
        case 'store':
          clearTimeout(storeTimer.current);
          storeTimer.current = window.setTimeout(() => void refresh(['store', 'agg']), 250);
          break;
        case 'job':
          setJobs((js) => {
            const i = js.findIndex((j) => j.id === e.job.id);
            const prev = i >= 0 ? js[i] : null;
            if (prev && prev.status !== e.job.status) {
              const j = e.job;
              // 登记后紧接着自动评分：不单独报“登记完成”，等评分完成再报分数
              const followed = j.kind === 'register' && js.some((x) => x.kind === 'grade' && (x.queued_at ?? x.started_at) >= (j.queued_at ?? j.started_at) && x.subject?.refs?.some((r) => j.subject?.refs?.includes(r)));
              if (j.status === 'done' && j.kind === 'grade' && j.subject?.run_ids?.length && j.subject.run_ids.length <= 3) announceGraded(j.subject.run_ids, blindRef.current);
              else if (j.status === 'done' && !followed) toast.ok(`完成：${j.title}`, { action: { label: '查看', run: () => go('settings', ['jobs'], { job: j.id }) } });
              if (j.status === 'failed') toast.error(`${j.kind === 'grade' ? '自动评分失败' : j.kind === 'register' ? '登记失败' : '失败'}：${j.title}${j.error ? ' · ' + j.error : ''}`, { action: { label: '查看输出', run: () => go('settings', ['jobs'], { job: j.id }) } });
            }
            if (i >= 0) { const c = js.slice(); c[i] = e.job; return c; }
            return [e.job, ...js];
          });
          break;
        case 'job-line': bus.append(jobKey(e.id), [e.line], 6000); break;
        case 'log': bus.append(logKey(e.session), e.entries, 3000, (x: LogEntry) => x.seq); break;
        case 'request': bus.append(reqKey(e.session), e.entries, 1500, (x: RequestEntry) => x.seq); break;
        case 'session':
          setPreviews((ps) => {
            const rest = ps.filter((p) => p.id !== e.id);
            return e.session ? [...rest, e.session].sort((a, b) => a.created_at - b.created_at) : rest;
          });
          break;
        case 'proc':
          setProcs((ps) => { const i = ps.findIndex((p) => p.id === e.proc.id); if (i < 0) return [...ps, e.proc]; const c = ps.slice(); c[i] = e.proc; return c; });
          break;
        case 'proc-line': bus.append(procKey(e.id), [{ line: e.line, stream: e.stream }], 5000); break;
        case 'nav': bus.set(navKey(e.session), [{ url: e.url, title: e.title }]); break;
        case 'ui': handleUi(e.action, e.params); break;
        case 'hello': break;
      }
    };
    return connectEvents(onEvent, (c) => {
      setConn((prev) => {
        if (prev === 'down' && c === 'open') { forgetJobSeeds(); void refresh(); }
        return c;
      });
    });
  }, [session, refresh]);

  const runJob = useCallback<Wb['runJob']>(async (body, label) => {
    try {
      const j = await post<JobInfo>('/api/jobs', body);
      if (j && j.id !== 'sync') toast.info(`已加入队列：${label || j.title}`);
      else toast.ok('同步完成');
      return j;
    } catch (e: any) { toast.error(e.message); return null; }
  }, []);

  const value = useMemo<Wb | null>(() => session && { session, spec, store, agg, view, setView, jobs, previews, procs, conn, refresh, patchRun, upsertPreview, removePreview, runJob, blind, setBlind, harness, current, setCurrent },
    [session, spec, store, agg, view, setView, jobs, previews, procs, conn, refresh, patchRun, upsertPreview, removePreview, runJob, blind, harness, current, setCurrent]);
  if (!value) return <>{fallback(err, start)}</>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** 自动评分完成：报出分数，并给出下一步（还有人工项就直接去预览打分） */
function announceGraded(ids: string[], blind: boolean) {
  for (const id of ids) {
    void get<{ run: StoreRun }>(`/api/runs/${encodeURIComponent(id)}`).then(({ run }) => {
      const s = run.score;
      if (!s) return;
      const human = s.items.filter((i) => i.method === 'human' && i.status === 'pending').length;
      const who = blind ? run.alias || '匿名' : `${run.model} r${run.run_index ?? ''}`;
      const open = run.ws_ref ? 'ws:' + run.ws_ref : 'run:' + id;
      toast.ok(`自动评分完成 · ${run.tkey} ${who} · ${s.gate_pass ? `${Number(s.total).toFixed(1)} 分` : '门槛未过（0 分）'}${human ? ` · 还有 ${human} 个人工项` : ''}`, {
        ttl: 10000,
        action: human ? { label: '去打分', run: () => go('stage', [], { open, score: id }) } : { label: '查看', run: () => (run.ws_ref ? go('runs', run.ws_ref.split('/')) : go('runs', [], { id })) },
      });
    }, () => toast.ok(`自动评分完成：${id}`));
  }
}

/** CLI → 界面遥控 */
function handleUi(action: string, p: Record<string, unknown>) {
  const s = (k: string) => (p[k] == null ? undefined : String(p[k]));
  switch (action) {
    case 'open': {
      const v = normView(s('view') || 'overview');
      go(v, s('id') ? [s('id')!] : []);
      break;
    }
    case 'preview': go('stage', [], { session: s('session'), url: s('url'), path: s('path'), ref: s('ref') }); break;
    case 'run': go('runs', s('ref') ? [s('ref')!] : [], { id: s('id') }); break;
    case 'compare': go('compare', [], { e: s('entrants') || s('e') }); break;
    case 'review': go('runs', [], { tab: 'review', task: s('task') }); break;
    case 'spec': case 'task': go('tasks', s('task') ? [s('task')!] : []); break;
    case 'docs': go('docs', s('section') ? [s('section')!] : []); break;
    default: toast.info(`收到界面指令：${action}`);
  }
  window.focus();
}
