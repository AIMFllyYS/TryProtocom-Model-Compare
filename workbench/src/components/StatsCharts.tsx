// 排行榜 · 统计图：benchmark 常用的分布 / 两两胜率 / 难度 / 层级剖面 / 达标率 / 用时分布。
import { useMemo } from 'react';
import type { BoardRow } from '../../shared/types';
import { useWb } from '../state';
import { modelImageLabel } from '../lib/modelImageLabel';
import { fmt } from '../lib/format';
import { BoxPlot, Bars, ChartCard, Heatmap, HBars, seriesColor } from '../ui/charts';
import { useNamer } from './common';

const TIERS: { id: string; label: string }[] = [{ id: 'basic', label: '基础' }, { id: 'advanced', label: '进阶' }, { id: 'excellent', label: '卓越' }, { id: 'clean', label: '扣分项（越高越干净）' }];

export function StatsCharts({ board, color }: { board: BoardRow[]; color: (e: string) => string }) {
  const wb = useWb();
  const nm = useNamer();
  const agg = wb.agg!;
  const ents = useMemo(() => board.map((b) => b.entrant), [board]);
  const set = useMemo(() => new Set(ents), [ents]);
  const runs = useMemo(() => (wb.store?.runs || []).filter((r) => agg.run_eff?.[r.run_id] && set.has(r.entrant) && r.score), [wb.store, agg, set]);
  const label = (e: string) => nm.entrant(e);
  const labeled = (rows: BoardRow[]) => rows.map((r) => modelImageLabel(r, nm.blind ? label(r.entrant) : undefined, color(r.entrant)));

  // 两两胜率：在双方都测过的题上，按题均分比较（平局记半场）
  const win = useMemo(() => {
    const m = new Map<string, { v: number; n: number }>();
    const byE = new Map<string, Map<string, number>>();
    for (const t of agg.tasks) { if (!byE.has(t.entrant)) byE.set(t.entrant, new Map()); byE.get(t.entrant)!.set(t.task, t.mean); }
    for (const a of ents) for (const b of ents) {
      if (a === b) continue;
      const A = byE.get(a), B = byE.get(b);
      if (!A || !B) continue;
      let w = 0, n = 0;
      for (const [tk, va] of A) { const vb = B.get(tk); if (vb == null) continue; n++; w += va > vb ? 1 : va === vb ? 0.5 : 0; }
      if (n) m.set(`${a}\u0000${b}`, { v: (100 * w) / n, n });
    }
    return m;
  }, [agg, ents]);

  const top = ents.slice(0, 6);
  const tierMean = (e: string, t: string) => {
    const xs = agg.tasks.filter((x) => x.entrant === e).map((x) => x.tiers?.[t]).filter((v): v is number => typeof v === 'number');
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };
  const taskRows = agg.tkeys.map((tk) => ({ id: tk, label: tk, color: 'var(--accent)', values: agg.tasks.filter((t) => t.task === tk && set.has(t.entrant)).map((t) => t.mean) }));

  return (
    <div className="grid g-2 mt">
      <ChartCard title="分数分布" exportModels={labeled(board.filter((b) => runs.some((r) => r.entrant === b.entrant)))} sub="每次运行的总分：箱 = 四分位，竖线 = 中位数，点 = 单次运行。比只看均值更能看出稳定性">
        <BoxPlot rows={ents.map((e) => ({ id: e, label: label(e), color: color(e), values: runs.filter((r) => r.entrant === e).map((r) => r.score!.total) }))} min={0} max={100} xLabel="单次运行总分" />
      </ChartCard>
      <ChartCard title="两两胜率矩阵" exportModels={labeled(board)} sub="行对列：在双方都测过的题上，行的题均分更高的比例（平局记半场）。数字 = 胜率 %，悬停看共同题数">
        <Heatmap rows={ents.map((e, i) => ({ id: e, label: `${i + 1}. ${label(e)}` }))} cols={ents.map((e, i) => ({ id: e, label: String(i + 1) }))} rowW={230} cell={Math.max(34, Math.min(56, 560 / Math.max(1, ents.length)))}
          value={(r, c) => win.get(`${r}\u0000${c}`)?.v ?? null}
          text={(r, c, v) => (r === c ? '—' : v == null ? '·' : `${Math.round(v)}${(win.get(`${r}\u0000${c}`)?.n ?? 0) < 3 ? '?' : ''}`)} />
      </ChartCard>
      <ChartCard title="题目难度与区分度" sub="每道题上各参赛者的题均分：整体偏低 = 难，箱越宽 = 越能拉开差距">
        <BoxPlot rows={taskRows} min={0} max={100} xLabel="参赛者题均分" />
      </ChartCard>
      <ChartCard title="层级得分剖面" exportModels={labeled(board.slice(0, top.length))} sub={`前 ${top.length} 名在基础 / 进阶 / 卓越检查项上的平均得分率：区分“基本功扎实”和“上限高”`}>
        <Bars cats={TIERS.map((t) => ({ id: t.id, label: t.label }))} series={top.map((e, i) => ({ key: e, label: label(e), color: color(e) || seriesColor(i), values: Object.fromEntries(TIERS.map((t) => [t.id, tierMean(e, t.id)])) }))} />
      </ChartCard>
      <ChartCard title="达标率" exportModels={labeled(board)} sub={`单次运行总分 ≥ ${wb.spec?.cfg.pass_threshold ?? 60} 的比例`}>
        <HBars width={620} rows={board.map((b) => ({ id: b.entrant, label: label(b.entrant).slice(0, 14), value: b.pass_rate * 100, color: color(b.entrant), note: `${b.runs} 次运行` }))} />
      </ChartCard>
      <ChartCard title="用时分布" exportModels={labeled(board.filter((b) => runs.some((r) => r.entrant === b.entrant && agg.run_eff?.[r.run_id]?.minutes != null)))} sub="计入统计的单次用时（对数刻度）；待核实 / 已排除的不在图里">
        <BoxPlot log rows={ents.map((e) => ({ id: e, label: label(e), color: color(e), values: runs.filter((r) => r.entrant === e).map((r) => agg.run_eff![r.run_id].minutes).filter((v): v is number => v != null) }))} xLabel="单次用时（对数）" fmtV={(v) => fmt.min(v)} />
      </ChartCard>
    </div>
  );
}
