# 评分模型

## 1. 三类检查
| 类型 | 谁来评 | 说明 |
|---|---|---|
| 门槛（gates） | 自动 | 能运行、交付物存在、最终汇报与实际一致。任一不过：该次运行全部维度分与总分记 0，进入失败归因。门槛指标为 N/A 时跳过该门槛。 |
| 自动项（method: auto） | 探针 | 指标 → 规则 → 0–1 分。 |
| Agent 项（method: agent） | 执行本 skill 的 agent | 阅读代码/文档，按 4 级锚点打 0–3 分并写证据；用户可覆盖。 |
| 人工项（method: human） | 用户 / 经授权的端测多模态 Agent（v2.0） | 只保留必须看/听/操作才能判断的项；按题横评、先立标杆；v2.0 统一用 0–10（`human-10`），端测 Agent 须严格遵守 `docs/agent-human-grading-sop.md` |

## 2. 层级与权重
| 层级 | 默认权重 | 作用 |
|---|---|---|
| basic 基础 | 1 | 大多数模型应能做到，防止“完全没做” |
| advanced 进阶 | 2 | 主要区分来源 |
| excellent 卓越 | 3 | 专门拉开头部差距：定格节奏、节拍对齐、级分离精度、未报告缺陷、矛盾识别等 |
| clean 扣分项 | 1 | 满分表示“干净”：零报错、无占位代码、无 PIN 明文等 |

检查项可以用 `weight` 覆盖默认权重（例如 T07 的测试分类按测试数量加权）。

## 3. 换算规则
| 规则 | 参数 | 得分 |
|---|---|---|
| bool | expect（默认 true） | 相等得 1，否则 0 |
| eq | value | 等于目标值得 1 |
| ratio | — | 值本身（截断到 0–1） |
| min | min, zero? | ≥ min 得 1；给了 zero 时在 zero→min 间线性，否则 0 |
| max | max, zero? | ≤ max 得 1；给了 zero 时在 max→zero 间线性下降 |
| linear | bad, good, log? | bad→good 线性映射到 0→1，可对数刻度；good < bad 表示越小越好 |
| band | lo, hi, tol | 区间内 1，偏离 tol 记 0 |
| 锚点 | 人工预览 0–10（含零分）；Agent 仍是 0–3 | 新选的人工档除以 10（0 分即 0）。没有 `scale` 的旧 0–3，以及全部 Agent 分，仍除以 3 |

`value_expr` 可用多个指标组合出一个值，例如 `"v['video.width'] == 1920 and v['video.height'] == 1080"`。

## 4. 状态
- **scored**：正常评分。
- **missing**：被测产出没有提供该指标（接口未实现、文件不存在、JS 抛错）→ 0 分，计入分母。
- **na**：评测环境原因无法检查（没有 ffmpeg、npm 不通、未配置 axe）→ 不计入分母；单次运行 N/A 权重占比超过 `low_confidence_na_ratio`（默认 20%）标记“低可信”。
- **pending**：人工/agent 项未评 → 不计入分母，报告标“评分不完整”。正式发布前必须清零。

## 5. 分数公式
```
单次维度分   = 100 × Σ(w·s) / Σw        只计该维度的 scored + missing 项
单次总分     = 100 × Σ(w·s) / Σw        该次运行全部 scored + missing 项
达标         = 门槛通过 且 单次总分 ≥ pass_threshold（默认 60）
题目维度分   = 同一参赛者同一题（含 A/C 变体）多次运行的均值
参赛者维度分 = Σ(题目对该维度的权重 × 题目维度分) / Σ权重    （rubric 的 dims：主要 1.0，次要 0.5）
质量总分     = Σ(dimensions.yaml 中质量维度权重 × 维度分) / Σ权重
```
参赛者 = “模型 @ harness”。同一模型换 harness 视为不同参赛者。

### Tier0 封顶（v2，v2.1 修正）

Tier0（可用性）失败不清零，而是把该次运行的**所有派生分**封顶到 `v2.tier0_cap`（默认 40）：

| 字段 | 是否封顶 |
|---|---|
| `total`、`dims` | ✅ |
| `tiers`、`editions`、`modules` | ✅（v2.1 之前漏了，会出现「总分 40、基础项 100」的自相矛盾） |

同时保留未封顶原值，供勘误与题目区分度分析：

- `raw_total` / `raw_dims` / `raw_tiers` / `raw_editions` / `raw_modules`
- `capped: bool`、`cap_value`
- 旧评分器（`scorer_version = legacy-1`）只封了 total/dims，用 `capped_core_only: true` 标记，
  读取方据此解释「tiers 为什么可能大于 total」。

## 6. 评分器版本与冻结

- `scorer_version` 随口径变更递增（当前 `v2.1`），写进每份 `score.json`；`rubric_hash` 记录合并 extends 后的 rubric 指纹。
- **只读路径不重算、不写盘**：`aggregate` / `review` / `snapshot` 默认读已落盘的 `score.json`。
  改评分器不会让旧榜单跟着变；要重算必须显式 `aggregate --recompute` 或 `wb regrade`。
- 历史分（`legacy-1`）冻结不动，口径差异只登记在 `data/v2.1-errata.json`（`scripts/errata_v2_1.py` 生成，不回写）。
- 每次重评先把旧分归档到 `runs/<id>/scores/`，`index.json` 记录时间/模式/版本/总分，可回滚。

## 7. 检查项附加字段

| 字段 | 作用 |
|---|---|
| `value_expr` | 多指标组合出一个值 |
| `na_when` | 对指标字典求值的表达式，为真时整项记 `na`（不计入分母）。用于「检查器本身没法判定」的情形，例如接触项一条命名部件都找不到时按 rubric 应记 N/A，而不是按 0 分算 |
| `edition` | `base` / `detail`，展示在 `score.editions` |
| `module` | 细节模块，展示在 `score.modules` |
| `judge` | 人工项评分方式：`absolute` / `pairwise` |

## 8. 待评覆盖率（v2.1）

`pending` 项不进分母是对的（否则等于罚未评项），但必须披露覆盖率，否则
「只评了 36.7% 权重的 90.9 分」会和「评了 80% 权重的 40 分」并排进同一张榜。

- `pending_weight_ratio` / `scored_weight_ratio`：待评 / 已评的权重占比
- `incomplete`：超出 `pending_coverage_warn`（默认 0.25）时置真，界面显示「评分不完整 · 已评 X%」

## 9. 运行期探针采样（v2.1）

创作类页面（`tasks/_common/creative-web.yaml`）的 browser 探针配置：

```yaml
samples: 2
dwell_ms: 22000          # 切到 2.5D 后保持不动，停留这么久
sample_viewports: [[390, 844]]
```

**为什么是「驻留」而不是「多跑几遍」**：实测同一份 V01 产物，崩溃点是
「2.5D 渲染期间跨过页面内部时钟的某个窄窗口」。旧探针只在 2.5D 停留 ~900ms，
是否覆盖窗口全看进入时刻，于是同一份产物重评 4 次得 `40 / 92.88 / 92.88 / 40`。

| 策略 | 检出率 |
|---|---|
| 旧行为（停留 ~900ms） | 1–3 / 6（约 50%） |
| 持续停 2.5D 6s / 10s | 1/4 |
| 持续停 2.5D 16s | 3/4 |
| 每 1.5s / 4s 切换模式停 16s | 0/4（崩溃那帧被挪到 3D 模式下） |
| **停 22s × 2 视口** | **4/4** |

口径：`browser.page_errors` 取**各采样最大值**（任一次崩即 Tier0 失败）；
`console_errors` / `errors_total` 仍只统计主采样，避免同一报错重复计数拉低 E01。

## 10. 重评（v2.1）

三种模式，都会先归档旧分：

| 模式 | 语义 | 耗时 |
|---|---|---|
| `recompute` | 用已有 `metrics.json` 重算 | 秒级 |
| `probe` | 重跑 rubric 声明的全部探针 | 分钟级 |
| `agent` | 清掉 agent 项分数（保留人工分）并给出定向评审提示词 | 立即，等 Agent 回填 |

入口：工作台右键菜单 / `wb regrade <run_id> --mode …` / `POST /api/runs/:id/regrade`。
回滚：`wb score-history <run_id>`、`wb score-restore <run_id> <file>`。

**`agent` 模式绝不动 `by == "human"` 的分数**（含已被人工覆盖过、带 `agent_score` 的项），旧值写入 `manual_scores.history.json`。

## 11. 效率维度
- 期望成功成本 = 单次平均费用 ÷ 达标率；达标率为 0 时为 ∞（得 0 分）。
- 期望达标用时 = 单次平均有效用时 ÷ 达标率。
- 用 `benchmark.yaml` 的固定锚点在对数刻度上换算为 0–100（默认成本 0.3→30 美元、用时 5→180 分钟）。锚点固定，新增参赛者不改变已有分数。
- 参赛者的效率分 = 各题效率分平均；另报告“整套期望成本/用时”（各题之和）。
- 默认不合成综合分；如需要，在 `composite` 中开启并写明权重。

## 12. 置信区间与并列
- 对每个参赛者，在每道题内部有放回重抽运行（默认 2000 次），重算质量总分，取 2.5%/97.5% 分位。
- 排名：按质量总分降序；与本组首位置信区间重叠的记为并列（名次加“=”）。
- 每题只有 1 次运行时区间会退化，报告中应提醒“运行次数不足”。

## 13. 防天花板设计清单
1. 三层权重，卓越层单项权重高。
2. 能用连续指标就不用通过/不通过（帧率、误差、比例、通过率、延迟）。
3. 隐藏测试覆盖边界、时区、并发、安全，而不只是主流程。
4. 埋入“题面之外”的难点：T08 未报告缺陷 B5、T06 两处需求矛盾、T07 规格空白。
5. 精确目标值：T05 发动机数量、分离时刻；T06 真实意图的 4 小时与今明两天窗口（只有问了才可能命中）。
6. 分层得分表单独报告：基础项普遍满分时，看进阶/卓越层。
7. 题目分析：跑完一轮后替换“天花板”项。
