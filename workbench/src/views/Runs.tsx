// 运行：看板（进行中 → 已交付待登记 → 待评分 → 已完成），详情含实时交付清单、登记评分、得分明细、预览打分与 AI 评审提示词。
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Bot, ChevronRight, ChevronsDownUp, ChevronsUp, ChevronsUpDown, CircleCheck, CirclePlay, Copy, Ellipsis, FileCheck2, FolderOpen, Hourglass, LayoutGrid, List, Loader2, MonitorPlay, OctagonX, PencilLine, RefreshCw, Sparkles, Square, TimerReset, TriangleAlert, X } from 'lucide-react';
import type { ItemScore, SpecItem, StoreRun, Usage, WorkspaceRun } from '../../shared/types';
import { FINAL_FILE } from '../../shared/deliverables';
import { contextPolicyVersion, type ContextAuditReport } from '../../shared/context-policy';
import { get, post } from '../api';
import { useWb } from '../state';
import { go, href, useLocal, useRoute } from '../lib/router';
import { cls, copyText, fmt, METHOD_LABEL, TIER_LABEL, wsStatus } from '../lib/format';
import { Markdown } from '../lib/markdown';
import { Badge, Btn, Card, CheckBox, CopyBtn, Empty, Field, IconBtn, Kv, Meter, Modal, Seg, Select, Tabs } from '../ui/kit';
import { BrandIcon, HarnessIcon, ModelAvatar } from '../ui/brand';
import { vendorById } from '../../shared/vendors';
import { toast } from '../ui/toast';
import { DimChip, Score, TaskLabel, WsBadge, useNamer } from '../components/common';
import { RunEffCard } from '../components/Efficiency';
import { HarnessPicker, ModelPicker } from '../components/pickers';
import { FileBrowser } from '../components/Files';
import { ItemScorer } from '../components/ItemScorer';
import { CostFields, useCnyRate } from '../components/CostFields';
import { QuotaForm } from '../components/LaunchPad';
import { TrashDock, TrashedNotice, isLive, runHandlers, useRunActions } from '../components/Trash';
import { ActivityBanner, ActivityStrip, activityOf, isBusy, useRunActivity } from '../components/Activity';

export interface Row { key: string; ws?: WorkspaceRun; run?: StoreRun }
type Col = 'running' | 'delivered' | 'grading' | 'done';

const COVERAGE = { missing: '缺失', partial: '部分', parseable: '可见工具轨迹可解析' };
const auditState = (r?: ContextAuditReport | null) => !r ? 'missing' : r.stale ? 'stale' : r.pending_count ? 'pending' : 'recorded';
function useContextReports(target?: string) {
  const [reports, setReports] = useState<ContextAuditReport[]>([]);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    get<ContextAuditReport[] | ContextAuditReport | null>('/api/context', target ? { ref: target } : undefined)
      .then((r) => { if (active) setReports(Array.isArray(r) ? r : r ? [r] : []); }, () => { if (active) setReports([]); });
    return () => { active = false; };
  }, [target, revision]);
  useEffect(() => {
    const update = () => refresh((n) => n + 1);
    window.addEventListener('wb-context-audit', update);
    return () => window.removeEventListener('wb-context-audit', update);
  }, []);
  return { reports, refresh: () => refresh((n) => n + 1) };
}
function exportContext(reports: ContextAuditReport[], format: 'json' | 'csv') {
  const csv = (v: unknown) => { const s = String(v ?? ''); return '"' + (/^[=+@\-\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""') + '"'; };
  const text = format === 'json' ? JSON.stringify(reports, null, 2) : [
    ['ref', 'run_id', 'policy_version', 'coverage', 'sent_prompt', 'pending_count', 'stale'],
    ...reports.map((r) => [r.ref, r.run_id, r.policy_version, r.coverage.tools, r.prompt_provenance.sent, r.pending_count, r.stale]),
  ].map((row) => row.map(csv).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([text], { type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = `context-audits.${format}`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function ContextAuditPanel({ row, prompt }: { row: Row; prompt?: string }) {
  const target = row.ws?.ref || row.run!.run_id;
  const { reports, refresh } = useContextReports(target);
  const r = reports[0];
  const version = r?.policy_version || row.ws?.context_policy?.version || (prompt ? contextPolicyVersion(prompt) : 'unknown');
  const sent = r?.prompt_provenance.sent === 'verified' ? '实际发送已核验' : r?.prompt_provenance.sent === 'different' ? '实际发送存在差异' : '发送文本未核验';
  return <Card className="mt" title="上下文审计" extra={<Btn size="xs" onClick={refresh}>刷新已存报告</Btn>}>
    <div className="row gap-s wrap"><Badge>{version === 'legacy' ? '旧版约束，未增强' : version}</Badge><span>日志覆盖：{r ? COVERAGE[r.coverage.tools] : '证据不可用'}</span><span>待复核：{r?.pending_count ?? '未知'}</span><span>{sent}</span></div>
    <p className="muted small mt-s">{r?.stale ? '报告已过期，请重新审计。' : ''}没有命中不代表上下文干净；初始注入{r?.coverage.initial_context === 'visible_partial' ? '仅部分可见' : '不可观察'}。独立于人工评分与 AC13，不自动改分、停跑或重跑。</p>
    {!r && <p className="muted small">独立报告未随存储文件迁移，或尚未保存。可在评测侧执行下方命令。</p>}
    <div className="row gap-s wrap"><code>wb context audit "{target}" --save --json</code><CopyBtn text={`wb context audit "${target}" --save --json`} />
      {r && <><a href={'/api/context?' + new URLSearchParams({ ref: target })} target="_blank" rel="noreferrer">报告 JSON</a><Btn size="xs" onClick={() => exportContext([r], 'csv')}>审计 CSV</Btn></>}
    </div>
    {r?.findings.length ? <details className="mt"><summary>证据与复核（{r.findings.length}）</summary><ul className="plain-list small">
      {r.findings.map((f) => <li key={f.id}><b>{f.finding_kind} · {f.review_state === 'pending' ? '待复核' : f.review_state === 'confirmed' ? '人工确认' : '误报已排除'}</b><p>{f.summary}</p>
        <code>{f.source}:{f.line}</code> <CopyBtn text={`${f.source}:${f.line}`} /><div className="muted">线索 {f.id}{f.review_note ? ` · ${f.review_note}` : ''}</div></li>)}
    </ul></details> : null}
  </Card>;
}

export function useRows(): Row[] {
  const { store } = useWb();
  return useMemo<Row[]>(() => {
    if (!store) return [];
    const byId = new Map(store.runs.map((r) => [r.run_id, r]));
    const used = new Set<string>();
    const out: Row[] = store.workspaces.map((w) => {
      const run = w.grader_run_id ? byId.get(w.grader_run_id) : store.runs.find((r) => r.ws_ref === w.ref);
      if (run) used.add(run.run_id);
      return { key: w.ref, ws: w, run };
    });
    for (const r of store.runs) if (!used.has(r.run_id)) out.push({ key: 'run:' + r.run_id, run: r });
    return out;
  }, [store]);
}
export const colOf = (r: Row): Col => {
  if (r.run) return r.run.graded && r.run.score?.complete ? 'done' : 'grading';
  const w = r.ws!;
  if (w.detect?.final || w.ended_at) return 'delivered';
  return 'running';
};
const COLS: { id: Col; label: string; icon: typeof Hourglass; hint: string }[] = [
  { id: 'running', label: '进行中', icon: Hourglass, hint: '按供应商收起，默认只露最近一次' },
  { id: 'delivered', label: '已交付 · 待登记', icon: FileCheck2, hint: '按供应商收起，默认只露最近一次' },
  { id: 'grading', label: '待评分', icon: Sparkles, hint: '按供应商收起，默认只露最近一次' },
  { id: 'done', label: '已完成', icon: CircleCheck, hint: '按供应商收起，展开后按模型再分一层' },
];

const whoOf = (r: Row) => ({ vendor: r.ws?.vendor || r.run?.vendor || '', model: r.ws?.model || r.run?.model || '未命名' });
const tkeyOf = (r: Row) => r.ws?.tkey || r.run?.tkey || r.ws?.task || r.run?.task || '';
const byTask = (a: Row, b: Row) => tkeyOf(a).localeCompare(tkeyOf(b), 'en', { numeric: true })
  || String(a.ws?.index ?? a.run?.run_index ?? 0).localeCompare(String(b.ws?.index ?? b.run?.run_index ?? 0), 'en', { numeric: true });

interface ModelGroup { key: string; vendor: string; model: string; rows: Row[] }
interface VendorNode { vendor: string; models: ModelGroup[] }

/** 看板：供应商 → 模型。顺序跟传入列表走（调用方已按时间从近到远排）。 */
function boardVendors(items: Row[]): VendorNode[] {
  const order: string[] = [];
  const map = new Map<string, Map<string, Row[]>>();
  for (const r of items) {
    const { vendor, model } = whoOf(r);
    const v = vendor || '未标注';
    if (!map.has(v)) { map.set(v, new Map()); order.push(v); }
    const models = map.get(v)!;
    const key = `${v}\u0000${model}`;
    if (!models.has(key)) models.set(key, []);
    models.get(key)!.push(r);
  }
  return order.map((vendor) => ({
    vendor,
    models: [...map.get(vendor)!.entries()].map(([key, rows]) => ({ key, vendor, model: key.split('\u0000')[1], rows })),
  }));
}

/** 列表：供应商 → 模型 → 按题号排列的运行。 */
function vendorTree(items: Row[]): VendorNode[] {
  const vendors = new Map<string, Map<string, Row[]>>();
  for (const r of items) {
    const { vendor, model } = whoOf(r);
    const v = vendor || '未标注';
    if (!vendors.has(v)) vendors.set(v, new Map());
    const models = vendors.get(v)!;
    const key = `${v}\u0000${model}`;
    if (!models.has(key)) models.set(key, []);
    models.get(key)!.push(r);
  }
  return [...vendors.entries()].map(([vendor, models]) => ({
    vendor,
    models: [...models.entries()].map(([key, rs]) => ({ key, vendor, model: key.split('\u0000')[1], rows: [...rs].sort(byTask) }))
      .sort((a, b) => a.model.localeCompare(b.model, 'zh')),
  })).sort((a, b) => a.vendor.localeCompare(b.vendor, 'zh'));
}

export default function Runs() {
  const route = useRoute();
  const rows = useRows();
  const selKey = route.parts.length ? route.parts.join('/') : route.query.get('id') ? 'run:' + route.query.get('id') : '';
  const cur = rows.find((r) => r.key === selKey || (!!route.query.get('id') && r.run?.run_id === route.query.get('id')));
  const trashHas = useTrashHas();
  if (selKey) return cur ? <RunDetail row={cur} key={cur.key} /> : <div className="page"><Card>{trashHas(selKey) ? <TrashedNotice id={selKey} /> : <Empty title="运行不存在" action={<Btn onClick={() => go('runs')}>返回运行列表</Btn>}>{selKey}</Empty>}</Card></div>;
  return <RunBoard rows={rows} />;
}
function useTrashHas() {
  const { store } = useWb();
  return (k: string) => !!store?.trash?.some((t) => t.id === k || t.ref === k);
}

// 展开层级三态：全部展开 / 收起（默认，只到供应商） / 完全折叠（供应商也只露一张卡）
type ExpandMode = 'all' | 'vendor' | 'collapsed';
/** 点一下切到哪一态：全部展开 → 收起 → 完全折叠 → 全部展开 */
const NEXT_MODE: Record<ExpandMode, ExpandMode> = { all: 'vendor', vendor: 'collapsed', collapsed: 'all' };
const EXPAND_MODES: { id: ExpandMode; label: string; icon: typeof ChevronsUpDown; hint: string }[] = [
  { id: 'all', label: '全部展开', icon: ChevronsUpDown, hint: '供应商与模型都展开：所有跑分卡片铺开' },
  { id: 'vendor', label: '收起', icon: ChevronsDownUp, hint: '展开到供应商：看到每个供应商下有哪些模型，每个模型只露最近一次跑分' },
  { id: 'collapsed', label: '完全折叠', icon: ChevronsUp, hint: '供应商也收起：每个供应商只露最近一次跑分' },
];

function RunBoard({ rows }: { rows: Row[] }) {
  const wb = useWb();
  const nm = useNamer();
  const acts = useRunActions();
  const [view, setView] = useLocal<'board' | 'list'>('runs.view', 'board');
  const [fModel, setFModel] = useLocal('runs.model', '');
  const [fTask, setFTask] = useLocal('runs.task', '');
  const [fPolicy, setFPolicy] = useState('');
  const [fAudit, setFAudit] = useState('');
  const { reports: audits, refresh: refreshAudits } = useContextReports();
  const auditFor = (r: Row) => audits.find((a) => a.ref === r.ws?.ref || !!r.run && a.run_id === r.run.run_id);
  // 默认「收起」：供应商展开、模型收起。单组标题点了就记下覆盖值，跟模式解耦
  const [mode, setMode] = useLocal<ExpandMode>('runs.expand', 'vendor');
  const [openModels, setOpenModels] = useState<Record<string, boolean>>({});
  const [openVendors, setOpenVendors] = useState<Record<string, boolean>>({});
  /** 循环切三态：全部展开 → 收起 → 完全折叠 → 全部展开。切换时清掉单组覆盖，避免看着像没生效 */
  const cycleMode = () => {
    setMode(NEXT_MODE[mode]);
    setOpenModels({});
    setOpenVendors({});
  };
  const ModeIcon = EXPAND_MODES.find((m) => m.id === mode)!.icon;
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 30000); return () => clearInterval(t); }, []);
  const list = rows.filter((r) => {
    const m = r.ws ? `${r.ws.vendor}/${r.ws.model}` : `${r.run!.vendor || ''}/${r.run!.model}`;
    const audit = auditFor(r);
    const policy = audit?.policy_version || r.ws?.context_policy?.version || (r.ws ? 'legacy' : 'unknown');
    return (!fModel || m === fModel) && (!fTask || (r.ws?.task || r.run!.task) === fTask)
      && (!fPolicy || policy === fPolicy) && (!fAudit || auditState(audit) === fAudit);
  }).sort((a, b) => String(b.ws?.started_at || b.ws?.created_at || b.run?.date || '').localeCompare(String(a.ws?.started_at || a.ws?.created_at || a.run?.date || '')));
  // 已经在登记 / 评分队列里的不再计入批量按钮，避免重复提交（第二次会 409 报“已登记”）
  const busy = (r: Row) => isBusy(activityOf(wb.jobs, r.ws?.ref, r.run?.run_id ?? r.ws?.grader_run_id));
  const ungraded = rows.filter((r) => r.run && !r.run.graded && !busy(r)).map((r) => r.run!.run_id);
  const toRegister = rows.filter((r) => colOf(r) === 'delivered' && r.ws?.detect && r.ws.detect.done === r.ws.detect.total && !busy(r));
  const inFlight = rows.filter(busy).length;
  const pend = wb.agg?.pending;
  const reviewAll = async () => { const r = await get<{ text: string }>('/api/review-prompt'); if (await copyText(r.text)) toast.ok('已复制 AI 评审提示词：粘贴给评分 Agent（例如 DeepSeek Harness）'); };
  const registerAll = async () => {
    for (const r of toRegister) { try { await post('/api/ws/finish', { ref: r.ws!.ref, register: true, grade: true }); } catch (e: any) { toast.error(`${r.ws!.ref}：${e.message}`); } }
    toast.ok(`已提交 ${toRegister.length} 次登记：卡片上会显示排队和评分进度`);
    void wb.refresh(['store', 'jobs']);
  };
  return (
    <div className="page">
      <div className="page-head">
        <div className="page-head-t">
          <h1 className="page-title">运行</h1>
          <p className="page-sub">复制提示词即创建运行；工作台每 3 秒扫描工作目录，按交付清单点亮进度，模型写出 <code>{FINAL_FILE}</code> 即自动结束计时。点错了？右键卡片「彻底停止 / 删除」，或拖到右下角回收站。</p>
        </div>
        <div className="page-x">
          {inFlight > 0 && <span className="act-pill" role="status"><Loader2 size={13} className="spin" />{inFlight} 次运行登记 / 评分中</span>}
          {toRegister.length > 0 && <Btn tone="tinted" icon={<FileCheck2 size={15} />} onClick={() => void registerAll()}>登记并评分 {toRegister.length} 次交付</Btn>}
          {ungraded.length > 0 && <Btn icon={<RefreshCw size={14} />} onClick={() => void wb.runJob({ kind: 'grade', runs: ungraded }, `评分 ${ungraded.length} 次运行`)}>自动评分 {ungraded.length}</Btn>}
          <Btn icon={<Bot size={15} />} onClick={() => void reviewAll()} tip="复制给评分 Agent 的提示词：先读 .agents/skills，再用 wb CLI 完成全部 Agent 审查项">AI 评审提示词{pend?.agent ? ` · ${pend.agent}` : ''}</Btn>
        </div>
      </div>
      <div className="toolbar-row">
        <ModelPicker value={fModel} onChange={setFModel} size="sm" placeholder="全部模型" allowAdd={false} allowAll />
        {fModel && <Btn size="sm" tone="ghost" icon={<X size={13} />} onClick={() => setFModel('')}>清除</Btn>}
        <Select size="sm" value={fTask} onChange={setFTask} placeholder="全部题目" options={[{ value: '', label: '全部题目' }, ...(wb.spec?.tasks || []).map((t) => ({ value: t.id, label: `${t.id} ${t.name}` }))]} />
        <Btn size="sm" icon={<ModeIcon size={13} />} onClick={cycleMode} tip={`当前：${EXPAND_MODES.find((m) => m.id === mode)!.label} · ${EXPAND_MODES.find((m) => m.id === mode)!.hint}；点击 → ${EXPAND_MODES.find((m) => m.id === NEXT_MODE[mode])!.label}`}>{EXPAND_MODES.find((m) => m.id === mode)!.label}</Btn>
        <span className="grow" />
        {pend && <span className="muted small">待人工 {pend.human} · 待 Agent {pend.agent} · 缺用量 {pend.usage_missing}</span>}
        <Seg size="sm" value={view} onChange={setView} options={[{ value: 'board', label: <LayoutGrid size={14} />, title: '看板' }, { value: 'list', label: <List size={14} />, title: '列表' }]} />
      </div>
      <div className="toolbar-row wrap">
        <Select size="sm" value={fPolicy} onChange={setFPolicy} options={[{ value: '', label: '全部约束版本' }, { value: 'context-boundary/v1', label: '新增边界 v1' }, { value: 'legacy', label: '旧版约束' }, { value: 'unknown', label: '版本未知' }]} />
        <Select size="sm" value={fAudit} onChange={setFAudit} options={[{ value: '', label: '全部审计状态' }, { value: 'missing', label: '证据不可用' }, { value: 'pending', label: '上下文待复核' }, { value: 'stale', label: '报告过期' }, { value: 'recorded', label: '已有报告 · 无待复核' }]} />
        <Btn size="sm" onClick={refreshAudits}>刷新已存审计</Btn>
        <Btn size="sm" onClick={() => exportContext(list.map(auditFor).filter((a): a is ContextAuditReport => !!a), 'json')}>审计 JSON</Btn>
        <Btn size="sm" onClick={() => exportContext(list.map(auditFor).filter((a): a is ContextAuditReport => !!a), 'csv')}>审计 CSV</Btn>
        <span className="muted xs">新旧约束的辅助条件不同；筛选不改变榜单与评分。无待复核不代表无污染。</span>
      </div>
      {!rows.length ? (
        <Card><Empty icon={<CirclePlay size={30} />} title="还没有运行" action={<Btn tone="primary" onClick={() => go('tasks')}>去题目页复制提示词</Btn>}>在「题目」页选题并点「复制提示词」，工作台会创建 <code>model/&lt;供应商&gt;/&lt;模型&gt;/&lt;题号&gt;/rN/</code> 并开始计时。</Empty></Card>
      ) : view === 'board' ? (
        <div className="kanban">
          {COLS.map((c) => {
            const items = list.filter((r) => colOf(r) === c.id);
            return (
              <div key={c.id} className="kan-col">
                <div className="kan-h"><c.icon size={15} /><b>{c.label}</b><span className="badge">{items.length}</span></div>
                <div className="kan-hint muted xs">{c.hint}</div>
                <BoardColumn col={c.id} items={items} nm={nm} acts={acts} open={openModels} setOpen={setOpenModels} force={fModel} mode={mode} />
              </div>
            );
          })}
        </div>
      ) : (
        <Card pad={false}>
          <div className="tbl-wrap"><table className="tbl">
            <thead><tr><th>模型</th><th>题目</th><th>次</th><th>状态</th><th>交付</th><th>用时</th><th>harness</th><th className="num">得分</th><th aria-label="操作" /></tr></thead>
            <tbody>{vendorTree(list).map((v) => {
              const vDefault = mode !== 'collapsed';
              const vOpen = v.vendor in openVendors ? openVendors[v.vendor] : vDefault;
              const vCount = v.models.reduce((n, m) => n + m.rows.length, 0);
              return (
                <VendorRows key={v.vendor} node={v} open={vOpen} count={vCount} nm={nm} acts={acts}
                  modelOpen={(k) => !!fModel || (k in openModels ? !!openModels[k] : mode === 'all')}
                  onVendor={() => setOpenVendors((s) => ({ ...s, [v.vendor]: !vOpen }))}
                  onModel={(k) => setOpenModels((s) => ({ ...s, [k]: !(k in s ? s[k] : mode === 'all') }))} />
              );
            })}</tbody>
          </table></div>
        </Card>
      )}
      <TrashDock rows={rows} />
      {acts.historyModal}
    </div>
  );
}

function BoardColumn({ col, items, nm, acts, open, setOpen, force, mode }: { col: string; items: Row[]; nm: ReturnType<typeof useNamer>; acts: ReturnType<typeof useRunActions>; open: Record<string, boolean>; setOpen: (fn: (s: Record<string, boolean>) => Record<string, boolean>) => void; force: string; mode: ExpandMode }) {
  const vendors = boardVendors(items);
  if (!vendors.length) return <div className="kan-empty">空</div>;
  const aliases = [...vendors.map((v) => v.vendor)].sort((a, b) => a.localeCompare(b, 'zh'));
  const alias = (v: string) => `供应商 ${aliases.indexOf(v) < 26 ? String.fromCharCode(65 + aliases.indexOf(v)) : 'Z' + (aliases.indexOf(v) - 25)}`;
  return (
    <div className="kan-list">
      {vendors.map((v) => {
        const vKey = `${col}\u0000${v.vendor}`;
        // 默认（收起）展开到供应商；「完全折叠」把供应商也收起来；「全部展开」全部铺开。
        // 单组标题点过就按覆盖值走，所以覆盖值优先于模式默认值。
        const vDefault = mode !== 'collapsed';
        const expanded = !!force || (vKey in open ? !!open[vKey] : vDefault);
        const count = v.models.reduce((n, m) => n + m.rows.length, 0);
        const meta = vendorById(v.vendor);
        return (
          <div key={v.vendor} className="kan-group">
            <button type="button" className="kan-group-h" aria-expanded={expanded} onClick={() => setOpen((s) => ({ ...s, [vKey]: !expanded }))}>
              <ChevronRight size={14} className={cls('disc', expanded && 'open')} />
              {!nm.blind && <BrandIcon icon={meta?.icon} fallback={v.vendor || '?'} color={meta?.color} size="xs" />}
              <span className="b ellipsis grow">{nm.blind ? alias(v.vendor) : (meta?.name || v.vendor)}</span>
              <span className="kan-group-n muted xs">{count}</span>
            </button>
            {!expanded && <RunCard r={v.models[0].rows[0]} nm={nm} acts={acts} />}
            {expanded && v.models.map((m) => {
              const mKey = `${col}\u0000${m.key}`;
              // 模型层默认收起（每个模型只露最近一次跑分）：这正是“能看到供应商有哪几个模型，但跑分折叠”的那个状态
              const mDefault = mode === 'all';
              const mOpen = !!force || (mKey in open ? !!open[mKey] : mDefault);
              const shown = mOpen ? m.rows : m.rows.slice(0, 1);
              return (
                <div key={m.key} className="kan-sub">
                  <button type="button" className="kan-group-h sub" aria-expanded={mOpen} onClick={() => setOpen((s) => ({ ...s, [mKey]: !mOpen }))}>
                    <ChevronRight size={13} className={cls('disc', mOpen && 'open')} />
                    <ModelAvatar vendor={m.vendor} model={m.model} size="xs" blind={nm.blind} />
                    <span className="ellipsis grow">{nm.model(m.vendor, m.model)}</span>
                    <span className="kan-group-n muted xs">{m.rows.length}</span>
                  </button>
                  {shown.map((r) => <RunCard key={r.key} r={r} nm={nm} acts={acts} />)}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function RunLine({ r, acts }: { r: Row; acts: ReturnType<typeof useRunActions> }) {
  const w = r.ws;
  return (
    <tr className="clickable tree-run" tabIndex={0} onClick={() => go('runs', w ? [w.ref] : [], w ? undefined : { id: r.run!.run_id })} {...runHandlers(r, acts)}>
      <td />
      <td><span className="tree-pad l3"><TaskLabel task={w?.task || r.run!.task} variant={w?.variant || r.run?.variant} /></span></td>
      <td className="mono">{w ? `r${w.index}` : r.run!.run_index ?? ''}</td>
      <td>{w ? <WsBadge w={{ ...w, status: r.run?.graded ? 'graded' : r.run ? 'registered' : undefined }} /> : <Badge tone="accent">仅存储</Badge>}</td>
      <td>{w?.detect ? <span className="row gap-s"><Meter value={w.detect.done} max={Math.max(1, w.detect.total)} tone={w.detect.done === w.detect.total ? 'ok' : 'accent'} w={60} /><span className="xs muted">{w.detect.done}/{w.detect.total}</span></span> : '—'}</td>
      <td className="mono small">{w?.started_at ? fmt.clock((w.ended_at ? Date.parse(w.ended_at) : Date.now()) - Date.parse(w.started_at)) : fmt.min(r.run?.usage.wall_min)}</td>
      <td className="small">{w?.harness || r.run?.harness}</td>
      <td className="num">{r.run?.score ? <Score v={r.run.score.total} /> : '—'}</td>
      <td className="num"><IconBtn label="更多操作" size="xs" onClick={(e) => { e.stopPropagation(); acts.open(e.currentTarget, r); }}><Ellipsis size={14} /></IconBtn></td>
    </tr>
  );
}

function VendorRows({ node, open, count, nm, acts, modelOpen, onVendor, onModel }: {
  node: VendorNode; open: boolean; count: number; nm: ReturnType<typeof useNamer>; acts: ReturnType<typeof useRunActions>;
  modelOpen: (k: string) => boolean; onVendor: () => void; onModel: (k: string) => void;
}) {
  const v = vendorById(node.vendor);
  return (
    <>
      <tr className="tree-vendor">
        <td colSpan={9}>
          <button type="button" className="tree-btn" aria-expanded={open} onClick={onVendor}>
            <ChevronRight size={14} className={cls('disc', open && 'open')} />
            <BrandIcon icon={v?.icon} fallback={node.vendor || '?'} color={v?.color} size="xs" />
            <span className="b">{node.vendor || '未标注'}</span>
            <span className="muted xs">{node.models.length} 个模型 · {count} 次</span>
          </button>
        </td>
      </tr>
      {open && node.models.map((m) => {
        const mOpen = modelOpen(m.key);
        return (
          <Fragment key={m.key}>
            <tr className="tree-model">
              <td colSpan={9}>
                <button type="button" className="tree-btn l2" aria-expanded={mOpen} onClick={() => onModel(m.key)}>
                  <ChevronRight size={14} className={cls('disc', mOpen && 'open')} />
                  <ModelAvatar vendor={m.vendor} model={m.model} size="xs" blind={nm.blind} />
                  <span className="b ellipsis">{nm.model(m.vendor, m.model)}</span>
                  <span className="muted xs">{m.rows.length} 次</span>
                </button>
              </td>
            </tr>
            {mOpen && m.rows.map((r) => <RunLine key={r.key} r={r} acts={acts} />)}
          </Fragment>
        );
      })}
    </>
  );
}

function RunCard({ r, nm, acts }: { r: Row; nm: ReturnType<typeof useNamer>; acts: ReturnType<typeof useRunActions> }) {
  const wb = useWb();
  const w = r.ws;
  const task = wb.spec?.tasks.find((t) => t.id === (w?.task || r.run?.task));
  const el = w?.started_at ? (w.ended_at ? Date.parse(w.ended_at) : Date.now()) - Date.parse(w.started_at) : 0;
  const lim = (task?.time_limit || 0) * 60000;
  const act = useRunActivity(w?.ref, r.run?.run_id ?? w?.grader_run_id);
  const busy = isBusy(act);
  return (
    <a className={cls('run-card glass sheen', isLive(r) && 'live', busy && 'busy')} aria-busy={busy || undefined} href={w ? href('runs', [w.ref]) : href('runs', [], { id: r.run!.run_id })} {...runHandlers(r, acts)}>
      <span className="sheen-l" aria-hidden />
      <button type="button" className="rc-more icon-btn xs" aria-label="更多操作（也可以右键）" onClick={(e) => { e.preventDefault(); e.stopPropagation(); acts.open(e.currentTarget, r); }}><Ellipsis size={14} /></button>
      <div className="row gap-s">
        <ModelAvatar vendor={w?.vendor || r.run?.vendor} model={w?.model || r.run!.model} size="sm" blind={nm.blind} />
        <div className="grow"><div className="b ellipsis">{w ? nm.model(w.vendor, w.model) : nm.blind ? nm.run(r.run!) : r.run!.model}</div><div className="muted xs ellipsis">{(w?.tkey || r.run!.tkey)} · {task?.name}{w ? ` · r${w.index}` : ''}</div></div>
        {r.run?.score ? <Score v={r.run.score.total} big /> : null}
      </div>
      {w?.detect && colOf(r) !== 'done' && (
        <div className="rc-deliv">
          <div className="rc-checks">{w.detect.checks.filter((c) => !c.optional).map((c) => <i key={c.path} className={cls(c.ok && 'on')} title={c.label} />)}<i className={cls('fin', w.detect.final && 'on')} title={FINAL_FILE} /></div>
          <span className="muted xs">{w.detect.done}/{w.detect.total}{w.detect.final ? ' · 已写回复' : ''}</span>
        </div>
      )}
      <div className="row gap-s rc-foot">
        <HarnessIcon name={w?.harness || r.run?.harness} size="xs" />
        <span className="muted xs ellipsis grow">{w?.harness || r.run?.harness || '—'}</span>
        {w?.started_at && !r.run && <span className={cls('xs nowrap', lim && el > lim ? 'tone-text-bad' : 'muted')}>{new Date(w.started_at).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })} 开跑 · {fmt.min((w.ended_at ? Date.parse(w.ended_at) : Date.now()) / 60000 - Date.parse(w.started_at) / 60000)}</span>}
        {r.run?.score && !r.run.score.complete && !busy && <Badge tone="warn">待评 {r.run.score.pending.length}</Badge>}
        {/* 卡片上的分数看起来是“能力分”，但 Tier0 封顶时它其实是封顶值：必须显式标出来。
            卡片窄，徽章文字保持最短，完整说明放 title。 */}
        {r.run?.score?.tier0_pass === false && (
          <Badge tone="bad"><span title={`可用性未通过（${(r.run.score.tier0_fail || []).map((g) => g.id).join('、') || 'Tier0'}），总分已封顶${r.run.score.cap_value != null ? ` ${fmt.n(r.run.score.cap_value, 0)}` : ''}${r.run.score.raw_total != null && r.run.score.raw_total > r.run.score.total ? `；未封顶原值 ${fmt.n(r.run.score.raw_total, 2)}` : ''}`}>封顶</span></Badge>
        )}
        {r.run && !r.run.graded && !act && <Badge tone="info">待自动评分</Badge>}
      </div>
      {act && <ActivityStrip a={act} />}
    </a>
  );
}

type DTab = 'score' | 'deliver' | 'prompt' | 'final' | 'files' | 'usage' | 'raw';

function RunDetail({ row }: { row: Row }) {
  const wb = useWb();
  const nm = useNamer();
  const acts = useRunActions();
  const { ws, run } = row;
  const task = wb.spec?.tasks.find((t) => t.id === (ws?.task || run?.task));
  const col = colOf(row);
  const [tab, setTab] = useState<DTab>(run?.score ? 'score' : 'deliver');
  const [texts, setTexts] = useState<{ text: string; prompt: string } | null>(null);
  const [detail, setDetail] = useState<{ metrics: any; final_message: string | null; local: boolean } | null>(null);
  const [revising, setRevising] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => { if (ws) get<{ text: string; prompt: string }>('/api/ws/final', { ref: ws.ref }).then(setTexts, () => setTexts({ text: '', prompt: '' })); }, [ws?.ref, ws?.ended_at, ws?.has_final]); // eslint-disable-line
  useEffect(() => { if (run) get<{ metrics: any; final_message: string | null; local: boolean }>(`/api/runs/${encodeURIComponent(run.run_id)}`).then(setDetail, () => setDetail(null)); }, [run?.run_id, run?.synced_at]); // eslint-disable-line
  const running = ws && ws.started_at && !ws.ended_at;
  useEffect(() => { if (!running) return; const t = setInterval(() => tick((x) => x + 1), 30000); return () => clearInterval(t); }, [running]);
  const elapsed = ws?.started_at ? (ws.ended_at ? Date.parse(ws.ended_at) : Date.now()) - Date.parse(ws.started_at) : 0;
  const limitMs = (task?.time_limit || 0) * 60000;
  const stage = run?.graded ? (run.score?.complete ? 6 : 5) : run ? 4 : ws?.ended_at || ws?.detect?.final ? 3 : ws?.started_at ? 2 : 1;
  const act = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) toast.ok(ok); await wb.refresh(['store']); } catch (e: any) { toast.error(e.message); } };
  const preview = (score = false) => go('stage', [], { open: ws ? 'ws:' + ws.ref : 'run:' + run!.run_id, score: score && run ? run.run_id : undefined });
  const aiPrompt = async () => { const r = await get<{ text: string }>('/api/review-prompt', run ? { run_id: run.run_id } : { ref: ws!.ref }); if (await copyText(r.text)) toast.ok('已复制 AI 评审提示词'); };
  const vendor = ws?.vendor || run?.vendor, model = ws?.model || run!.model;
  const job = useRunActivity(ws?.ref, run?.run_id ?? ws?.grader_run_id);
  const busy = isBusy(job);
  const regrade = () => void wb.runJob({ kind: 'grade', runs: [run!.run_id] }, '重新评分');

  return (
    <div className="page">
      <div className="run-hero glass">
        <ModelAvatar vendor={vendor} model={model} size="xl" blind={nm.blind} />
        <div className="grow">
          <div className="row gap-s wrap"><TaskLabel task={ws?.task || run!.task} variant={ws?.variant || run?.variant} />{ws ? <WsBadge w={{ ...ws, status: run?.graded ? 'graded' : run ? 'registered' : undefined }} /> : <Badge tone="accent">仅存储文件</Badge>}{run?.score?.low_confidence && <Badge>低可信</Badge>}</div>
          <h1 className="page-title mt-s">{nm.model(vendor, model)}<span className="muted"> · {ws ? `r${ws.index}` : run?.alias}</span></h1>
          <div className="row gap-s wrap muted small mt-s">
            <span className="row gap-s"><HarnessIcon name={ws?.harness || run?.harness} size="xs" />{ws?.harness || run?.harness || '未填写 harness'}</span>
            {run && !nm.blind && <span className="mono">run {run.run_id}</span>}
            {ws?.created_at && <span>创建于 {fmt.time(ws.created_at)}</span>}
          </div>
        </div>
        {run?.score && <div className="hero-score"><Score v={run.score.total} big /><span className="muted xs">单次总分</span></div>}
      </div>

      {ws && (
        <ol className="stepper">
          {['工作目录', '运行中', '交付', '登记', '自动评分', '复核完成'].map((s, i) => <li key={s} className={cls(stage > i + 1 && 'done', stage === i + 1 && 'cur')}><i>{stage > i + 1 ? '✓' : i + 1}</i><span>{s}</span></li>)}
        </ol>
      )}

      <div className="run-actions">
        <Btn tone={col === 'grading' && run?.graded ? 'primary' : 'default'} icon={<MonitorPlay size={15} />} onClick={() => preview(!!run?.graded)}>{run?.graded ? '预览并打分' : '预览产物'}</Btn>
        {ws && <Btn icon={<FolderOpen size={14} />} onClick={() => void post('/api/open-folder', { ref: ws.ref }).catch((e) => toast.error(e.message))}>工作目录</Btn>}
        {ws && <CopyBtn text={() => texts?.prompt || ''} label="复制提示词" />}
        {(run || ws) && <Btn icon={<Bot size={15} />} onClick={() => void aiPrompt()} tip="复制给评分 Agent 的提示词（skills 路径 + wb CLI 步骤）">AI 评审提示词</Btn>}
        {/* 交付阶段及之后（登记 / 自动评分 / 复核完成）都能修订用时与成本：填错了不用回退重跑。
            仅有存储记录、没有工作区的运行（历史导入）同样可改 */}
        {(ws || run) && stage >= 3 && <Btn icon={<PencilLine size={14} />} onClick={() => setRevising(true)} tip="修订这次的用时与成本，保存后立即生效（不影响质量分）">修订</Btn>}
        <span className="grow" />
        {/* 与右键菜单同一套三种重评模式，避免两处行为不一致 */}
        {run && <Btn size="sm" tone="ghost" icon={busy ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} disabled={busy} tip={busy ? '正在登记 / 评分，完成后再重新评分' : '三种模式：仅重算 / 重跑探针 / 让 Agent 复审'} onClick={(e) => acts.open(e.currentTarget, row, { detail: true })}>{busy ? '评分中' : '重新评分'}</Btn>}
        <IconBtn label="更多操作：彻底停止 / 删除…" onClick={(e) => acts.open(e.currentTarget, row, { detail: true })}><Ellipsis size={16} /></IconBtn>
      </div>

      {ws && stage === 1 && (
        <Card className="mt"><div className="action-row"><div className="grow"><b>工作目录已就绪，尚未开始</b><div className="muted small">在 {ws.harness || 'Agent 软件'} 中打开 <code className="sel">{ws.workspace}</code>，粘贴提示词。</div></div>
          <Btn tone="primary" icon={<CirclePlay size={15} />} onClick={() => void act(() => post('/api/ws/start', { ref: ws.ref }), '已开始计时')}>开始计时</Btn></div></Card>
      )}
      {ws && stage === 2 && (
        <Card className="mt"><div className="action-row">
          <div className="timer"><div className="stack s"><span className="muted xs">开跑时间戳</span><span className={cls('clock', limitMs > 0 && elapsed > limitMs && 'bad')}>{ws.started_at ? new Date(ws.started_at).toLocaleTimeString('zh-CN', { hour12: false }) : '—'}</span><span className="muted xs">已过 {fmt.min(elapsed / 60000)} · 模型写出 FINAL_MESSAGE.md 时自动记结束</span></div>{limitMs > 0 && <div className="stack s"><Meter value={elapsed} max={limitMs} tone={elapsed > limitMs ? 'bad' : elapsed > limitMs * 0.8 ? 'warn' : 'accent'} w={200} /><span className="muted xs">上限 {task!.time_limit} 分钟</span></div>}</div>
          <div className="grow" />
          <Btn tone="ghost" icon={<TimerReset size={14} />} onClick={() => void act(() => post('/api/ws/patch', { ref: ws.ref, started_at: null }), '已重置计时')}>重置</Btn>
          <Btn tone="danger" icon={<OctagonX size={14} />} tip="作废本次运行并移入回收站，不参与任何评估；可在回收站恢复" onClick={() => void acts.discard(row, true)}>彻底停止</Btn>
          <Btn icon={<Square size={14} />} onClick={() => void acts.endTimer(ws.ref, { timed_out: limitMs > 0 && elapsed > limitMs })}>手动结束</Btn>
        </div></Card>
      )}
      {job && <ActivityBanner a={job} onRetry={job.job.kind === 'grade' && run ? regrade : undefined} />}
      {ws && stage === 3 && !busy && <FinishForm ws={ws} finalText={texts?.text || ''} onDone={() => void wb.refresh(['store', 'jobs'])}
        onReopen={!ws.detect?.final ? () => void acts.reopen(ws.ref) : undefined} />}
      {ws && stage === 4 && !job && (
        <Card className="mt"><div className="action-row"><div className="grow"><b>已登记，等待自动评分</b><div className="muted small">评分会运行隐藏测试、浏览器探针、ffprobe 等，可能需要几分钟。</div></div>
          <Btn tone="ghost" onClick={() => void wb.runJob({ kind: 'grade', runs: [run!.run_id], fast: true }, '快速评分')}>快速评分</Btn>
          <Btn tone="primary" onClick={() => void wb.runJob({ kind: 'grade', runs: [run!.run_id] }, '评分')}>开始评分</Btn></div></Card>
      )}

      <ContextAuditPanel row={row} prompt={texts?.prompt} />
      <div className="mt-l">
        <Tabs value={tab} onChange={setTab} tabs={[
          { value: 'score', label: '得分', count: run?.score?.pending.length || undefined, tone: 'warn' },
          ...(ws ? [{ value: 'deliver' as DTab, label: '交付检测' }, { value: 'prompt' as DTab, label: '提示词' }] : []),
          { value: 'final', label: '最后回复' }, { value: 'files', label: '文件' }, { value: 'usage', label: '用时与成本' }, { value: 'raw', label: '原始数据' },
        ]} />
        {tab === 'score' && (run?.score ? <ScorePanel run={run} items={task?.items || []} onPreview={() => preview(true)} /> : <Card><Empty title={run ? '尚未评分' : '尚未登记'}>{run ? '点击上方「开始评分」。' : '交付完成后登记到 bench-grader 即可自动评分。'}</Empty></Card>)}
        {tab === 'deliver' && ws && <DeliverPanel ws={ws} />}
        {tab === 'prompt' && ws && (texts ? <Card title="发给模型的提示词" sub={`留档于 ${ws.ref}.prompt.md`} extra={<CopyBtn text={texts.prompt} />}><pre className="prompt">{texts.prompt || '（没有找到提示词留档）'}</pre></Card> : null)}
        {tab === 'final' && <FinalPanel text={ws ? texts?.text || detail?.final_message || '' : detail?.final_message || ''} ws={ws} />}
        {tab === 'files' && <div className="stack">{ws && <FileBrowser root={`model/${ws.ref}`} title={`r${ws.index}（工作目录）`} />}{run && detail?.local && <FileBrowser root={run.dir} title="bench-grader 运行目录（交付物副本 + 评分证据）" height={380} />}</div>}
        {tab === 'usage' && <>{run && <RunEffCard run={run} ws={ws} />}<div className="mt" /><UsagePanel ws={ws} run={run} /></>}
        {tab === 'raw' && <pre className="prompt">{JSON.stringify({ workspace: ws, run, metrics: detail?.metrics }, null, 2)}</pre>}
      </div>
      {acts.historyModal}
      {revising && (ws || run) && <ReviseModal ws={ws} run={run} onClose={() => setRevising(false)} />}
    </div>
  );
}

/**
 * 修订用时与成本：交付及之后任何阶段都能改，保存立刻生效。
 * - 已登记（有 run）：用时走内建的用时核实（corrected），费用走直接估价（manual，优先级最高）；
 * - 未登记（只有工作区）：直接改 rN.run.json 里的 usage，登记时随 extra 带过去。
 * 只碰这两个数，不动质量分。
 */
function ReviseModal({ ws, run, onClose }: { ws?: WorkspaceRun; run?: StoreRun; onClose: () => void }) {
  const wb = useWb();
  const rate = useCnyRate();
  const wall = ws?.started_at && ws?.ended_at ? (Date.parse(ws.ended_at) - Date.parse(ws.started_at)) / 60000 : null;
  const runEff = run ? wb.agg?.run_eff?.[run.run_id] : undefined;
  const curMin = runEff?.minutes ?? ws?.usage?.active_min ?? wall ?? undefined;
  const curUsd = runEff?.cost_usd ?? ws?.usage?.cost_usd ?? undefined;
  const [min, setMin] = useState(curMin != null ? String(Number(curMin.toFixed(1))) : '');
  const [usd, setUsd] = useState<number | undefined>(curUsd ?? undefined);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const m = min.trim() === '' ? undefined : Number(min);
    if (m !== undefined && (!Number.isFinite(m) || m <= 0)) { toast.error('用时需要大于 0 的分钟数'); return; }
    setBusy(true);
    try {
      // 1) 用时：已登记走用时核实（corrected 优先级最高）；未登记改 usage.active_min
      if (m !== undefined) {
        if (run) await post('/api/eff/time-review', { run_id: run.run_id, status: 'corrected', minutes: m, reason: '运行页修订' });
        else if (ws) await post('/api/ws/patch', { ref: ws.ref, usage: { ...(ws.usage || {}), active_min: m } });
      }
      // 2) 费用：已登记走直接估价（manual）；未登记改 usage.cost_usd
      if (run) {
        if (usd !== runEff?.cost_usd) await post('/api/eff/cost', { run_id: run.run_id, cost_usd: usd ?? null, note: '运行页修订' });
      } else if (ws && usd !== ws.usage?.cost_usd) {
        await post('/api/ws/patch', { ref: ws.ref, usage: { ...(ws.usage || {}), cost_usd: usd, cost_estimated: usd != null, source: 'user' } });
      }
      await wb.refresh(['store', 'agg']);
      toast.ok('已修订，用时与成本立即生效');
      onClose();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} width={540} title="修订用时与成本"
      sub={`${ws?.tkey || run?.tkey} · r${ws?.index ?? run?.run_index ?? 1}｜保存后立即生效，只改速度与价格统计，不影响质量分`}
      footer={<><Btn tone="ghost" onClick={onClose}>取消</Btn><Btn tone="primary" busy={busy} onClick={() => void save()}>保存修订</Btn></>}>
      <div className="stack">
        <Field label="有效用时（分钟）" hint={wall != null ? `墙钟 ${fmt.min(wall)} · 留空表示不改` : '留空表示不改'}>
          <input type="number" step="0.1" min="0" value={min} onChange={(e) => setMin(e.target.value)} placeholder="例如 32.5" />
        </Field>
        <div className="form-grid">
          <CostFields usd={usd} onChange={setUsd} hint={`留空表示不改（也按日志估算）；1 美元 = ${rate} 人民币`} />
        </div>
        <p className="muted small">
          {run ? '这次已登记：用时记为「手动修正」，费用记为「直接填写」，优先级都高于日志与额度推算。' : '这次还没登记：改动会在登记时随用量一起提交。'}
        </p>
      </div>
    </Modal>
  );
}

function DeliverPanel({ ws }: { ws: WorkspaceRun }) {
  const d = ws.detect;
  if (!d) return <Card><Empty title="没有交付检测数据" /></Card>;
  return (
    <Card title="交付检测" sub={`每 3 秒扫描 · 最近修改 ${d.last_change ? fmt.ago(d.last_change) : '—'}`} extra={<Badge tone={d.done === d.total ? 'ok' : 'accent'}>{d.done}/{d.total}</Badge>}>
      <div className="deliv">
        <div className={cls('deliv-root mono', d.dir_exists && 'ok')}>{d.dir_exists ? <CircleCheck size={14} /> : <Hourglass size={14} />}{ws.deliverable_dir}/</div>
        {d.checks.map((c) => <div key={c.path} className={cls('deliv-f', c.ok && 'ok', c.optional && 'opt')}>{c.ok ? <CircleCheck size={14} /> : <Hourglass size={14} />}<span className="mono">{c.found || c.label}</span>{c.optional && <Badge>可选</Badge>}</div>)}
        <div className={cls('deliv-f fin', d.final && 'ok')}>{d.final ? <CircleCheck size={14} /> : <Hourglass size={14} />}<span className="mono">{FINAL_FILE}</span><span className="muted xs">{d.final ? '已导入为最后回复' : '模型写出后自动结束计时'}</span></div>
      </div>
      {ws.entry && <p className="muted small mt">预览入口：<code>{ws.entry}</code></p>}
    </Card>
  );
}

function FinishForm({ ws, finalText, onDone, onReopen }: { ws: WorkspaceRun; finalText: string; onDone: () => void; onReopen?: () => void }) {
  const wb = useWb();
  const prof = wb.store?.models.find((m) => m.vendor === ws.vendor && m.name === ws.model);
  const [final, setFinal] = useState(finalText);
  const [u, setU] = useState<Partial<Usage>>(ws.usage || {});
  const [timedOut, setTimedOut] = useState(!!ws.timed_out);
  const [harness, setHarness] = useState(ws.harness);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (finalText && !final) setFinal(finalText); }, [finalText]); // eslint-disable-line
  const num = (k: keyof Usage) => (e: { target: { value: string } }) => setU({ ...u, [k]: e.target.value === '' ? undefined : Number(e.target.value) });
  const wall = ws.started_at && ws.ended_at ? (Date.parse(ws.ended_at) - Date.parse(ws.started_at)) / 60000 : null;
  const submit = async (register: boolean, grade = true) => {
    setBusy(true);
    try {
      const clean = Object.fromEntries(Object.entries(u).filter(([, v]) => v !== undefined && v !== null && !Number.isNaN(v)));
      if (harness !== ws.harness) await post('/api/ws/patch', { ref: ws.ref, harness });
      await post('/api/ws/finish', { ref: ws.ref, at: ws.ended_at, final_message: final, usage: clean, timed_out: timedOut, register, grade });
      toast.ok(register ? '已提交登记' + (grade ? '，完成后自动评分' : '') : '已保存');
      onDone();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  const d = ws.detect;
  return (
    <Card className="mt" title={<span className="row gap-s"><CircleCheck size={16} className="tone-text-ok" />{ws.auto_finished ? '模型已交付（自动检测）' : '运行已结束'}</span>} sub={`墙钟 ${fmt.min(wall)}${d ? ` · 交付 ${d.done}/${d.total}` : ''}`}
      extra={onReopen && <Btn size="sm" tone="ghost" icon={<TimerReset size={13} />} tip="结束点错了、模型其实还在跑：清掉结束时间，开跑时间不变，等 FINAL_MESSAGE.md 自动记结束" onClick={onReopen}>撤销结束，继续计时</Btn>}>
      <div className="stack">
        <Field label="模型最后一条回复" hint={ws.auto_finished ? `已从 ${FINAL_FILE} 导入，可修改` : `也可以让模型写入工作目录下的 ${FINAL_FILE}`}>
          <textarea rows={6} value={final} onChange={(e) => setFinal(e.target.value)} placeholder="粘贴 Agent 的最终汇报…" />
        </Field>
        <div className="form-grid">
          <Field label="Harness"><HarnessPicker value={harness} onChange={setHarness} block /></Field>
        </div>
        {/* 三行：① 墙钟 + 有效时间 ② 输入 / 输出 / 缓存命中 ③ 费用（美元 · 人民币互斥）
            输入输出都不强制填；费用填了人民币就不用填美元，反之亦然 */}
        <div className="form-grid">
          <Field label="墙钟（分）" hint={wall ? `计时 ${wall.toFixed(1)}` : '留空按计时或日志'}><input type="number" step="0.1" value={u.wall_min ?? ''} onChange={num('wall_min')} placeholder={wall ? wall.toFixed(1) : ''} /></Field>
          <Field label="有效时间（分）"><input type="number" step="0.1" value={u.active_min ?? ''} onChange={num('active_min')} /></Field>
        </div>
        <div className="form-grid form-grid-4">
          <Field label="输入 token"><input type="number" value={u.input_tokens ?? ''} onChange={num('input_tokens')} placeholder="选填" /></Field>
          <Field label="输出 token"><input type="number" value={u.output_tokens ?? ''} onChange={num('output_tokens')} placeholder="选填" /></Field>
          <Field label="缓存命中（读）"><input type="number" value={u.cache_read_tokens ?? ''} onChange={num('cache_read_tokens')} placeholder="选填" /></Field>
          <Field label="缓存写入"><input type="number" value={u.cache_write_tokens ?? ''} onChange={num('cache_write_tokens')} placeholder="选填" /></Field>
        </div>
        <div className="form-grid">
          <CostFields usd={u.cost_usd} onChange={(v) => setU({ ...u, cost_usd: v })} hint="两项互斥，填一种即可；留空按 token × 单价估算" />
        </div>
        <label className="row gap-s small"><CheckBox checked={timedOut} onChange={setTimedOut} label="超时" />超出时间上限（记为超时）</label>
        {prof && <QuotaForm run={ws} model={prof} phase="after" />}
        {!ws.has_deliverable && <div className="alert warn"><TriangleAlert size={15} />交付目录 <code>{ws.deliverable_dir}/</code> 还不存在：登记会失败。</div>}
        <div className="row gap-s">
          <Btn tone="ghost" busy={busy} onClick={() => void submit(false)}>仅保存</Btn>
          <Btn busy={busy} onClick={() => void submit(true, false)}>登记（不评分）</Btn>
          <Btn tone="primary" busy={busy} onClick={() => void submit(true, true)}>登记并自动评分</Btn>
        </div>
      </div>
    </Card>
  );
}

function ScorePanel({ run, items, onPreview }: { run: StoreRun; items: SpecItem[]; onPreview: () => void }) {
  const wb = useWb();
  const s = run.score!;
  const [filter, setFilter] = useState<'all' | 'pending' | 'manual' | 'low'>(s.pending.length ? 'pending' : 'all');
  const specOf = (id: string) => items.find((i) => i.id === id);
  const rows = s.items.filter((i) => filter === 'all' || (filter === 'pending' && i.status === 'pending') || (filter === 'manual' && i.method !== 'auto') || (filter === 'low' && i.s != null && i.s < 0.5));
  const humanPending = s.items.filter((i) => i.status === 'pending' && i.method === 'human').length;
  return (
    <div className="stack">
      <Card>
        <div className="score-head">
          <div className="score-total"><Score v={s.total} big /><span className="muted xs">单次总分</span></div>
          <div className="grow stack s">
            <div className="row gap-s wrap">
              {s.gate_pass ? <Badge tone="ok" dot>门槛通过</Badge> : <Badge tone="bad" dot>门槛未过（记 0 分）</Badge>}
              {/* Tier0：以前这里完全不显示，用户只看到“40 分 + 未达标”，
                  读不出“这是可用性封顶值，真实加权是 92” */}
              {s.tier0_pass === false && <Badge tone="bad" dot>可用性未通过 · 已封顶{s.cap_value != null ? ` ${fmt.n(s.cap_value, 0)}` : ''}</Badge>}
              {s.capped && s.raw_total != null && s.raw_total > s.total + 0.01 && <Badge>原值 {fmt.n(s.raw_total, 2)}</Badge>}
              {s.passed ? <Badge tone="ok">达标</Badge> : <Badge tone="warn">未达标（&lt; {wb.spec?.cfg.pass_threshold}）</Badge>}
              {!s.complete && <Badge tone="warn">待评 {s.pending.length} 项</Badge>}
              {s.incomplete && <Badge tone="warn">评分不完整 · 已评 {fmt.pct(1 - (s.pending_weight_ratio ?? 0))}</Badge>}
              {s.low_confidence && <Badge>低可信 · N/A {fmt.pct(s.na_ratio)}</Badge>}
            </div>
            {!s.gate_pass && <ul className="gates">{s.gate_fail.map((g) => <li key={g.id}><TriangleAlert size={14} /><span><b className="mono">{g.id}</b> {g.desc} <span className="muted">（{String(g.value)}）</span></span></li>)}</ul>}
            {s.tier0_pass === false && (s.tier0_fail?.length ?? 0) > 0 && <ul className="gates">{s.tier0_fail!.map((g) => <li key={g.id}><TriangleAlert size={14} /><span><b className="mono">{g.id}</b> {g.desc} <span className="muted">（{String(g.value)}）</span></span></li>)}</ul>}
            <div className="chips">{Object.entries(s.dims).filter(([, v]) => v != null).map(([d, v]) => <span key={d} className="chip"><i className="dot" style={{ background: `var(--d-${d})` }} />{wb.spec?.dims.find((x) => x.id === d)?.name || d} <b className="mono">{fmt.n(v)}</b></span>)}</div>
            <div className="chips">{Object.entries(s.tiers).filter(([, v]) => v != null).map(([t, v]) => <span key={t} className="chip">{TIER_LABEL[t as keyof typeof TIER_LABEL] || t} <b className="mono">{fmt.n(v)}</b></span>)}</div>
            {s.scorer_version && <div className="muted xs">评分器 {s.scorer_version}{s.computed_at ? ` · 算于 ${fmt.time(s.computed_at)}` : ''}</div>}
          </div>
          {humanPending > 0 && <Btn tone="primary" icon={<MonitorPlay size={15} />} onClick={onPreview}>预览并打 {humanPending} 个人工项</Btn>}
        </div>
      </Card>
      <Seg value={filter} onChange={setFilter} options={[{ value: 'all', label: `全部 ${s.items.length}` }, { value: 'pending', label: `待评 ${s.pending.length}` }, { value: 'manual', label: '人工 / Agent' }, { value: 'low', label: '低分项' }]} />
      <Card pad={false}>
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th>编号</th><th>维度</th><th>层级</th><th>方式</th><th className="num">权重</th><th>检查内容</th><th className="num">得分</th></tr></thead>
          <tbody>{rows.map((i) => <ItemRow key={i.id} i={i} spec={specOf(i.id)} run={run} />)}</tbody>
        </table></div>
      </Card>
    </div>
  );
}

function ItemRow({ i, spec, run }: { i: ItemScore; spec?: SpecItem; run: StoreRun }) {
  const [open, setOpen] = useState(i.status === 'pending' && i.method === 'human');
  const manual = i.method !== 'auto';
  return (
    <>
      <tr className={cls(manual && 'clickable')} onClick={() => manual && setOpen(!open)}>
        <td className="mono small">{i.id}</td>
        <td><DimChip id={i.dim} /></td>
        <td className="small">{TIER_LABEL[i.tier]}</td>
        <td className="small">{METHOD_LABEL[i.method]}</td>
        <td className="num">{i.weight}</td>
        <td className="small">{i.desc}{i.value !== undefined && i.method === 'auto' && <span className="metric">值：{typeof i.value === 'object' ? JSON.stringify(i.value) : String(i.value)}</span>}{i.note && <span className="metric">{i.note}</span>}{i.na_reason && <span className="metric">N/A：{i.na_reason}</span>}</td>
        <td className="num">{i.status === 'scored' ? <span className="mono">{fmt.n(i.s, 2)}</span> : <Badge tone={i.status === 'pending' ? 'warn' : i.status === 'na' ? 'muted' : 'bad'}>{{ pending: '待评', na: 'N/A', missing: '缺失', scored: '' }[i.status]}</Badge>}</td>
      </tr>
      {open && manual && spec && (
        <tr className="sub-row"><td colSpan={7}>
          {spec.evidence && <div className="muted small">依据：{spec.evidence}</div>}
          <ItemScorer runId={run.run_id} item={spec} cur={run.manual[i.id]} by={i.method === 'agent' ? 'human (agent 项复核)' : 'human'} />
        </td></tr>
      )}
    </>
  );
}

function FinalPanel({ text, ws }: { text: string; ws?: WorkspaceRun }) {
  const [raw, setRaw] = useState(false);
  if (!text) return <Card><Empty title="没有最后一条回复">{ws ? `模型写出 ${FINAL_FILE} 后会自动导入，或在上方表单粘贴。` : '登记时未提供 final_message'}</Empty></Card>;
  return (
    <Card title="最后一条回复" extra={<><Seg size="xs" value={raw ? 'raw' : 'md'} onChange={(v) => setRaw(v === 'raw')} options={[{ value: 'md', label: '渲染' }, { value: 'raw', label: '原文' }]} /><CopyBtn text={text} size="sm" tone="ghost" /></>}>
      {raw ? <pre className="prompt">{text}</pre> : <div className="md"><Markdown text={text} /></div>}
    </Card>
  );
}

function UsagePanel({ ws, run }: { ws?: WorkspaceRun; run?: StoreRun }) {
  const u: Partial<Usage> = run?.usage || ws?.usage || {};
  const wall = ws?.started_at && ws?.ended_at ? (Date.parse(ws.ended_at) - Date.parse(ws.started_at)) / 60000 : null;
  return (
    <Card>
      <Kv rows={[
        ['墙钟时间', fmt.min(u.wall_min ?? wall)], ['有效时间', fmt.min(u.active_min)],
        ['费用', <>{fmt.usd(u.cost_usd)}{u.cost_estimated && <Badge>按单价估算{u.price_as_of ? ` · ${u.price_as_of}` : ''}</Badge>}</>],
        ['输入 / 输出 token', `${fmt.tokens(u.input_tokens)} / ${fmt.tokens(u.output_tokens)}`], ['缓存 读 / 写', `${fmt.tokens(u.cache_read_tokens)} / ${fmt.tokens(u.cache_write_tokens)}`],
        ['来源', u.source || '—'], ['匹配到的日志', u.log_files?.length ? u.log_files.join('\n') : '—'],
        ['缺失', u.missing?.length ? <span className="tone-text-warn">{u.missing.join('、')}</span> : '无'],
        ['计时', ws ? `${fmt.time(ws.started_at)} → ${fmt.time(ws.ended_at)}${ws.timed_out ? '（超时）' : ''}${ws.auto_finished ? ' · 自动结束' : ''}` : run ? `${fmt.time(run.started_at)} → ${fmt.time(run.ended_at)}` : '—'],
      ]} />
      <p className="muted small mt">优先级：登记时提供的用量 → harness 本地日志（Claude Code / Codex CLI / Gemini CLI）→ token × <code>config/prices.yaml</code> 单价估算。</p>
    </Card>
  );
}
