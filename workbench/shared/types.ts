// 工作台前后端共享的领域类型。数据来源：bench-grader（Python）+ 模型工作区（model/<供应商>/<模型>）+ 可移植存储文件。
import type { DetectResult } from './deliverables';
export type { DetectResult } from './deliverables';

export type DimKind = 'quality' | 'efficiency';
export interface Dimension { id: string; name: string; kind: DimKind; weight?: number; desc: string; only_views?: BoardView[] }

/** 榜单视图：历史版（v1.0 冻结）/ v2 简化版（每题取最高）/ v2 完整版（每题测满 3 次 + 稳定性） */
export type BoardView = 'history' | 'simple' | 'full';
export const BOARD_VIEWS: { id: BoardView; label: string; hint: string }[] = [
  { id: 'history', label: '历史版', hint: 'v1.0 冻结口径，不再变动' },
  { id: 'simple', label: 'v2 简化版', hint: '每题取已测运行中的最高分，标注 n' },
  { id: 'full', label: 'v2 完整版', hint: '每道 v2 题都测满 3 次才入榜，含稳定性' },
];
export interface Incident { kind: 'tier0' | 'harness' | 'interrupted' | 'other' | string; reason?: string; date?: string }

export type Tier = 'basic' | 'advanced' | 'excellent' | 'clean';
export type Method = 'auto' | 'agent' | 'human';

export interface SpecItem {
  id: string; dim: string; tier: Tier; tier_label: string; method: Method; method_label: string; weight: number;
  desc: string; metric: string; rule: string; anchors: string[]; levels?: string[]; evidence: string; variants: string[];
  edition?: 'base' | 'detail'; module?: string | null; judge?: 'absolute' | 'pairwise' | null;
}
export interface SpecGate { id: string; desc: string; variants: string[] }
export interface SpecBug { issue: string; title: string; root: string; test: string }
export interface SpecTask {
  id: string; name: string; short: string; dims: Record<string, number>;
  variants: Record<string, { dims: Record<string, number>; desc?: string }>;
  condition: string; materials: string[]; time_limit: number | null; deliverable: string; probes: string[];
  prompt: string; items: SpecItem[]; gates: SpecGate[]; hidden: string[]; bugs?: Record<string, SpecBug> | null;
  suite?: 'v1' | 'v2'; tier0?: SpecGate[];
}
export interface BenchConfig {
  name: string; version: string; frozen_date: string | null; runs_per_task: number; pass_threshold: number;
  efficiency: {
    cost: { best: number; worst: number }; speed: { best: number; worst: number };
    /** 用时核实：单次超过 flag_minutes（默认 300 = 5 小时）或不足 min_minutes 进入核实；pending = 核实前怎么算 */
    time?: { flag_minutes?: number; min_minutes?: number; pending?: 'exclude' | 'include' };
    /** 相对比较：shrink = 向基线收缩的伪题数；span = 雷达上“快/便宜几倍记满分”；free_floor_usd = 免费模型参与对数的下限 */
    relative?: { shrink?: number; span?: number; free_floor_usd?: number };
  };
  low_confidence_na_ratio: number;
}
export interface FullConfig extends BenchConfig {
  statistics?: { bootstrap_samples?: number; ci?: number };
  composite?: { enabled?: boolean; quality_weight: number; cost_weight: number; speed_weight: number };
  blinding?: { alias_prefix?: string };
  external?: Record<string, unknown>;
  v2?: V2Config;
}
export interface V2Config {
  version?: string; frozen_date?: string | null; tier0_cap?: number; full_runs?: number;
  stability?: { availability_weight?: number; consistency_weight?: number; consistency_k?: number };
  incident_kinds?: string[];
}
export interface SpecData {
  cfg: BenchConfig; config_full: FullConfig; dims: Dimension[]; tasks: SpecTask[];
  relations: { title: string; tasks: string[]; text: string }[];
  prices?: { as_of?: string | null; currency?: string; models?: Record<string, Record<string, number>> | null };
  materials_state?: Record<string, { dir: string; files: string[]; missing: string[] }>;
  _source?: 'python' | 'cache' | 'html';
}

// ---------- 评分结果（与 benchlib/scoring.py score_run 输出一致） ----------
export type ItemStatus = 'scored' | 'missing' | 'na' | 'pending';
export interface ItemScore {
  id: string; dim: string; tier: Tier; method: Method; weight: number; desc: string;
  edition?: 'base' | 'detail'; module?: string | null; judge?: 'absolute' | 'pairwise' | null;
  status: ItemStatus; s: number | null; value?: unknown; by?: string; note?: string; na_reason?: string;
}
export interface RunScore {
  gate_pass: boolean; gate_fail: { id: string; desc: string; value: unknown }[]; total: number;
  dims: Record<string, number | null>; dim_weights: Record<string, number>; tiers: Record<string, number | null>;
  items: ItemScore[]; na_ratio: number; low_confidence: boolean; pending: string[]; complete: boolean; passed: boolean;
  tier0_pass?: boolean | null; tier0_fail?: { id: string; desc: string; value: unknown }[];
  editions?: Record<string, number | null>; modules?: Record<string, { score: number | null; items: string[] }>;
  /** v2.1：封顶只作用于 total/dims 会让同一份评分自相矛盾（总分 40、基础项 100），
   *  现在 tiers/editions/modules 一并封顶，并保留未封顶原值。旧评分（legacy-1）没有这些字段。 */
  raw_total?: number | null; raw_dims?: Record<string, number | null>;
  raw_tiers?: Record<string, number | null>; raw_editions?: Record<string, number | null>;
  raw_modules?: Record<string, { score: number | null; items: string[] }>;
  capped?: boolean; cap_value?: number | null;
  /** 旧版评分器只封了 total/dims —— 历史分的事实标记，读取方据此解释 tiers 为何可能 > total */
  capped_core_only?: boolean;
  /** 待评项占的权重比例。pending 不进分母是对的，但不披露覆盖率就没法横向比较 */
  pending_weight_ratio?: number; scored_weight_ratio?: number;
  incomplete?: boolean | null;
  scorer_version?: string | null; rubric_hash?: string | null;
  computed_at?: string | null; computed_mode?: string | null;
}
export interface Usage {
  wall_min?: number; active_min?: number; input_tokens?: number; output_tokens?: number;
  cache_read_tokens?: number; cache_write_tokens?: number; cost_usd?: number; cost_estimated?: boolean;
  price_as_of?: string | null; source?: string; missing?: string[]; log_files?: string[]; log_model?: string;
}
export interface ManualScore { score: number; note?: string; by?: string; at?: string; scale?: string; legacy_score?: number }

/** 存储文件中的一次已登记运行（bench-grader run）。 */
export interface StoreRun {
  run_id: string; task: string; variant: string | null; tkey: string; model: string; vendor: string | null; harness: string;
  entrant: string; run_index: number | null; date: string | null; alias: string | null; ws_ref: string | null;
  started_at?: string | null; ended_at?: string | null; timed_out?: boolean; failure_tag?: string | null;
  benchmark_version?: string | null; incident?: Incident | null;
  graded: boolean; score: RunScore | null; usage: Usage; manual: Record<string, ManualScore>;
  artifacts: Record<string, string>; notes: string[]; dir: string; has_final_message: boolean;
  synced_at: string; origin?: string;
}

// ---------- 模型工作区 ----------
export interface ModelProfile {
  schema: 1; vendor: string; name: string; display?: string; harness?: string; family?: string;
  release?: string; notes?: string; tags?: string[]; created_at: string; color?: string;
  billing?: Billing;
}
/** 计费方式：按 token（费用来自日志 / 单价）或订阅额度（用开跑前后的剩余额度差 × 单位价格换算） */
export interface Billing {
  mode: 'token' | 'subscription' | 'free';
  plan?: string;            // 例如 ChatGPT Pro、Claude Max 20x、DeepSeek 包月
  unit?: string;            // 额度单位：次、条消息、点、%、美元
  monthly_fee?: number;     // 每个额度周期的费用（美元）
  monthly_quota?: number;   // 每个额度周期的总额度（与 unit 同单位）
}
/** 单次运行的额度记录：复制提示词时记下开跑前剩余，结束时记下剩余 */
export interface RunQuota { unit?: string; before?: number | null; after?: number | null; at_before?: string | null; at_after?: string | null; used?: number | null; cost_usd?: number | null }
export type WsStatus = 'prepared' | 'running' | 'finished' | 'registered' | 'graded' | 'reviewed';
export interface WorkspaceRun {
  context_policy?: import('./context-policy').ContextPolicyRecord;
  schema: 1; ref: string;            // 例：OpenAI/GPT-6.1-Sol/T05/r1
  vendor: string; model: string; task: string; variant: string | null; tkey: string; index: number;
  harness: string; created_at: string; started_at: string | null; ended_at: string | null;
  deliverable_dir: string; grader_run_id: string | null; timed_out?: boolean; notes?: string;
  usage?: Partial<Usage>; status?: WsStatus; workspace?: string; has_final?: boolean; has_deliverable?: boolean;
  entry?: string | null;               // 相对 workspace 的预览入口（dist/index.html、index.html、final.mp4…）
  detect?: DetectResult;               // 交付检测（服务端实时计算）
  auto_finished?: boolean;             // 由 FINAL_MESSAGE.md 自动结束计时
  quota?: RunQuota;                    // 订阅额度记录
  final_at?: string | null;            // 交付证据时间：工作区 FINAL_MESSAGE.md 的修改时间（服务端实时计算）
  discarded?: DiscardInfo | null;      // 已移入回收站（不参与任何评估；可恢复）
}

/** 作废标记：写在 rN.run.json 里（磁盘为准），恢复时清除。 */
export interface DiscardInfo {
  at: string;
  reason?: string;
  stopped?: boolean;                   // 由“彻底停止”作废（运行中被终止）
  from?: string;                       // 作废前所处阶段：未开始 / 进行中 / 已交付 / 待评分 / 已完成
  set_ended?: boolean;                 // 结束时间是停止时补记的：恢复时清掉，回到进行中
}

/** 回收站条目：已作废的运行。排行、对比、待评清单、导出、报告、宠物全部看不到它。 */
export interface TrashEntry {
  id: string;                          // 工作区 ref，或 run:<run_id>（只有存储记录、没有本机工作区）
  ref: string | null; run_id: string | null;
  vendor: string | null; model: string; task: string; variant: string | null; tkey: string; index: number | null; harness: string;
  at: string; reason: string; stopped: boolean; from: string;
  started_at: string | null; ended_at: string | null; total: number | null; graded: boolean;
  ws?: WorkspaceRun; run?: StoreRun;   // 作废时的快照：恢复（或在另一台电脑上恢复）用
}

export interface WbSettings {
  tts_command?: string;
  default_harness?: string;            // 内置 harness id 或自定义名称
  custom_harnesses?: string[];         // 自定义显示名，仅登记、手动使用
  prompt_header?: boolean;             // 复制提示词时附带统一运行约定（默认 true）
  open_harness?: boolean;              // 复制提示词后自动打开 harness（默认 false）
  auto_start?: boolean;                // 复制提示词即开始计时（默认 true）
  current_model?: string;              // 当前测评模型 供应商/模型
  pet_auto?: boolean;                  // 登记 / 自动评分开始时自动召唤桌面宠物（默认 true）
  github?: string;                     // 开源仓库地址
  /** 人民币折算美元用的汇率（默认 7）。只在前端填费用时用，存储里始终是美元 */
  cny_rate?: number;
}

export interface StoreNote { id: string; target: string; text: string; at: string }
export interface StoreHistory { at: string; action: string; detail?: string }

export interface BenchStore {
  schema: 'bench-store/1'; updated_at: string; created_at: string; machine?: string;
  benchmark: { name?: string; version?: string };
  settings: WbSettings;
  models: ModelProfile[]; runs: StoreRun[]; workspaces: WorkspaceRun[]; notes: StoreNote[];
  history: StoreHistory[]; spec?: SpecData | null;
  trash?: TrashEntry[];
  /** 本机永久删除记录。pending 表示磁盘或存储清理尚待完成。 */
  model_deletions?: Record<string, { at: string; pending?: true }>;
  /** 速度与价格的人工记录：用时核实、直接估价、额度读数。键为评分 run_id / 供应商/模型 */
  eff?: EffStore;
}

// ---------- 速度与价格 ----------
/** 用时核实决定：exclude 不纳入时间统计（计入相对不确定性）/ include 照常纳入 / corrected 用手填分钟数 */
export interface TimeReview { status: 'exclude' | 'include' | 'corrected'; minutes?: number | null; reason?: string; at: string }
/** 直接填写的费用（美元），优先于一切推算 */
export interface CostOverride { cost_usd: number; note?: string; at: string }
/** 模型级额度读数：任何时候都可以补一条；两条读数之间用掉的额度按时间重叠分给那段时间里的运行 */
export interface QuotaReading { id: string; at: string; remaining: number; unit?: string; note?: string; reset?: boolean }
export interface EffStore { time_review?: Record<string, TimeReview>; cost?: Record<string, CostOverride>; quota_log?: Record<string, QuotaReading[]> }

export type TimeSource = 'corrected' | 'active' | 'log' | 'timestamp' | 'none';
/** ok 正常 / pending 超长或过短待核实 / excluded 已排除 / included 核实后纳入 / corrected 手动修正 / none 无数据 */
export type TimeStatus = 'ok' | 'pending' | 'excluded' | 'included' | 'corrected' | 'none';
export type CostSource = 'manual' | 'quota' | 'ledger' | 'log' | 'token' | 'free' | 'none';
/** 一次运行解析后的用时与费用 */
export interface RunEff {
  minutes: number | null; raw_min: number | null; time_source: TimeSource; time_status: TimeStatus; flag?: string;
  /** 待核实时的建议值：按交付证据时间（FINAL_MESSAGE.md）算出的用时 */
  suggest_min?: number | null;
  cost_usd: number | null; cost_source: CostSource; cost_estimated: boolean; cost_note?: string;
}
/** 一个参赛者在用时或费用上的相对统计 */
export interface EffMetric {
  mean: number | null;          // 覆盖题的每题平均（分钟 / 美元）
  rel: number | null;           // 相对基线的倍数（几何加权），<1 更快 / 更便宜
  score: number | null;         // 雷达分：持平 50，快（便宜）span 倍 100，慢（贵）span 倍 0
  unc: number | null;           // 相对不确定性（1σ，比例，0.2 = ±20%）
  level: '低' | '中' | '高' | null;
  tasks: number; tasks_total: number; runs: number; excluded: number; pending: number; inferred: number;
  suite_est: number | null;     // 按相对倍数折算的标准整套（所有有基线的题）
}
export interface EntrantEff { time: EffMetric; cost: EffMetric }
/** 进入核实（或已核实）的超长 / 过短运行 */
export interface TimeFlag {
  run_id: string; entrant: string; tkey: string; ws_ref: string | null; raw_min: number; source: TimeSource; flag: string;
  status: 'pending' | 'exclude' | 'include' | 'corrected'; minutes: number | null; reason?: string; at?: string;
  started_at: string | null; ended_at: string | null; suggest_min?: number | null;
}

// ---------- 汇总 ----------
export interface TaskRow {
  entrant: string; task: string; runs: number; mean: number; sd: number; min: number; max: number; pass_rate: number;
  pass_at_k: boolean; gate_fail_runs: number; complete: boolean; low_confidence: boolean;
  mean_cost_usd: number | null; mean_min: number | null; exp_cost_usd: number | null; exp_min: number | null;
  dims: Record<string, number | null>; dim_weights: Record<string, number>; tiers: Record<string, number | null>;
  cost_score: number | null; speed_score: number | null;
  n_used?: number | null;
}
export interface BoardRow {
  rank: string; entrant: string; model: string; vendor: string | null; harness: string; quality: number | null;
  ci_low: number | null; ci_high: number | null; dims: Record<string, number | null>; runs: number; tasks: number;
  pass_rate: number; suite_exp_cost_usd: number | null; suite_exp_min: number | null; cost_coverage: string;
  complete: boolean; na_ratio: number; composite?: number;
  /** 简化版：用了几次运行（每题取最高），n_max>1 时榜单标 * */
  n_min?: number; n_max?: number; star?: boolean; incident_retries?: number;
  /** 完整版：稳定性的两个构成 */
  availability?: number | null; consistency?: number | null; incidents?: number;
}
export interface ItemAnalysisRow {
  task: string; item_id: string; dim: string; tier: string; method: string; desc: string; mean: number;
  between_sd: number; within_sd: number; n: number; flag: string; by_entrant: Record<string, number>;
}
export interface Aggregate {
  view?: BoardView;
  /** 完整版：没测满而未入榜的参赛者及缺口 */
  excluded?: { entrant: string; missing: string[] }[];
  board: BoardRow[]; tasks: TaskRow[]; items: ItemAnalysisRow[];
  uplift: { entrant: string; task: string; A_mean: number; C_mean: number; uplift: number; A_anim: number | null; C_anim: number | null; anim_uplift: number; A_cost: number | null; C_cost: number | null; A_min: number | null; C_min: number | null }[];
  failures: { entrant: string; task: string; run_id: string; total: number; tags: string }[];
  entrants: string[]; tkeys: string[]; generated_at: string;
  pending: { human: number; agent: number; usage_missing: number; ungraded: number; low_confidence: number; time_review?: number };
  /** 速度与价格：按参赛者的相对统计、每次运行的解析结果、核实清单、每题基线 */
  eff?: Record<string, EntrantEff>;
  run_eff?: Record<string, RunEff>;
  time_flags?: TimeFlag[];
  eff_baseline?: { time: Record<string, number>; cost: Record<string, number> };
}

// ---------- 预览 / 进程 / 任务 ----------
export type LogLevel = 'log' | 'info' | 'warn' | 'error' | 'debug' | 'result' | 'network' | 'resource' | 'system' | 'stdout' | 'stderr';
export interface LogEntry {
  seq: number; ts: number; level: LogLevel; text: string; src: 'page' | 'server' | 'proc' | 'native' | 'eval';
  url?: string; line?: number; col?: number; stack?: string; status?: number; method?: string; ms?: number; count?: number;
}
export interface RequestEntry { seq: number; ts: number; method: string; url: string; status: number; bytes: number; ms: number; type: string; src: 'server' | 'page' }
export type PreviewKind = 'static' | 'proxy' | 'url';
export interface PreviewSession {
  id: string; kind: PreviewKind; label: string; root?: string; entry?: string; target?: string; port?: number;
  url: string; created_at: number; inject: boolean; proc_id?: string; counts: { error: number; warn: number; log: number; failed: number };
}
export interface ProcInfo {
  id: string; name: string; cwd: string; cmd: string; pid: number | null; status: 'running' | 'exited' | 'failed';
  code: number | null; started_at: number; ended_at: number | null; url: string | null; session_id: string | null;
}
export type JobKind = 'grade' | 'review' | 'ingest' | 'export' | 'doctor' | 'materials' | 'validate' | 'build-spec' | 'register' | 'aggregate' | 'probe' | 'sync' | 'npm-install' | 'custom';
export interface JobInfo {
  id: string; kind: JobKind; title: string; status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  started_at: number; ended_at: number | null; code: number | null; lines: number; result?: unknown; error?: string;
  /** 这个任务作用于哪些运行（工作区 ref / 评分 run_id）：界面据此在对应卡片上显示“登记中 / 自动评分中” */
  subject?: { refs?: string[]; run_ids?: string[] };
  /** 创建时刻（排队位置按它算；started_at 在开始运行时会被改写） */
  queued_at?: number;
}

export interface SessionInfo {
  version: string; token: string; port: number; preview_ports: [number, number]; root: string;
  paths: { model: string; bench_data: string; store: string; reports: string; grader: string; skill: string; agents_skills: string };
  python: string | null; desktop: boolean; started_at: number; github: string;
}

/** SSE 事件 */
export type WbEvent =
  | { type: 'hello'; at: number }
  | { type: 'context-audit'; ref: string; error?: string }
  | { type: 'store'; updated_at: string }
  | { type: 'job'; job: JobInfo }
  | { type: 'job-line'; id: string; line: string }
  | { type: 'log'; session: string; entries: LogEntry[] }
  | { type: 'request'; session: string; entries: RequestEntry[] }
  | { type: 'session'; session: PreviewSession | null; id: string }
  | { type: 'proc'; proc: ProcInfo }
  | { type: 'proc-line'; id: string; line: string; stream: 'stdout' | 'stderr' }
  | { type: 'ui'; action: string; params: Record<string, unknown> }
  | { type: 'nav'; session: string; url: string; title?: string };
