// 用量核实：用时核实（超长 / 过短）、费用补录、额度读数，以及用时 / 费用的覆盖情况。速度与价格统计只用这里确认过的数据。
import { useMemo, useState } from 'react';
import { Gauge, Wallet } from 'lucide-react';
import { BOARD_VIEWS, type StoreRun } from '../../shared/types';
import { post } from '../api';
import { useWb } from '../state';
import { fmt } from '../lib/format';
import { useLocal } from '../lib/router';
import { Badge, Btn, Card, Empty, Seg, Select, Stat, confirmDialog } from '../ui/kit';
import { toast } from '../ui/toast';
import { useNamer } from '../components/common';
import { EffTable, QuotaLedger, TimeReviewList } from '../components/Efficiency';

export default function Usage() {
  const wb = useWb();
  const agg = wb.agg;
  const runEff = agg?.run_eff || {};
  const runs = useMemo(() => (wb.store?.runs || []).filter((r) => runEff[r.run_id]), [wb.store, agg]); // eslint-disable-line
  const n = runs.length;
  const withTime = runs.filter((r) => runEff[r.run_id].minutes != null).length;
  const withCost = runs.filter((r) => runEff[r.run_id].cost_usd != null).length;
  const flags = agg?.time_flags || [];
  const st = (s: string) => flags.filter((f) => f.status === s).length;
  const inferred = runs.filter((r) => runEff[r.run_id].time_source === 'timestamp' && runEff[r.run_id].minutes != null).length;
  const subs = (wb.store?.models || []).filter((m) => m.billing?.mode !== 'token' && m.billing?.mode !== 'free');
  const [qm, setQm] = useLocal<string>('usage.quota_model', '');
  const qModel = subs.find((m) => `${m.vendor}/${m.name}` === qm) || subs[0];

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-head-t">
          <div className="eyebrow">速度与价格的数据来源</div>
          <h1 className="page-title">用量核实</h1>
          <div className="row gap-s" style={{ flexWrap: 'wrap', margin: '6px 0' }}>
            <Seg value={wb.view} onChange={wb.setView} options={BOARD_VIEWS.map((x) => ({ value: x.id, label: x.label }))} />
            <span className="muted small">按题库分开核实；切换视图看另一套题</span>
          </div>
          <p className="page-sub">单次用时超过 5 小时（或不足 30 秒）进入核实，由你决定纳入、不纳入（计入相对不确定性）或修正；费用没记录就是“未记录”，可以随时补填估算价或额度读数。质量分不受这里任何操作影响。</p>
        </div>
      </div>

      <div className="grid g-4">
        <Stat label="用时待核实" icon={<Gauge size={13} />} value={st('pending')} tone={st('pending') ? 'warn' : 'ok'} sub={`已排除 ${st('exclude')} · 已修正 ${st('corrected')} · 核实后纳入 ${st('include')}`} />
        <Stat label="用时覆盖" value={n ? fmt.pct(withTime / n) : '—'} sub={`${withTime}/${n} 次运行 · 其中 ${inferred} 次按开始/结束时刻推算`} />
        <Stat label="费用覆盖" icon={<Wallet size={13} />} value={n ? fmt.pct(withCost / n) : '—'} tone={n && withCost / n < 0.5 ? 'warn' : undefined} sub={`${withCost}/${n} 次运行有费用记录`} />
        <Stat label="订阅额度模型" value={subs.length} sub="可记录额度读数，按时间分摊费用" />
      </div>

      <TimeReviewList />
      <CostBackfill runs={runs} />

      {subs.length > 0 && qModel && (
        <div className="mt-l">
          <div className="row gap-s"><span className="muted small">额度读数模型：</span><Select size="sm" value={`${qModel.vendor}/${qModel.name}`} onChange={setQm} options={subs.map((m) => ({ value: `${m.vendor}/${m.name}`, label: `${m.display || m.name}${m.billing?.plan ? ' · ' + m.billing.plan : ''}` }))} /></div>
          <QuotaLedger key={`${qModel.vendor}/${qModel.name}`} model={qModel} />
        </div>
      )}

      {agg && agg.board.length > 0 && <EffTable rows={agg.board} />}
    </div>
  );
}

/** 费用补录：未记录费用的运行，逐条或按参赛者批量填写估算价 */
function CostBackfill({ runs }: { runs: StoreRun[] }) {
  const wb = useWb();
  const nm = useNamer();
  const runEff = wb.agg?.run_eff || {};
  const missing = runs.filter((r) => runEff[r.run_id].cost_usd == null);
  const ents = [...new Set(missing.map((r) => r.entrant))].sort();
  const [ent, setEnt] = useState<string>('');
  const cur = ent && ents.includes(ent) ? ent : ents[0] || '';
  const list = missing.filter((r) => r.entrant === cur).sort((a, b) => a.tkey.localeCompare(b.tkey));
  const [vals, setVals] = useState<Record<string, string>>({});
  const [bulk, setBulk] = useState('');
  const save = async (ids: string[], v: number, note: string) => {
    await post('/api/eff/cost', { run_ids: ids, cost_usd: v, note });
    await wb.refresh(['store', 'agg']);
  };
  const one = async (r: StoreRun) => {
    const v = Number(vals[r.run_id]);
    if (!Number.isFinite(v) || v < 0) { toast.error('需要非负的美元数'); return; }
    try { await save([r.run_id], v, '用量核实页补录'); toast.ok('已保存'); } catch (e: any) { toast.error(e.message); }
  };
  const all = async () => {
    const v = Number(bulk);
    if (bulk.trim() === '' || !Number.isFinite(v) || v < 0) { toast.error('需要非负的美元数'); return; }
    if (!(await confirmDialog({ title: `给 ${nm.entrant(cur)} 的 ${list.length} 次未记录运行都填 $${v}？`, body: '记为“直接填写（估算）”，会抬高费用的相对不确定性；之后可在每次运行的“用量”页单独修改或清除。', ok: '全部填写' }))) return;
    try { await save(list.map((r) => r.run_id), v, '按参赛者批量估算'); setBulk(''); toast.ok('已填写'); } catch (e: any) { toast.error(e.message); }
  };
  return (
    <Card title={<span className="row gap-s"><Wallet size={15} />费用补录</span>} pad={false} className="mt-l"
      sub={missing.length ? `${missing.length} 次运行没有费用记录。可以填直接估算的价格（每次运行），订阅制也可以在下方记额度读数自动分摊` : '所有运行都有费用记录'}
      extra={ents.length > 0 && <Select size="sm" value={cur} onChange={setEnt} options={ents.map((e) => ({ value: e, label: `${nm.entrant(e)}（${missing.filter((r) => r.entrant === e).length}）` }))} />}>
      {!list.length ? <Empty title="没有需要补录的运行" /> : (
        <>
          <div className="row gap-s" style={{ padding: '10px 14px' }}>
            <span className="small muted">按参赛者批量：每次运行</span>
            <input className="input" type="number" step="0.001" min="0" value={bulk} onChange={(e) => setBulk(e.target.value)} placeholder="美元" style={{ maxWidth: 120 }} />
            <Btn size="sm" onClick={() => void all()}>填给这 {list.length} 次</Btn>
          </div>
          <div className="tbl-wrap" style={{ maxHeight: 420 }}><table className="tbl compact">
            <thead><tr><th>题目</th><th>运行</th><th className="num">计入用时</th><th>说明</th><th>估算价（美元）</th><th /></tr></thead>
            <tbody>{list.map((r) => {
              const x = runEff[r.run_id];
              return (
                <tr key={r.run_id}>
                  <td className="mono">{r.tkey}</td>
                  <td className="mono small">{nm.blind ? '—' : r.run_id}</td>
                  <td className="num">{fmt.min(x.minutes)}</td>
                  <td className="small muted">{x.cost_note || <Badge>未记录</Badge>}</td>
                  <td><input className="input sm" type="number" step="0.001" min="0" value={vals[r.run_id] ?? ''} onChange={(e) => setVals({ ...vals, [r.run_id]: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') void one(r); }} style={{ maxWidth: 110 }} /></td>
                  <td><Btn size="xs" tone="tinted" disabled={!vals[r.run_id]} onClick={() => void one(r)}>保存</Btn></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        </>
      )}
    </Card>
  );
}
