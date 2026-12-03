# Bench 评分与探针排查实战指南

> 沉淀自 Coding Bench v1.0 + v2.0 全量 Agent 审查（1333 项）与异常分数（`0` / `40` / `100`）系统复核实践。已知探针问题台账见 [probe-issues.md](probe-issues.md)。

---

## 独立上下文审计（不改评分）

新运行仅在原生成提示词前插入冻结的 `context-boundary/v1`；关闭旧运行约定头也保留该段。新来源哈希、指定技能和随题文件快照写入 `rN.run.json.context_policy`，不添加会被旧 boundary 扫描的相邻侧文件。已有运行（含 prepared）的预览、复制均使用旧存档，不自动升级；采用新增约束需显式创建下一次运行。

```powershell
.\wb.cmd context preflight "供应商/模型/B1/r1" --json
.\wb.cmd context audit "供应商/模型/B1/r1" --json
.\wb.cmd context audit "供应商/模型/B1/r1" --log "明确日志.jsonl" --save --json
.\wb.cmd context audit --all --json
.\wb.cmd context review "供应商/模型/B1/r1" --finding "线索ID" --decision dismissed --note "复核依据" --save --json
.\wb.cmd context export --all --format csv
```

- `context` 直接调用本地标准库 Python，不进入 `ensureServer()`；默认不写盘、不启动工作台、不调用模型。`--save` 仅写 `bench-data/context-audits/<身份哈希>/` 的版本化报告、当前索引或复核记录。
- preflight 分开输出 `prompt/workspace/skills`。损坏的提示词、错误的工作目录/Git 根和未替换占位符使 `blocking=true`（退出码 1）；自动发送方可据此阻止准备错误。旧版提示词、全局自动注入不可观察和技能快照缺失是警告/未知，不等于污染停跑指令。
- 普通题未指定 Skill 即不用；A/C 保持原题条件。晚准备的指定技能仅在首次开跑前登记；重置计时、交付后审计不补写发车前快照。
- 审计读取有限的归档日志、登记指向且核验关联的日志，或显式 `--log`。支持 Codex item/native response 事件、Agy step/tool ACTIVE/DONE 和带工具名/参数/结果的通用 JSONL；其他格式只保留候选提及并标部分覆盖。JSONL 尾部、超长行、缺结果和动态 shell 路径会降级。`audit --all` 只在固定层级逐层检查目录后再枚举，进入前拒绝符号链接和目录联接，不先扫描链接目标再排除结果。
- `policy_version`、`coverage`、`finding_kind`、`review_state` 与 `prompt_provenance` 独立解释。模型自报不是独立的无污染证明；没有命中不代表干净。摘要不保存返回正文；凭据与无关个人路径信息脱敏，原始日志保持不变。
- 登记成功后异步审计一次，缺日志或审计失败不阻塞登记和评分；CLI 终态后可再次审计。工作台 GET 只读已存报告，用文件指纹提示过期；CLI 复核重新比较日志/输入 SHA-256。无独立报告的存储迁移显示证据不可用。
- 发现或怀疑历史信息进入上下文：停止继续获取，仍完成原题，在已有 `FINAL_MESSAGE.md` 说明来源类别和受影响环节，不复述内容、不宣称污染已清除；评测侧标待复核，不停跑、重跑、扣分或自动剔除。
- 新审计不修改旧 AC13、rubric、score/metrics 或榜单聚合。历史运行不按新版通用 Skill 限制追溯扣分；新旧辅助条件不同，混合查看时须保留版本说明。

## 1. 待评盘点口径与 CLI 陷阱

- **不要只看 `wb status --json` 判断全库待评数**：`workbench/server/index.ts` 的 `getAgg()` 默认读 `'history'`（v1.0）视图，因此 `wb status --json` 中的 `pending.agent` / `pending.human` 只反映 v1.0，会隐藏 v2.0（`B1–B8`、`V01–V08`）的待评项。
- **全库真实待评必须用 `wb pending`**：
  ```powershell
  .\wb.cmd pending --method agent --json
  .\wb.cmd pending --method human --json
  ```
  或直接统计 `bench-data/runs/*/score.json` 中 `items[].status == "pending"`。
- **Windows PowerShell UTF-8 BOM 解析**：`wb.cmd ... --json` 通过管道交给 Python `json.load(sys.stdin)` 时可能带 UTF-8 BOM；解析脚本应统一使用 `utf-8-sig` 或 `.lstrip("\ufeff")`。

---

## 2. Agent 审查并行与质量控制（Swarm SOP）

- **与人工评分完全解耦**：`scoring.py` 对 `method="agent"` 与 `method="human"` 独立读取 `manual_scores.json`，且全库 rubric 中 Agent 项不依赖人工项。**人工待评不阻塞 Agent 审查，反之亦然**；后续重跑自动探针（`--mode probe` / `--only ...`）也会保留已打好的 Agent 分。
- **互斥分片 + 横向打分**：
  1. **按 `task` 划分互斥工作集**：确保绝不会有两个并发 Agent 同时向同一个 `run_id` 写入 `wb score`。
  2. **按 `item_id` 横向评分**：在每个 `task` 内部，同一检查项横向评完所有运行后再切下一项，避免锚点漂移（见 `skills/bench-workbench/references/agent-review.md`）。
  3. **探针重跑与写分错峰**：若某个 `run_id` 正在重跑探针（写 `metrics.json` / `score.json`），打分 Agent 应先评其他任务或显式等待探针重跑完成通知后再写该运行。
  4. **独立 Verifier 抽检**：按每 3–4 个评分 worker 配 1 名 Verifier（后端与视觉分开），抽检 `manual_scores.json`、`output/` 原文与 `wb check` 结果，核查是否有“无行号/无现象的空泛评语”或跨界修改 `method="human"`。

---

## 3. 并发 `wb score` 与 `wb sync` 的互斥规则

- **禁止在批量 `wb score` 期间并发执行 `wb sync`**：`wb sync` 会重新扫描磁盘并刷新服务端内存中的 `bench-store.json`。实测并发期间调用 `wb sync` 会用前一刻快照覆盖正在进行的 `wb score` 写入，造成“磁盘 `score.json` 已完成、但 `wb pending` 仍显示残留待评”的假回滚现象。
- **正确收口顺序**：
  1. 确认所有评分 worker 与探针重跑任务全部结束；
  2. 执行一次 `.\wb.cmd sync --json`；
  3. 再运行 `.\wb.cmd pending --method agent --json` 与 `.\wb.cmd status --json` 做最终清零验收。

---

## 4. 异常总分（`0` / `40` / `100`）必查清单

遇到总分为 `0.0`、`40.0` 或 `100.0`（或关键维度出现极端值）时，先查因、再决定是判为模型真实水平还是探针/口径问题：

| 异常特征 | 优先检查字段 | 常见真实故障 vs 探针/口径假象 |
|---|---|---|
| **`0.0` 分** | `score.json` → `gate_fail`、`claims.missing_list` | **真实失败**：交付目录缺失，或最终汇报明确声明了未交付脚本且未说明删除；<br>**假象误杀**：`claims_probe` 误抓反引号 CLI 命令、否定/删除声明、CDN 库名后缀（`three.min.js`），或跨版本 `rubric` 重算缺少新字段（如 v1.0 `T03A` 的 `files.grep_usage.framework`）。 |
| **`40.0` 分（`capped=True`）** | `score.json` → `tier0_fail`、`metrics.json` → `notes`、`_grading/browser_errors.json` | **真实故障**：运行期真实 `pageerror` / 崩溃；<br>**假象误封顶**：`__hf` 暂停的作品 `t=0` 黑场淡入未 `seek(t)` 导致 `capture.default_nonblank=False`，或评测沙盒缺少 `chrome-headless-shell.exe` 导致浏览器类探针崩溃计 `0` 而非 `N/A`。 |
| **`100.0` 分** | `score.json` → `incomplete`、`scored_weight_ratio`、`metrics.json` → `tl.text_frames` | **局部虚高**：`incomplete=True`（大量人工/Agent 项尚在 `pending`，`100.0` 仅代表少量自动权重）；<br>**探针空过**：Canvas2D `fillText` 字幕未被 DOM 扫描命中导致 `tl.text_frames=0`，旧版除零保护输出 `0.0` 误送满分。 |

---

## 5. 探针维护与局部 CLI 重跑节奏

- **评分优先，先建档后重构**：当主任务是推进评分时，不要在未规划的情况下大规模重构探针；将所有发现的缺陷统一登记到 [probe-issues.md](probe-issues.md)（写清 `文件:行号`、触发条件、受影响 `run_id` 与后续重跑范围），仅对会直接阻塞当前评分或造成大面积 0/40/100 误判的缺陷做最小修复。
- **按探针精确重跑（省时）**：
  ```powershell
  python skills/bench-grader/scripts/bench.py --data bench-data grade --only <probe_name> --fast bench-data/runs/<run_id>
  ```
  `runs.py` 已在每次运行探针前自动清空该探针自身的历史指标与历史 `metrics.notes`（含旧无前缀格式，见 `P-09`），并自动为新备注打上 `[<probe_name>] ` 标签，支持安全重复局部重跑。
- **同步 `.agents/skills/` 镜像**：修改 `skills/bench-grader/` 下的源码或文档后，运行中的 `wb` 服务不会自动更新 `.agents/skills/`，需显式执行：
  ```powershell
  .\wb.cmd skills sync --json
  ```
  注意 `wb skills sync` 出于安全隔离会故意跳过 `tasks/*/hidden/*`，且不会自动删除源目录中已移除的旧文件；清理冗余文件后需同步检查 `.agents/skills/bench-grader/`。

---

## 6. 探针测试与排障实战补充（2026-11-27）

- **全量测试必须用 `python -m pytest`（而非裸 `pytest`）**：Windows 环境下 `PATH` 中的裸 `pytest` 可能指向未安装 Playwright Chromium 的旧 Python 3.12 环境，导致 `test_capture_probes.py` 等浏览器测试被静默 `SKIP`；务必使用 `python -m pytest skills/bench-grader/scripts/tests -q`（Python 3.14 环境）以覆盖全部浏览器与时间轴回归测试。
- **区分 `P-16` 宿主缺 `python3` 与模型打包路径错误**：复核 `api.* = N/A` 时必须查看 `_grading/server.log` 原文。若报错为 `python.exe: can't open file '.../subdir/server.py': [Errno 2] No such file or directory`，说明 `python3` 已成功启动、属于模型自身 `bench.json` 相对路径写错（真实失败，不得豁免为 N/A）。另：在 Windows 评测机上，使用 POSIX shell 语法（如 `sh -c '...'`、`exec python3 ...`）的 `bench.json` 会因宿主 OS 差异启动失败，需与模型代码缺陷区分记录。
- **复核 `P-27` Codex `MEMORY.md` 边界线索**：`agent.py` 仅跳过 harness 注入的 `system`/`developer`/`session_meta`/`turn_context` 前导行，保留对模型主动发起的 `command_execution`（如 `rg`/`Get-Content` 读取 `~/.codex/memories/MEMORY.md`）的拦截；实盘复核应结合 `wb context audit` / `wb context review` 核验会话归属与返回正文。
- **`video` 探针离线优先加速**：`video.py` 加载 `faster_whisper` 时优先使用 `device="cpu", compute_type="int8", local_files_only=True` 并做进程内模型缓存，避免无外网/代理受限时卡死 HuggingFace 联网检查并回退至极慢的 CPU FP32 `openai-whisper`（单条可由 >240s 降至 ~15–26s）。
- **重负载批量重跑遵守硬件热/功耗防护**：批量执行 `browser` / `timeline` / `video` / `api` 重跑时默认单并发串行、小批次执行，并在批次间核查 GPU 温度/降频标志与系统空闲内存。

---

## 7. v2.0 人工项端测代理流水线（2026-12-03）

> 完整红线、三段式端测细节、八大主题检查卡与可直接派发的主提示词模板维护在 **[agent-human-grading-sop.md](agent-human-grading-sop.md)**；本节仅记录与全库运维衔接的关键操作要点。

- **适用范围与隔离**：仅针对 v2.0（`V01–V08`）的 `method="human"` 项，**不动 v1.0（`T01–T08`）冻结分**，也不影响已评好的 `method="agent"` 分与自动探针 `metrics.json`。普通 `method="agent"` 审查会话仍不得顺手修改 `human` 项。
- **开跑前必做冷备份与去重体检**：
  1. `wb score-restore` 只回滚 `score.json`，**不会还原 `manual_scores.json`**；大规模清分或批量写入前，先将 `bench-data/runs/V*/{manual_scores.json,score.json}` 冷备份到仓库外或被 `.gitignore` 忽略的 `scratch/` 备份目录。
  2. 按 `(task, ws_ref)` 检查是否有同一 `rN` 工作区重复导入产生的孤儿 `run_id`（优先以 `model/<ws_ref>.run.json` 里的 `grader_run_id` 为正本，冗余克隆移入 `bench-data/trash/` 并登记回收站，避免白评重复产物或用 `wb run discard <orphan>` 误伤共享的 `rN.run.json`）。
- **强制按题横评与尺规统一**：
  - 禁止单模型纵评；每题先抽 3–4 个跨档位样本跑完端测立好 `2 / 5 / 8 / 10` 视觉标杆，再横着评完该题全部唯一 run。
  - v2.0 统一用 `scale: "human-10"`（`0..10` 整数）对照 [human-levels.json](../skills/bench-grader/config/human-levels.json) 定档；`V05`/`V06` 严格按 `H00`（工程稳健）与 `H11`/`H10`（手感与辅助按钮）双轨标尺打分，避免无按钮作品被双重扣分。
- **三段式端测与硬件并发控制**：
  - 流水线 A（视频 `V07A`/`V07C`/`V08` 及带 mp4 的 `V03`）：`ffmpeg` 从 `t=0` 按 `1 fps` 全片抽帧拼 `3×3` 九宫格 + 原声试听 + `ebur128`/波形 + 暗场/冻帧疑点 `8 fps` 复核，可 3–4 路并发。
  - 流水线 B（网页/3D `V01–V06` 及无 mp4 的 `V03`）：本地随机端口 `("127.0.0.1", 0)` 直起静态服 → 内置 `browser` 子智能体真人探索全控件与 `390×844` 手机端（等 2 帧 `rAF` 稳定再截，并发 ≤ 2 路）→ 主评审模型逐张 `read_file` 亲看并核验 `__bench.setView` → 显卡空档独立补采只读 F12 指标（标注 `EffectComposer` 引起的 `calls=1, tris=1` 失真）。
- **写入与统一收口**：
  - 单项写入使用 `.\wb.cmd score <run_id> <item_id> <0-10> --by human --scale human-10 --note "[端测评审] ..." --json`；整 run 批量提交使用带 `x-wb-token`（来自 `workbench/.runtime/runtime.json`）的 `POST /api/runs/:id/manual`（`timeout >= 180s`）。
  - 批量写盘期间**严禁并发执行 `wb sync`**；待所有分片彻底结束后，统一执行一次 `.\wb.cmd sync --json` 并用 `.\wb.cmd pending --method human --json`（UTF-8 BOM 兼容）清零验收。
