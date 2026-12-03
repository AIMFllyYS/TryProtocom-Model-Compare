// 一次性自测：node --test（由 esbuild 打包后运行，不启动任何服务）
import test from 'node:test';
import './workspace-harness.test';
import './context-policy.test';
import assert from 'node:assert/strict';
import { inferVendor, parseModelInput, iconFor, suggestHarness, harnessGroup } from '../shared/vendors';
import { runHeader, buildRunPrompt, reviewPrompt } from '../shared/prompt';
import { DELIVERABLES, evalDeliverable } from '../shared/deliverables';
import { settleQuota, unitPrice } from '../shared/quota';
import { activityOf, activityOfJob, isBusy, FAIL_WINDOW, parseProgress, petJobs } from '../shared/activity';
import type { JobInfo } from '../shared/types';
import type { StoreRun, WorkspaceRun, SpecTask } from '../shared/types';
import { bestArtifactRun, artifactTaskKeys, artifactChoices, workspaceForRun, choosePreview } from '../shared/artifact-selection';
import { findNextHumanRun, hasPendingHuman } from '../shared/scoring-queue';

test('产物对比：最高分、同分较早轮次、零分、未评分与 harness/变体隔离', () => {
  const run = (id: string, total: number | null, index: number, extra: Partial<StoreRun> = {}) => ({ run_id: id, entrant: 'M @ H', tkey: 'T03A', run_index: index, score: total == null ? null : { total }, ...extra } as StoreRun);
  const runs = [run('r3', 90, 3), run('r1', 70, 1), run('r2', 90, 2), run('other-harness', 100, 1, { entrant: 'M @ Other' }), run('variant-c', 100, 1, { tkey: 'T03C' })];
  assert.equal(bestArtifactRun(runs, 'M @ H', 'T03A')?.run_id, 'r2');
  assert.equal(bestArtifactRun([run('ungraded', null, 1), run('zero', 0, 2)], 'M @ H', 'T03A')?.run_id, 'zero');
  assert.equal(bestArtifactRun([run('ungraded', null, 1), run('invalid', NaN, 2)], 'M @ H', 'T03A'), undefined);
  assert.deepEqual(runs.map((r) => r.run_id), ['r3', 'r1', 'r2', 'other-harness', 'variant-c']);
});

test('产物目录：全部题目顺序、变体分行、工作区关联去重、作废排除', () => {
  const tasks = [{ id: 'T03', variants: { C: {}, A: {} } }, { id: 'T02', variants: {} }, { id: 'T01', variants: {} }] as SpecTask[];
  assert.deepEqual(artifactTaskKeys(tasks, ['T08', 'T02']), ['T01', 'T02', 'T03A', 'T03C', 'T08']);
  const ws = [{ ref: 'V/M/T01/r1', grader_run_id: 'one' }, { ref: 'V/M/T02/r1', grader_run_id: null }, { ref: 'discarded', discarded: { at: 'today' } }] as WorkspaceRun[];
  const runs = [{ run_id: 'one', ws_ref: null }, { run_id: 'two', ws_ref: 'V/M/T02/r1' }, { run_id: 'orphan' }] as StoreRun[];
  assert.equal(workspaceForRun(runs[0], ws), ws[0]);
  assert.equal(workspaceForRun(runs[1], ws), ws[1]);
  assert.deepEqual(artifactChoices(ws, runs).map((e) => e.key), ['ws:V/M/T01/r1', 'ws:V/M/T02/r1', 'run:orphan']);
});

test('预览按题目类型打开：视频题播成片，页面题打开 HTML', () => {
  const review = { review_video: 'bench-data/runs/x/review.mp4', capture_orbit: 'bench-data/runs/x/orbit.webm' };
  assert.deepEqual(choosePreview({ task: 'V01', ref: 'OpenAI/M/V01/r1', entry: 'pelican/index.html', artifacts: review }), { kind: 'static', body: { ref: 'OpenAI/M/V01/r1', entry: 'pelican/index.html' } });
  assert.deepEqual(choosePreview({ task: 'T02', ref: 'OpenAI/M/T02/r1', entry: 'mc-sol-luna/index.html', artifacts: review }), { kind: 'static', body: { ref: 'OpenAI/M/T02/r1', entry: 'mc-sol-luna/index.html' } });
  assert.deepEqual(choosePreview({ task: 'V07', ref: 'OpenAI/M/V07A/r1', entry: 'tempo-promo/tempo-promo.mp4', deliverableDir: 'tempo-promo', artifacts: review }), { kind: 'static', body: { ref: 'OpenAI/M/V07A/r1', entry: 'tempo-promo/index.html' } });
  assert.deepEqual(choosePreview({ task: 'T03', ref: 'OpenAI/M/T03C/r1', entry: 'tempo-promo/index.html', artifacts: { video: 'bench-data/runs/t03/tempo.mp4' } }), { kind: 'static', body: { ref: 'OpenAI/M/T03C/r1', entry: 'tempo-promo/index.html' } });
  assert.deepEqual(choosePreview({ task: 'V08', ref: 'OpenAI/M/V08/r1', entry: 'aether9-promo/index.html', deliverableDir: 'aether9-promo', artifacts: review }), { kind: 'video', path: 'model/OpenAI/M/V08/r1/aether9-promo/final.mp4' });
  assert.deepEqual(choosePreview({ task: 'T04', ref: 'OpenAI/M/T04/r1', entry: 'aether9-promo/renders/master.mp4', artifacts: review }), { kind: 'video', path: 'model/OpenAI/M/T04/r1/aether9-promo/renders/master.mp4' });
  assert.deepEqual(choosePreview({ task: 'T04', artifacts: { ...review, video: 'bench-data/runs/t04/final.mp4' } }), { kind: 'video', path: 'bench-data/runs/t04/final.mp4' });
  assert.equal(choosePreview({ task: 'V07', artifacts: review, runDir: 'bench-data/runs/v07' }).kind, 'static');
  assert.equal(choosePreview({ task: 'V01', artifacts: { review_video: 'D:/abs/review.mp4' } }).kind, 'none');
});

test('供应商推断', () => {
  const cases: [string, string | null][] = [['GPT-6.1-Sol', 'OpenAI'], ['o4-mini', 'OpenAI'], ['claude-opus-5.5', 'Anthropic'], ['Gemini-3.5-Pro', 'Google'], ['DeepSeek-V4', 'DeepSeek'],
    ['Qwen4-Coder', 'Alibaba'], ['GLM-5', 'Zhipu'], ['Kimi-K3', 'Moonshot'], ['grok-5', 'xAI'], ['Doubao-Seed-2', 'ByteDance'], ['MiniMax-M3', 'MiniMax'], ['MiMo-2', 'Xiaomi'], ['foo-bar', null]];
  for (const [n, v] of cases) assert.equal(inferVendor(n)?.id ?? null, v, n);
  assert.deepEqual(parseModelInput('OpenAI/GPT-6.1-Sol'), { vendor: 'OpenAI', name: 'GPT-6.1-Sol', inferred: false });
  assert.deepEqual(parseModelInput('claude-opus-5.5'), { vendor: 'Anthropic', name: 'claude-opus-5.5', inferred: true });
  assert.equal(iconFor('Anthropic', 'claude-opus-5.5'), 'claude');
  assert.equal(iconFor('OpenAI', 'GPT-6.1-Sol'), 'openai');
});

test('harness 推荐', () => {
  assert.equal(suggestHarness('OpenAI', ['deepseek-harness', 'claude-code'])?.id, 'deepseek-harness');
  assert.equal(suggestHarness('Anthropic', ['deepseek-harness', 'claude-code'])?.id, 'claude-code');
  assert.equal(suggestHarness('Anthropic', ['deepseek-harness', 'claude-code'], 'deepseek-harness')?.id, 'deepseek-harness');
  assert.equal(suggestHarness('X', [])?.id ?? null, null);
});

test('运行约定头', () => {
  const h = runHeader({ bench: 'Coding Bench v1.0', taskId: 'T05', taskName: 'x', variant: null, runIndex: 2, workspace: 'D:\\m\\OpenAI\\GPT\\T05\\r2', deliverableDir: 'aether9-site', timeLimit: 120, materials: [] });
  assert.match(h, /D:\\m\\OpenAI\\GPT\\T05\\r2/);
  assert.match(h, /`aether9-site\/`/);
  assert.match(h, /aether9-site\/dist\/index\.html/);
  assert.match(h, /FINAL_MESSAGE\.md/);
  assert.match(h, /120 分钟/);
  const t8 = runHeader({ bench: 'b', taskId: 'T08', taskName: 'x', variant: null, runIndex: 1, workspace: 'W', deliverableDir: 'studyspot-legacy', timeLimit: 60, materials: ['materials/studyspot-legacy/'] });
  assert.match(t8, /直接修改工作目录中已有的 `studyspot-legacy\/`/);
  assert.match(t8, /预置素材/);
  const p = buildRunPrompt('原文\n【A 组】a\n【C 组】c\n', { bench: 'b', taskId: 'T03', taskName: 'x', variant: 'A', runIndex: 1, workspace: 'W', deliverableDir: 'tempo-promo', timeLimit: 60, materials: [] });
  assert.ok(p.text.includes('【A 组】a') && !p.text.includes('【C 组】c'));
  assert.ok(!buildRunPrompt('原文', { bench: 'b', taskId: 'T01', taskName: 'x', variant: null, runIndex: 1, workspace: 'W', deliverableDir: 'pelican-bike', timeLimit: 60, materials: [] }, { header: false }).text.includes('运行约定'));
});

test('运行约定头（v2）：契约 / 愿望、软时限、无聊天式输出约束；v1 保持不变', () => {
  const base = { bench: 'Coding Bench v2.0', taskId: 'T05', taskName: 'x', variant: null, runIndex: 1, workspace: 'W', deliverableDir: 'aether9-site', timeLimit: 90, materials: [] as string[] };
  const v2 = runHeader({ ...base, suite: 'v2' });
  assert.match(v2, /契约/); assert.match(v2, /愿望/);
  assert.match(v2, /软时限/); assert.doesNotMatch(v2, /时间上限/);
  assert.match(v2, /内容、长度和格式都不限/);
  assert.match(v2, /\n6\. \*\*自检\*\*/);
  const v1 = runHeader(base);
  assert.match(v1, /时间上限/); assert.doesNotMatch(v1, /软时限|愿望/);
  const withMat = runHeader({ ...base, suite: 'v2', materials: ['materials/assets/'] });
  assert.match(withMat, /\n7\. \*\*自检\*\*/);
});

test('harness 能力分组', () => {
  assert.equal(harnessGroup('Claude Code'), 'terminal');
  assert.equal(harnessGroup('Antigravity'), 'ide');
  assert.equal(harnessGroup('Codex 桌面版'), 'desktop');
  assert.equal(harnessGroup('Claude Web Chat + local command relay'), 'chat-relay');
  assert.equal(harnessGroup('某个没登记的'), 'other');
});

test('交付检测', () => {
  const files = new Set(['aether9-site', 'aether9-site/package.json', 'aether9-site/pnpm-lock.yaml']);
  const c = evalDeliverable(DELIVERABLES.T05, (p) => files.has(p), () => []);
  assert.deepEqual(c.map((x) => x.ok), [true, true, false]);
  assert.equal(c[1].found, 'pnpm-lock.yaml');
  const v = evalDeliverable(DELIVERABLES.T03, () => false, () => ['a.MP4']);
  assert.equal(v[1].ok, true);
});

test('额度换算', () => {
  const b = { mode: 'subscription' as const, unit: '%', monthly_fee: 200, monthly_quota: 100 };
  assert.equal(unitPrice(b), 2);
  assert.deepEqual(settleQuota({ unit: '%', before: 80, after: 65 }, b), { used: 15, cost_usd: 30 });
  assert.deepEqual(settleQuota({ unit: '美元', before: 10, after: 7.5 }, null), { used: 2.5, cost_usd: 2.5 });
  assert.deepEqual(settleQuota({ unit: '次', before: 50 }, b), { used: null, cost_usd: null });
  assert.equal(unitPrice({ mode: 'token' }), null);
});

test('AI 评审提示词', () => {
  const t = reviewPrompt({ root: 'D:\\r', bench: 'b', scope: { run_id: null, ref: 'OpenAI/G/T05/r1', task: 'T05' } });
  assert.match(t, /\.agents\/skills\/bench-workbench\/SKILL\.md/);
  assert.match(t, /D:\\r\\skills\\bench-grader\\SKILL\.md/);
  assert.match(t, /wb run register OpenAI\/G\/T05\/r1/);
  assert.match(reviewPrompt({ root: '/r', bench: 'b', scope: 'all', pendingAgent: 5 }), /当前 5 项/);
});


test('回收站：作废的运行移出所有评估入口，可恢复，永久删除只清理本次运行', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { Workspaces } = await import('../server/workspaces');
  const { StoreFile } = await import('../server/store');
  const { aggregate } = await import('../shared/aggregate');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-trash-'));
  try {
    const ws = new Workspaces(path.join(tmp, 'model'));
    const store = new StoreFile(path.join(tmp, 'store.json'));
    const models = [ws.upsertModel({ vendor: 'OpenAI', name: 'GPT-X' })];
    store.data.models = models;
    const sync = () => store.syncFrom([], models, ws.listRuns(models));
    const task = { id: 'T01', variants: {}, deliverable: 'pelican-bike' } as any;
    const mk = () => ws.createRun({ vendor: 'OpenAI', model: 'GPT-X', task, variant: null, harness: 'Codex', taskDir: path.join(tmp, 'no-task'), prompt: 'p' });
    const r1 = mk(), r2 = mk();
    assert.equal(r2.index, 2);
    // r1 已登记评分（模拟 bench-grader 快照里的记录）
    ws.patchRun(r1.ref, { grader_run_id: 'T01-aaaa' });
    const storeRun = { run_id: 'T01-aaaa', task: 'T01', variant: null, tkey: 'T01', model: 'GPT-X', vendor: 'OpenAI', harness: 'Codex', entrant: 'GPT-X @ Codex', run_index: 1, date: null, alias: null, ws_ref: r1.ref, graded: true, score: null, usage: {}, manual: {}, artifacts: {}, notes: [], dir: '', has_final_message: false, synced_at: '' } as any;
    store.data.runs = [storeRun];
    sync();
    assert.equal(store.data.workspaces.length, 2);

    // 作废 r2（误点的第二次发车）和已登记的 r1
    ws.patchRun(r2.ref, { discarded: { at: '2026-09-30T12:40:00.000Z', stopped: true, from: '进行中', set_ended: true }, ended_at: '2026-09-30T12:40:00.000Z' });
    ws.patchRun(r1.ref, { discarded: { at: '2026-09-30T12:41:00.000Z', from: '已完成' } });
    sync();
    assert.deepEqual(store.data.workspaces.map((w) => w.ref), []);
    assert.equal(store.data.runs.length, 0, '评分记录也要移出 runs，排行榜看不到');
    assert.deepEqual(store.data.trash!.map((t) => t.id), [r1.ref, r2.ref]);
    assert.equal(store.data.trash![0].run?.run_id, 'T01-aaaa');
    assert.equal(store.data.trash![1].stopped, true);
    // 再同步一次（例如 Python 快照）也不会让它回到评估里
    sync();
    assert.equal(store.data.runs.length, 0);
    const spec = { dims: [], tasks: [], cfg: { runs_per_task: 3, pass_threshold: 60 }, config_full: { runs_per_task: 3, pass_threshold: 60, efficiency: { cost: { best: 0, worst: 1 }, speed: { best: 0, worst: 1 } } } } as any;
    assert.equal(aggregate(store.data.runs, spec).board.length, 0);
    // 下一次发车不会复用回收站里的编号
    assert.equal(ws.nextIndex('OpenAI', 'GPT-X', 'T01'), 3);

    // 恢复 r1：评分记录回到 runs
    ws.patchRun(r1.ref, { discarded: null });
    sync();
    assert.deepEqual(store.data.workspaces.map((w) => w.ref), [r1.ref]);
    assert.deepEqual(store.data.runs.map((r) => r.run_id), ['T01-aaaa']);
    assert.deepEqual(store.data.trash!.map((t) => t.id), [r2.ref]);
    assert.equal(fs.existsSync(path.join(tmp, 'model', 'OpenAI', 'GPT-X', 'T01', 'r1.run.json')), true);

    // 永久删除 r2：只删 r2 的文件夹和旁挂文件
    const removed = ws.purgeRun(r2.ref);
    assert.ok(removed.length >= 3);
    store.dropTrash([r2.ref]);
    sync();
    const left = fs.readdirSync(path.join(tmp, 'model', 'OpenAI', 'GPT-X', 'T01')).sort();
    assert.deepEqual(left, ['r1', 'r1.prompt.md', 'r1.run.json']);
    assert.equal(store.data.trash!.length, 0);
    assert.throws(() => ws.parseRef('OpenAI/GPT-X/T01/../../x'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('运行 ↔ 后台任务关联（登记 / 评分进度）', () => {
  const now = 1_000_000;
  const J = (id: string, kind: JobInfo['kind'], status: JobInfo['status'], qa: number, subject: JobInfo['subject'], ended: number | null = null): JobInfo =>
    ({ id, kind, title: id, status, started_at: qa, queued_at: qa, ended_at: ended, code: null, lines: 0, subject });
  const ref = 'OpenAI/GPT-6.1-Sol/T01/r1';
  // 登记排队中：前面还有一个别的评分在跑
  let jobs = [J('other', 'grade', 'running', now - 5000, { run_ids: ['X'] }), J('reg', 'register', 'queued', now - 1000, { refs: [ref] })];
  let a = activityOf(jobs, ref, null, now)!;
  assert.equal(a.phase, 'queued'); assert.equal(a.ahead, 1); assert.ok(isBusy(a));
  // 登记完成、接着评分：前端还不知道 run_id，也能靠 refs 找到评分任务
  jobs = [J('reg', 'register', 'done', now - 9000, { refs: [ref] }, now - 8000), J('g', 'grade', 'running', now - 8500, { refs: [ref], run_ids: ['T01-a'] })];
  assert.equal(activityOf(jobs, ref, null, now)!.phase, 'grade');
  assert.equal(activityOf(jobs, undefined, 'T01-a', now)!.job.id, 'g');
  // 失败：30 分钟内显示，之后不再显示；之后重试成功也不再显示
  jobs = [J('g', 'grade', 'failed', now - 9000, { run_ids: ['T01-a'] }, now - 1000)];
  assert.equal(activityOf(jobs, undefined, 'T01-a', now)!.phase, 'failed');
  assert.ok(!isBusy(activityOf(jobs, undefined, 'T01-a', now)));
  assert.equal(activityOf(jobs, undefined, 'T01-a', now + FAIL_WINDOW), null);
  jobs.push(J('g2', 'grade', 'done', now - 500, { run_ids: ['T01-a'] }, now - 100));
  assert.equal(activityOf(jobs, undefined, 'T01-a', now), null);
  // 无关任务（导出等）不挂到运行上
  assert.equal(activityOf([J('e', 'export', 'running', now, { refs: [ref] })], ref, null, now), null);
});

test('桌面宠物的任务列表与进度里程碑', () => {
  const now = 5_000_000;
  const J = (id: string, kind: JobInfo['kind'], status: JobInfo['status'], qa: number, ended: number | null = null): JobInfo =>
    ({ id, kind, title: id, status, started_at: qa, queued_at: qa, ended_at: ended, code: null, lines: 0 });
  const jobs = [
    J('old', 'grade', 'done', now - 40 * 60000, now - 30 * 60000),   // 超过 15 分钟：不显示
    J('exp', 'export', 'done', now - 60000, now - 30000),              // 已结束的非评测任务：不显示
    J('q2', 'grade', 'queued', now - 2000),
    J('run', 'register', 'running', now - 9000),
    J('q1', 'grade', 'queued', now - 3000),
    J('ok', 'grade', 'done', now - 9 * 60000, now - 5 * 60000),
    J('bad', 'register', 'failed', now - 3 * 60000, now - 2 * 60000),
  ];
  // 进行中在前（运行中 > 排队，排队按先后），然后是最近结束的（新的在前）
  assert.deepEqual(petJobs(jobs, now).map((j) => j.id), ['run', 'q1', 'q2', 'bad', 'ok']);
  assert.equal(petJobs(jobs, now, 15 * 60000, 2).length, 2);
  const by = (id: string) => activityOfJob(jobs.find((j) => j.id === id)!, jobs);
  assert.equal(by('q2').phase, 'queued'); assert.equal(by('q2').ahead, 2);
  assert.equal(by('run').phase, 'register');
  assert.equal(by('ok').phase, 'done'); assert.ok(!isBusy(by('ok')));
  assert.equal(by('bad').phase, 'failed');
  assert.equal(activityOfJob(J('x', 'export', 'running', now), []).phase, 'work');
  assert.ok(isBusy(activityOfJob(J('x', 'export', 'running', now), [])));
  // 评分器输出：最后一个探针、是否进入写入结果、最后一行有效输出
  const p = parseProgress(['$ python grade.py', '[probe 1/5] files', 'ok', '[probe 3/5] browser', 'fps 60']);
  assert.deepEqual(p.probe, { i: 3, n: 5, type: 'browser' }); assert.equal(p.syncing, false); assert.equal(p.last, 'fps 60');
  assert.equal(parseProgress(['[probe 5/5] claims', '[after] 写入结果…']).syncing, true);
  assert.equal(parseProgress(['$ python grade.py']).probe, null);
});

test('榜单三视图：历史版不含 v2、简化版取最高并标 n、完整版只收测满 3 次者并给出稳定性', async () => {
  const { aggregate } = await import('../shared/aggregate');
  const dims = [{ id: 'visual', name: 'v', kind: 'quality', desc: '' }, { id: 'stability', name: '稳定性', kind: 'quality', weight: 0, only_views: ['full'], desc: '' }] as any;
  const spec = {
    dims, cfg: { runs_per_task: 3, pass_threshold: 60 },
    config_full: { runs_per_task: 3, pass_threshold: 60, efficiency: { cost: { best: 0.01, worst: 10 }, speed: { best: 1, worst: 100 } }, statistics: { bootstrap_samples: 20 }, v2: { full_runs: 3 } },
    tasks: [{ id: 'T01', suite: 'v1', variants: {} }, { id: 'V01', suite: 'v2', variants: {} }, { id: 'V02', suite: 'v2', variants: {} }],
  } as any;
  const mk = (id: string, ent: string, tkey: string, idx: number, total: number, extra: Partial<StoreRun> = {}) => ({
    run_id: id, entrant: ent, model: ent, vendor: null, harness: 'H', task: tkey, variant: null, tkey, run_index: idx, graded: true, usage: {}, manual: {},
    benchmark_version: tkey.startsWith('V') ? 'v2.0-draft' : null,
    score: { gate_pass: true, total, dims: { visual: total }, dim_weights: { visual: 1 }, tiers: {}, items: [], na_ratio: 0, low_confidence: false, pending: [], complete: true, passed: total >= 60, tier0_pass: true, gate_fail: [] },
    ...extra,
  }) as unknown as StoreRun;
  const runs: StoreRun[] = [mk('h1', 'old', 'T01', 1, 80), mk('leak', 'old', 'T01', 2, 100, { benchmark_version: 'v2.0-draft' })];
  for (const i of [1, 2, 3]) runs.push(mk(`a${i}-1`, 'full', 'V01', i, [90, 30, 90][i - 1], i === 2 ? { score: { ...mk('x', 'x', 'V01', 1, 30).score!, tier0_pass: false } } : {}), mk(`a${i}-2`, 'full', 'V02', i, 70));
  runs.push(mk('p1', 'part', 'V01', 1, 50), mk('p2', 'part', 'V01', 2, 80), mk('p3', 'part', 'V02', 1, 60));

  const hist = aggregate(runs, spec, { bootstrap: 20, view: 'history' });
  assert.deepEqual(hist.entrants, ['old']);
  assert.equal(hist.board[0].dims.stability, undefined);

  const simple = aggregate(runs, spec, { bootstrap: 20, view: 'simple' });
  assert.ok(!simple.entrants.includes('old'), '历史题的分数不能进 v2，即使版本号写成了 v2');
  assert.ok(!simple.tasks.some((t) => t.task === 'T01'));
  const part = simple.board.find((b) => b.entrant === 'part')!;
  assert.equal(part.n_max, 2); assert.equal(part.n_min, 1); assert.equal(part.star, true);
  assert.equal(simple.tasks.find((t) => t.entrant === 'part' && t.task === 'V01')!.mean, 80, '每题取最高');

  const full = aggregate(runs, spec, { bootstrap: 20, view: 'full' });
  assert.deepEqual(full.board.map((b) => b.entrant), ['full']);
  assert.equal(full.excluded![0].entrant, 'part');
  assert.match(full.excluded![0].missing.join(), /V01（2\/3）/);
  const f = full.board[0];
  assert.ok(f.availability! < 100 && f.dims.stability! < 100, '失误计入稳定性');
  assert.equal(f.runs, 6);
});

test('速度与价格：用时回退时间戳、超过 5 小时待核实、相对几何加权、未记录不补数、额度读数分摊', async () => {
  const { aggregate } = await import('../shared/aggregate');
  const { resolveRuns, relativeStats, allocateLedger } = await import('../shared/efficiency');
  const dims = [{ id: 'visual', name: 'v', kind: 'quality', desc: '' }, { id: 'cost', name: '成本', kind: 'efficiency', desc: '' }, { id: 'speed', name: '速度', kind: 'efficiency', desc: '' }] as any;
  const eff = { cost: { best: 0.3, worst: 30 }, speed: { best: 5, worst: 180 } };
  const spec = { dims, cfg: { runs_per_task: 1, pass_threshold: 60, efficiency: eff }, config_full: { runs_per_task: 1, pass_threshold: 60, efficiency: eff, statistics: { bootstrap_samples: 10 } },
    tasks: [{ id: 'T01', suite: 'v1', variants: {} }, { id: 'T02', suite: 'v1', variants: {} }] } as any;
  const t0 = Date.parse('2026-10-01T00:00:00Z');
  const iso = (min: number) => new Date(t0 + min * 60000).toISOString();
  const mk = (id: string, ent: string, tkey: string, startMin: number, durMin: number, usage: Record<string, unknown> = {}) => ({
    run_id: id, entrant: `${ent} @ H`, model: ent, vendor: 'V', harness: 'H', task: tkey, variant: null, tkey, run_index: 1, graded: true, usage, manual: {},
    started_at: iso(startMin), ended_at: iso(startMin + durMin), ws_ref: null,
    score: { gate_pass: true, total: 80, dims: { visual: 80 }, dim_weights: { visual: 1 }, tiers: {}, items: [], na_ratio: 0, low_confidence: false, pending: [], complete: true, passed: true, gate_fail: [] },
  }) as unknown as StoreRun;
  // fast 每题都比 slow 快一倍；slow 的 T02 有一条 38 小时的异常记录
  const runs = [mk('f1', 'fast', 'T01', 0, 10), mk('f2', 'fast', 'T02', 0, 30), mk('s1', 'slow', 'T01', 0, 20), mk('s2', 'slow', 'T02', 0, 2280), mk('m1', 'mid', 'T01', 0, 14, { wall_min: 14, cost_usd: 0.5 })];

  const r = resolveRuns(runs, {}, spec.cfg);
  assert.equal(r.get('f1')!.time_source, 'timestamp', '没有日志时用开始/结束时刻');
  assert.equal(r.get('m1')!.time_source, 'log');
  assert.equal(r.get('s2')!.time_status, 'pending');
  assert.equal(r.get('s2')!.minutes, null, '核实前默认暂不计入');
  assert.equal(r.get('f1')!.cost_usd, null); assert.equal(r.get('f1')!.cost_source, 'none', '没记录的费用是未记录，不补 0');

  const a = aggregate(runs, spec, { bootstrap: 10 });
  assert.equal(a.pending.time_review, 1);
  assert.equal(a.time_flags![0].run_id, 's2');
  const ef = a.eff!['fast @ H'], es = a.eff!['slow @ H'];
  assert.ok(ef.time.rel! < 1 && es.time.rel! > 1, '快的倍数 < 1，慢的 > 1');
  assert.equal(es.time.pending, 1);
  assert.ok(es.time.unc! > ef.time.unc!, '待核实的运行抬高相对不确定性');
  const fb = a.board.find((b) => b.entrant === 'fast @ H')!;
  assert.ok(fb.dims.speed! > 50, '比基线快 → 雷达速度分高于 50');
  assert.equal(fb.dims.cost, null, '没有费用记录 → 成本轴为空（未记录）');
  assert.equal(a.board.find((b) => b.entrant === 'mid @ H')!.dims.cost, 50, '唯一有费用的参赛者就是基线');

  // 用户核实：纳入 → 用原值；修正 → 用手填分钟数；排除 → 计入不确定性
  const inc = resolveRuns(runs, { eff: { time_review: { s2: { status: 'include', at: 'x' } } } }, spec.cfg).get('s2')!;
  assert.equal(inc.time_status, 'included'); assert.equal(inc.minutes, 2280);
  const cor = resolveRuns(runs, { eff: { time_review: { s2: { status: 'corrected', minutes: 60, at: 'x' } } } }, spec.cfg).get('s2')!;
  assert.equal(cor.minutes, 60); assert.equal(cor.time_source, 'corrected');
  const ex = aggregate(runs, spec, { bootstrap: 10, ctx: { eff: { time_review: { s2: { status: 'exclude', at: 'x' } } } } });
  assert.equal(ex.pending.time_review, 0); assert.equal(ex.eff!['slow @ H'].time.excluded, 1);
  // 直接估价优先
  const sug = resolveRuns(runs, { workspaces: [{ ref: 'V/slow/T02/r1', grader_run_id: 's2', started_at: iso(0), ended_at: iso(2280), final_at: iso(25) } as any] }, spec.cfg).get('s2')!;
  assert.equal(sug.suggest_min, 25, '按 FINAL_MESSAGE.md 时间给出建议值');
  const man = resolveRuns(runs, { eff: { cost: { f1: { cost_usd: 1.2, at: 'x' } } } }, spec.cfg).get('f1')!;
  assert.equal(man.cost_usd, 1.2); assert.equal(man.cost_source, 'manual');

  // 相对统计：几何对称——快一倍与慢一倍互为倒数；收缩把只测一题的拉向 1
  const rs = relativeStats([
    { entrant: 'A', tkey: 'T1', task: 'T1', value: 10, status: 'ok' }, { entrant: 'B', tkey: 'T1', task: 'T1', value: 20, status: 'ok' }, { entrant: 'C', tkey: 'T1', task: 'T1', value: 40, status: 'ok' },
  ], [], { shrink: 0, span: 4 });
  assert.ok(Math.abs(rs.by.get('A')!.rel! * rs.by.get('C')!.rel! - 1) < 1e-6);
  const shr = relativeStats([{ entrant: 'A', tkey: 'T1', task: 'T1', value: 10, status: 'ok' }, { entrant: 'B', tkey: 'T1', task: 'T1', value: 40, status: 'ok' }], [], { shrink: 1, span: 4 });
  assert.ok(shr.by.get('A')!.rel! > 0.5, '收缩后不会把一题的 0.5× 原样当成结论');

  // 额度读数分摊：两条读数之间并发的两次运行按时间重叠分；剩余增加 = 周期重置，不计
  const prof = { vendor: 'V', name: 'fast', billing: { mode: 'subscription', monthly_fee: 200, monthly_quota: 100, unit: '%' } } as any;
  const q = allocateLedger([mk('q1', 'fast', 'T01', 10, 30), mk('q2', 'fast', 'T02', 10, 30), mk('q3', 'fast', 'T02', 100, 10)], {
    models: [prof], eff: { quota_log: { 'V/fast': [{ id: 'a', at: iso(0), remaining: 90 }, { id: 'b', at: iso(60), remaining: 80 }, { id: 'c', at: iso(95), remaining: 100 }, { id: 'd', at: iso(120), remaining: 99 }] } },
  });
  assert.equal(q.get('q1')!.usd, 10); assert.equal(q.get('q2')!.usd, 10, '10% × $2/% 两次运行平分');
  assert.equal(q.get('q3')!.usd, 2, '重置后的一段单独计算');
});

test('失败归因：Tier0 失败标成“可用性失败”，不混为“能力不足”', async () => {
  const { aggregate } = await import('../shared/aggregate');
  const spec = {
    dims: [{ id: 'visual', name: 'v', kind: 'quality', desc: '' }],
    cfg: { runs_per_task: 1, pass_threshold: 60 },
    config_full: { runs_per_task: 1, pass_threshold: 60, efficiency: { cost: { best: 0.01, worst: 10 }, speed: { best: 1, worst: 100 } }, statistics: { bootstrap_samples: 10 }, v2: {} },
    tasks: [{ id: 'V01', suite: 'v2', variants: {} }],
  } as any;
  const mk = (id: string, total: number, score: any) => ({
    run_id: id, entrant: 'A', model: 'A', vendor: null, harness: 'H', task: 'V01', variant: null,
    tkey: 'V01', run_index: 1, graded: true, usage: {}, manual: {}, benchmark_version: 'v2.1',
    score: { gate_pass: true, total, dims: { visual: total }, dim_weights: { visual: 1 }, tiers: {},
             items: [], na_ratio: 0, low_confidence: false, pending: [], complete: true,
             passed: total >= 60, gate_fail: [], ...score },
  }) as unknown as StoreRun;

  const crashed = mk('r1', 40, {
    tier0_pass: false, capped: true, cap_value: 40, raw_total: 92,
    tier0_fail: [{ id: 'V01-T0-3', desc: '加载后没有未捕获的页面异常', value: 1 }],
  });
  const weak = mk('r2', 30, { tier0_pass: true });

  const agg = aggregate([crashed, weak], spec, { bootstrap: 10, view: 'simple' });
  const fCrashed = agg.failures.find((f) => f.run_id === 'r1');
  assert.ok(fCrashed, '崩溃运行要进失败归因');
  assert.match(fCrashed!.tags, /可用性失败（V01-T0-3）/, 'Tier0 失败要单独标出，并带失败项编号');
  assert.match(fCrashed!.tags, /运行期崩溃/);
  assert.doesNotMatch(fCrashed!.tags, /^能力不足/, '崩溃不是“能力不足”');
  // 简化版每题只留最高分那次，30 分那条不会进 runs；用历史/直接断言“弱项仍会被归为能力不足”不可靠，
  // 所以这里只验证崩溃运行的归因，能力不足的默认文案由下面这条兜底断言覆盖。
  const weakAgg = aggregate([weak], spec, { bootstrap: 10, view: 'simple' });
  assert.match(weakAgg.failures[0].tags, /能力不足（未达标）/, '真正没达标的仍按能力不足归因');
});

test('人工评分自动流转队列：套题隔离、同模型从近到远回绕、跨模型按最新时间锚点从近到远', () => {
  const tasks = [
    { id: 'T01', suite: 'v1', variants: {} },
    { id: 'V01', suite: 'v2', variants: {} },
    { id: 'V02', suite: 'v2', variants: {} },
    { id: 'V03', suite: 'v2', variants: {} },
  ] as SpecTask[];
  const mkItem = (pending: boolean) => ({ id: 'H1', dim: 'ui', tier: 'basic', method: 'human', weight: 1, desc: '', status: pending ? 'pending' : 'scored', s: pending ? null : 0.8 });
  const mkRun = (id: string, vendor: string, model: string, task: string, ts: string, pending: boolean, harness = 'Codex CLI'): StoreRun => ({
    run_id: id, vendor, model, harness, entrant: `${model} @ ${harness}`, task, variant: null, tkey: task,
    run_index: 1, date: ts.slice(0, 10), alias: null, ws_ref: `${vendor}/${model}/${task}/${id}`,
    started_at: ts, ended_at: ts, graded: true, usage: {}, manual: {}, artifacts: {}, notes: [], dir: '', has_final_message: true, synced_at: ts,
    score: { gate_pass: true, gate_fail: [], total: 80, dims: {}, dim_weights: {}, tiers: {}, items: [mkItem(pending)] as any, na_ratio: 0, low_confidence: false, pending: pending ? ['H1'] : [], complete: !pending, passed: true },
  });
  const mkWs = (r: StoreRun): WorkspaceRun => ({
    schema: 1, ref: r.ws_ref!, vendor: r.vendor!, model: r.model, task: r.task, variant: null, tkey: r.tkey,
    index: 1, harness: r.harness, created_at: r.started_at!, started_at: r.started_at!, ended_at: r.ended_at!,
    deliverable_dir: '', grader_run_id: r.run_id,
  });

  // Model A（当前模型，含 3 条 v2 运行 + 不同 harness + 1 条 v1 历史待评）
  const aNew = mkRun('a-v03', 'OpenAI', 'ModelA', 'V03', '2026-11-20T10:00:00Z', true, 'Codex 桌面版');
  const aMid = mkRun('a-v02', 'OpenAI', 'ModelA', 'V02', '2026-11-19T10:00:00Z', true, 'Codex CLI');
  const aOld = mkRun('a-v01', 'OpenAI', 'ModelA', 'V01', '2026-11-18T10:00:00Z', true, 'Codex CLI');
  const aV1 = mkRun('a-t01', 'OpenAI', 'ModelA', 'T01', '2026-11-21T10:00:00Z', true, 'Codex CLI');

  // 其他模型（跨模型时间轴：Newest Nov 28 > ModelA Nov 20 > MidModel Nov 19 15:00 > OldModel Nov 15）
  const newestM = mkRun('n-v02', 'ByteDance', 'Newest', 'V02', '2026-11-28T10:00:00Z', true);
  const midMNew = mkRun('m-v02', 'Google', 'MidModel', 'V02', '2026-11-19T15:00:00Z', true);
  const midMOld = mkRun('m-v01', 'Google', 'MidModel', 'V01', '2026-11-19T08:00:00Z', true);
  const oldM = mkRun('o-v01', 'Zhipu', 'OldModel', 'V01', '2026-11-15T10:00:00Z', true);
  const doneM = mkRun('d-v01', 'Anthropic', 'DoneModel', 'V01', '2026-11-25T10:00:00Z', false);

  const runs = [aNew, aMid, aOld, aV1, newestM, midMNew, midMOld, oldM, doneM];
  const wss = runs.map(mkWs);

  assert.equal(hasPendingHuman(aNew), true);
  assert.equal(hasPendingHuman(doneM), false);

  // 1) 从中间运行 aMid 评完：继续往更早走 → aOld（忽略同模型但属于 v1 的 aV1）
  const step1 = findNextHumanRun('a-v02', runs, wss, tasks)!;
  assert.equal(step1.run.run_id, 'a-v01');
  assert.equal(step1.reason, 'same-model');
  assert.equal(step1.sameModelRemaining, 2);

  // 2) aOld 评完（假定 aMid 已完成，仅剩更早切入前跳过的 aNew）：同模型回绕到 aNew（跨不同 harness 仍认作同一模型）
  const afterMid = runs.map((r) => (r.run_id === 'a-v02' ? mkRun(r.run_id, r.vendor!, r.model, r.task, r.started_at!, false, r.harness) : r));
  const step2 = findNextHumanRun('a-v01', afterMid, wss, tasks)!;
  assert.equal(step2.run.run_id, 'a-v03');
  assert.equal(step2.reason, 'same-model-wrap');

  // 3) ModelA 全部 v2 运行均已评完（刚评完最旧的 a-v01）：ModelA 锚点仍为 Nov 20（a-v03），故跨模型切到 Nov 19 15:00 的 MidModel 最新项，且不跳入 v1 的 a-t01
  const modelADone = runs.map((r) => (r.model === 'ModelA' && r.task.startsWith('V') ? mkRun(r.run_id, r.vendor!, r.model, r.task, r.started_at!, false, r.harness) : r));
  const step3 = findNextHumanRun('a-v01', modelADone, wss, tasks)!;
  assert.equal(step3.run.run_id, 'm-v02');
  assert.equal(step3.reason, 'next-model');
  assert.equal(step3.sameModelRemaining, 0);

  // 4) 最旧模型 OldModel 评完后，回绕到最新的待评模型 Newest
  const onlyNewestAndOld = [newestM, oldM];
  const step4 = findNextHumanRun('o-v01', onlyNewestAndOld, onlyNewestAndOld.map(mkWs), tasks)!;
  assert.equal(step4.run.run_id, 'n-v02');
  assert.equal(step4.reason, 'next-model-wrap');

  // 5) v1 运行套题隔离：仅剩 v1 自己时返回 null，不混入 v2
  assert.equal(findNextHumanRun('a-t01', runs, wss, tasks), null);

  // 6) 套题全部评完返回 null
  const allDone = runs.map((r) => mkRun(r.run_id, r.vendor!, r.model, r.task, r.started_at!, false, r.harness));
  assert.equal(findNextHumanRun('a-v01', allDone, wss, tasks), null);
});


