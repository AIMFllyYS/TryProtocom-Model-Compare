// 人工评分自动流转队列：按 v1/v2 套题隔离，同模型优先从近到远（到旧回绕），评完该模型后跨模型从近到远（到旧回绕）。
import type { SpecTask, StoreRun, WorkspaceRun } from './types';
import { suiteOfRun } from './v2';

export type NextHumanRunReason = 'same-model' | 'same-model-wrap' | 'next-model' | 'next-model-wrap';

export interface NextHumanRun {
  run: StoreRun;
  ws?: WorkspaceRun;
  reason: NextHumanRunReason;
  sameModelRemaining: number;
  totalRemaining: number;
}

export function hasPendingHuman(run?: StoreRun): boolean {
  return !!run?.score?.items.some((item) => item.method === 'human' && item.status === 'pending');
}

export function modelKeyOf(run: Pick<StoreRun, 'vendor' | 'model'>): string {
  return `${run.vendor || ''}\u0000${run.model}`;
}

function parseTs(value?: string | null): number {
  if (!value) return 0;
  const ts = Date.parse(value);
  return Number.isFinite(ts) ? ts : 0;
}

export function runTimestamp(run: StoreRun, ws?: WorkspaceRun): number {
  return (
    parseTs(ws?.started_at) ||
    parseTs(ws?.created_at) ||
    parseTs(run.started_at) ||
    parseTs(run.ended_at) ||
    parseTs(run.date)
  );
}

interface RunEntry {
  run: StoreRun;
  ws?: WorkspaceRun;
  ts: number;
}

export function compareRunsRecentFirst(a: RunEntry, b: RunEntry): number {
  if (b.ts !== a.ts) return b.ts - a.ts;
  const tkeyCmp = b.run.tkey.localeCompare(a.run.tkey, 'en', { numeric: true });
  if (tkeyCmp !== 0) return tkeyCmp;
  const idxCmp = (b.run.run_index ?? 0) - (a.run.run_index ?? 0);
  if (idxCmp !== 0) return idxCmp;
  return a.run.run_id.localeCompare(b.run.run_id);
}

function compareModelAnchor(
  a: { modelKey: string; anchorTs: number },
  b: { modelKey: string; anchorTs: number },
): number {
  if (b.anchorTs !== a.anchorTs) return b.anchorTs - a.anchorTs;
  return a.modelKey.localeCompare(b.modelKey, 'en');
}

export function findNextHumanRun(
  currentRunId: string,
  runs: StoreRun[],
  workspaces: WorkspaceRun[],
  tasks: SpecTask[] = [],
): NextHumanRun | null {
  const current = runs.find((r) => r.run_id === currentRunId);
  if (!current) return null;

  const wsByRef = new Map<string, WorkspaceRun>();
  const wsByRunId = new Map<string, WorkspaceRun>();
  for (const w of workspaces) {
    if (w.discarded) continue;
    wsByRef.set(w.ref, w);
    if (w.grader_run_id && !wsByRunId.has(w.grader_run_id)) wsByRunId.set(w.grader_run_id, w);
  }
  const wsOf = (run: StoreRun): WorkspaceRun | undefined =>
    (run.ws_ref ? wsByRef.get(run.ws_ref) : undefined) || wsByRunId.get(run.run_id);

  const suite = tasks.length ? suiteOfRun(current, tasks) : null;
  const inSuite = (r: StoreRun) => !suite || suiteOfRun(r, tasks) === suite;
  const toEntry = (run: StoreRun): RunEntry => {
    const ws = wsOf(run);
    return { run, ws, ts: runTimestamp(run, ws) };
  };

  const currentEntry = toEntry(current);
  const currentModelKey = modelKeyOf(current);

  const eligible: RunEntry[] = [];
  let currentModelAnchorTs = currentEntry.ts;

  for (const r of runs) {
    if (!inSuite(r)) continue;
    const entry = r.run_id === currentRunId ? currentEntry : toEntry(r);
    if (modelKeyOf(r) === currentModelKey && entry.ts > currentModelAnchorTs) {
      currentModelAnchorTs = entry.ts;
    }
    if (r.run_id !== currentRunId && hasPendingHuman(r)) {
      eligible.push(entry);
    }
  }

  if (!eligible.length) return null;

  // 1) 同模型优先：沿当前位置继续从近到远；已到最旧则回绕补齐本模型剩余较新项
  const sameModel = eligible.filter((e) => modelKeyOf(e.run) === currentModelKey).sort(compareRunsRecentFirst);
  if (sameModel.length) {
    const older = sameModel.find((e) => compareRunsRecentFirst(currentEntry, e) < 0);
    const chosen = older ?? sameModel[0];
    return {
      run: chosen.run,
      ws: chosen.ws,
      reason: older ? 'same-model' : 'same-model-wrap',
      sameModelRemaining: sameModel.length,
      totalRemaining: eligible.length,
    };
  }

  // 2) 跨模型衔接：按模型最近待评时间锚点从近到远；已到最旧模型则回绕到最新待评模型
  const byModel = new Map<string, RunEntry[]>();
  for (const e of eligible) {
    const k = modelKeyOf(e.run);
    const list = byModel.get(k);
    if (list) list.push(e);
    else byModel.set(k, [e]);
  }
  const modelCandidates = [...byModel.entries()]
    .map(([modelKey, list]) => {
      list.sort(compareRunsRecentFirst);
      return { modelKey, anchorTs: list[0].ts, runs: list };
    })
    .sort(compareModelAnchor);

  const currentAnchor = { modelKey: currentModelKey, anchorTs: currentModelAnchorTs };
  const olderModel = modelCandidates.find((m) => compareModelAnchor(currentAnchor, m) < 0);
  const chosenModel = olderModel ?? modelCandidates[0];
  const chosen = chosenModel.runs[0];

  return {
    run: chosen.run,
    ws: chosen.ws,
    reason: olderModel ? 'next-model' : 'next-model-wrap',
    sameModelRemaining: 0,
    totalRemaining: eligible.length,
  };
}
