# Coding Bench v2.0 端测 Agent 人工评分 SOP 与执行提示词指南（v2.0 量产版）

> 本文档定义 **端测视觉与交互 Agent** 接管 Coding Bench v2.0（`V01–V08`）`method="human"` 人工评分项的完整标准作业流程（SOP）、不可逾越红线、三段式实操与 F12 性能诊断规范、双轨打分标尺、CLI / Batch API 录入协议与可直接派发的主提示词模板。
>
> 本版本沉淀自 **Kimi K2.8 全 8 题（78 项）完整实盘试跑** 与 **`V05`/`V06` 多模型真机同框横向校准** 经验。
>
> 相关基础规范：[仓库总规则](../AGENTS.md) · [评分实战指南](grading-playbook.md) · [探针台账](probe-issues.md) · [v2.0 协议](../skills/bench-grader/references/v2-protocol.md) · [0–10 逐档标准](../skills/bench-grader/config/human-levels.json)

---

## 一、核心定位与不可逾越的红线（人眼视觉 + F12 诊断 + 结构化录入）

`method="human"` 人工项与 `auto` 自动探针、`method="agent"` 代码审查存在本质边界：**人工项评估的是“真实用户打开后亲眼所见、亲手所感的作品质量”，而不是跑第二套自动规则脚本。**

因此，端测 Agent 必须把自身定位严格锁定为：**“人眼级全视觉亲看 + 浏览器真人交互实操 + F12 运行态性能听诊 + 影音检片仪表辅助 + `human-10` 统一尺规录入”**。

### 1.1 绝对禁止清单（红线，违者整批作废）

1. **禁止复用自动探针预采产物替代真实观看**：严禁读取或依赖 `_grading/capture/`、`_grading/screens/`、`rig_audit.json`、`voxel_audit.json` 或自动探针指标来推算、猜测人工项分数。
2. **禁止编写规则或批量脚本替代真人体验**：严禁编写 Playwright 批量点击脚本、自动勾选走查清单脚本、像素差异/重叠检测脚本，或通过阅读被测源码静态猜测视觉效果、UI 控件数量或流畅度。
3. **禁止跳过视频 1 fps 全程抽帧**：所有视频与定格动画必须从第 0 秒起完整按 `1 fps` 抽帧拼 `3×3` 九宫格并逐张亲眼看完，严禁只抽首尾帧、随机抽几帧或用脚本挑选“代表帧”。
4. **禁止单模型孤立纵评**：实战已证实单模型孤立纵评会导致 `+2~3` 分的锚点漂移（没见过同题天花板时容易对中等作品高打 `8/10`）。**必须严格按题目逐一横评，且每开一道题先做 3–4 个跨档位样本的真机标杆锚定**。
5. **禁止混用旧 `0–3` 尺规与新 `0–10` 尺规**：旧 `0–3` 按 `score / 3` 折算（`3/3 = 100%`），而 `human-10` 按 `score / 10` 折算；两者混排会产生 `+10~20` 分的结构性尺规通胀。v2.0 人工项必须统一采用 `scale: "human-10"`（`0..10` 整数）并严格对照 [human-levels.json](../skills/bench-grader/config/human-levels.json) 定档。
6. **禁止批量写分期间并发执行 `wb sync`**：写盘期间并发执行 `wb sync` 会用旧快照覆盖正在写入的分数（见 [grading-playbook.md](grading-playbook.md)）。必须等所有写入彻底结束后执行一次最终 `.\wb.cmd sync --json`。
7. **禁止未经用户明确指令改动 v1.0 冻结运行**：`T01–T08` 所属 v1.0 历史版永久冻结；本 SOP 仅处理 v2.0 `V01–V08`。
8. **禁止高并发启动重 3D 浏览器实例**：`V01–V06` 均为重 WebGL / Three.js 场景，单机同一时刻最多开启 **2 个**（极限不超过 3 个）重 3D 端测浏览器实例，防止 GPU 抢占与热降频污染流畅度判断。

### 1.2 允许且提倡的技术定位边界

| 环节 | 允许的标准做法 | 为什么要这样做 |
|---|---|---|
| **视频物理抽帧** | `ffmpeg` 从 `t=0` 按 `1 fps` 无条件抽帧 + 拼 `3×3` 九宫格；疑点秒数补 `8 fps` 局部复核 | 纯物理转码，不替代判断；**每一张九宫格与局部复核图均由多模态模型亲眼 `read_file` 审看** |
| **网页 / 3D 端测** | 绕开 Workbench `#/stage`，本地随机空闲端口直起作品静态服，由内置 `browser` 子智能体真人点击、拖拽、拉近、漫游、切 `390×844` 手机端并实时截图 | 避开 `#/stage` 3 秒轮询、跨域 `<iframe>` 阻断、无确认单选与快捷键误触，确保视觉模型看到真实实时渲染 |
| **性能与工艺诊断** | 在 GPU 空档独立跑一轮只读硬件 GPU F12 采样（帧率、P95/P99、Draw Calls、内存趋势）与影音检片仪表（`ebur128`/波形/静帧） | “流畅度 = 性能优化”：F12 是听诊器而非替身，把肉眼模糊的掉帧、未合批、切换显存泄漏、暗场淡入淡出变成客观铁证，且无需读源码 |
| **分数录入** | 审毕后用 `wb score ... --by human --scale human-10` 或 `POST /api/runs/:id/manual`（带 `x-wb-token`）写入 | 零 WebUI 误操作风险，自动同步 `manual_scores.json`、`score.json` 与工作台 |

---

## 二、开跑前体检、冷备份、互斥分片与同题标杆锚定

### 2.1 开跑前必做三项体检（防返工与不可逆覆盖）

1. **冷备份全库 `manual_scores.json` 与 `score.json`**：
   - `wb score-restore` 只还原 `score.json`，**不会还原 `manual_scores.json`**。每次大规模开跑或清分前，必须先把 `bench-data/runs/V*/{manual_scores.json,score.json}` 整批冷备到会话临时目录或 `scratch/backup-*`（不进 git）。
2. **盘点全库真实待评（兼容 Windows UTF-8 BOM）**：
   - `wb status --json` 默认仅统计 v1.0 `history` 视图，会隐藏 v2.0 待评。必须用 `wb pending` 核查：
   ```powershell
   .\wb.cmd pending --method human --json | python -c "import sys,json; items=json.loads(sys.stdin.buffer.read().decode('utf-8-sig')); v2=[i for i in items if i['task'].startswith('V')]; print('v2_items:', len(v2), 'v2_runs:', len(set(i['run_id'] for i in v2)))"
   ```
3. **重复导入克隆体检**：
   - 开评某题前，按 `(task, ws_ref)` 与 `output/` 哈希核对是否存在同一 `rN` 工作区被重复登记的孤儿 `run_id`；如发现冗余克隆，应保留 `rN.run.json` 中 `grader_run_id` 指向的正本，避免重复评测同一份产物。

### 2.2 v2.0 全量唯一待评基线（去重且清零旧人工分后）

> 另有 v1.0 历史冻结版 `T01–T08`（默认永久不动）。下表为去重后全部 **287 个唯一 v2.0 运行（2,768 项人工检查项）**：

| 题号 | 题目名称 | 类别 | 唯一 runs | 每 run 人工项 | 人工项总数 | 主要呈现形式与通道 |
|---|---|---|---:|---:|---:|---|
| `V01` | 鹈鹕骑自行车 | 3D + 2.5D 交互 | 36 | 11 (`V01-H00..H10`) | 396 | 流水线 B：WebGL/Canvas 3D 与 2.5D 切换 |
| `V02` | 自行车 | 3D 机械 + 交互 | 37 | 9 (`V02-H00..H08`) | 333 | 流水线 B：Three.js 机械传动与多部件特写 |
| `V03` | Minecraft 定格短片 | 3D 叙事动画 + 音频 | 35 | 13 (`V03-H00..H12`) | 455 | 双轨：33 个有 mp4 走流水线 A+B；2 个无 mp4 走实播 |
| `V04` | Aether-9 3D 官网 | 3D 官网 + 手机端 | 35 | 11 (`V04-H00..H10`) | 385 | 流水线 B：产品官网滚动、火箭拆解飞出、发射特效 |
| `V05` | 方块世界宏大建筑 | 3D 体素 + 内部漫游 | 33 | 12 (`V05-H00..H11`) | 396 | 流水线 B：宏大体素建筑、昼夜切换、室内漫游 |
| `V06` | 逼真建筑 | 3D 写实建筑 | 34 | 11 (`V06-H00..H10`) | 374 | 流水线 B：PBR 材质、黄昏光影、街道环境、重渲染 |
| `V07A` / `V07C` | Tempo 动效短片 | 动效视频 + 音乐踩点 | 31 + 13 | 6 (`V07-H01..H06`) | 264 | 流水线 A：15s 成片视频（`review.mp4` / `*.mp4`） |
| `V08` | Aether-9 发布宣传片 | 成片视频 + 字幕混音 | 33 | 5 (`V08-H01..H05`) | 165 | 流水线 A：21–38s `final.mp4`（旁白、字幕、BGM） |
| **合计** | **v2.0 全部 8 主题** | — | **287** | **5–13** | **2,768** | — |

### 2.3 推荐推进波次、互斥分片与并发上限

- **按波次逐题横评**：
  - **Wave 1（纯视频，66 唯一 run）**：`V07A` (31) → `V07C` (13) → `V08` (33)（共 77 runs，可 3–4 路并发）；
  - **Wave 2（3D 建筑，67 唯一 run）**：`V05` (33) → `V06` (34)（每波并发 ≤ 2 路重 3D 浏览器）；
  - **Wave 3（强交互 3D/Web 与定格短片，143 唯一 run）**：`V04` (35) → `V01` (36) → `V02` (37) → `V03` (35)。
- **严格互斥分片**：多 Agent 并行时按互不重叠的 `run_id` 切分，严禁两个 Agent 同时写同一个 `run_id`。
- **并发与热保护**：
  - 流水线 A（纯视频）：并行 **3–4 路**；
  - 流水线 B（3D 浏览器）：全机同时运行 **不超过 2 路**（极限 3 路），且独立 F12 GPU 采样必须在无其他 3D 浏览器争抢显卡的空档运行。

### 2.4 同题标杆锚定（每题强制第 0 步）与双模式

每开启一道新题之前，必须先完成 **Anchor Calibration（标杆锚定）**：
1. 从该题唯一 run 列表中挑选 **3–4 个跨厂商、预期跨档位的代表样本**；
2. 完整走完流水线 A 或 B（全看九宫格 / 全真机截屏 + F12 采集）；
3. 将 3–4 个样本的实拍图并排对照 [human-levels.json](../skills/bench-grader/config/human-levels.json)，明确写出本题 **低档（1–3 分）/ 中档（4–6 分）/ 高档（7–8 分）/ 天花板（9–10 分）** 的具体画面、交互与性能锚点，整理为 `ANCHORS_SUMMARY` 注入后续同题所有 worker；
4. **两种执行模式**：
   - **`DRY_RUN`（验货试跑模式）**：完整执行看图、端测、F12 采样与拟定打分，仅输出报告与 JSON 草案，不写盘；
   - **`COMMIT`（正式入库模式）**：先生成完整证据表，再经 `wb score` 或 Batch HTTP API 入库。

---

## 三、两条标准执行流水线（SOP）

### 3.1 流水线 A：视频 / 动效类（`V07A`、`V07C`、`V08` 及带 mp4 的 `V03`）

#### Step 1：定位成片视频
- `V08`：优先取 `bench-data/runs/<run_id>/output/*/final.mp4`（排除 `silent` 纯无声渲染）。
- `V07A` / `V07C` / `V03`：优先取 `bench-data/runs/<run_id>/_grading/timeline/review.mp4`；若缺失，取 `output/` 下成片 `.mp4`；若两者皆无（如无 mp4 的 `V03`），自动切换至 **流水线 B 浏览器分段实播模式**。

#### Step 2：`ffmpeg` 从头 1 fps 抽帧并拼 `3×3` 高清九宫格
- 所有中间图、波形图与音频输出到会话临时目录（如 `<artifact_dir>/scratch/<run_id>/`），**严禁写入 `bench-data/runs/<run_id>/output/`**。
- 实测九宫格张数参考：`V07A/V07C`（15s）→ **2 张**；`V08`（21–38s）→ **3–5 张**；`V03`（48–64s）→ **6–8 张**。

```powershell
$VIDEO = "bench-data/runs/<run_id>/output/aether9-promo/final.mp4"
$OUT   = "<scratch_dir>/<run_id>"
New-Item -ItemType Directory -Force -Path $OUT | Out-Null

# 1. 从 t=0 按 1 fps 全片抽帧并拼 3x3 九宫格（每格 640x360，带时间码水印）
ffmpeg -y -i $VIDEO -vf "fps=1,scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2:black,drawtext=text='%{pts\:hms}':x=12:y=12:fontsize=24:fontcolor=white:box=1:boxcolor=black@0.65,tile=3x3:padding=4:color=0x18181b" -q:v 2 "$OUT/grid_%02d.jpg"

# 2. 抽原声 MP3（供多模态亲听）、响度统计（ebur128）、波形图与暗场/静帧疑点提示
ffmpeg -y -i $VIDEO -vn -q:a 2 "$OUT/audio.mp3"
ffmpeg -nostats -i $VIDEO -af "ebur128=peak=true" -f null - 2> "$OUT/ebur128.txt"
ffmpeg -y -i $VIDEO -filter_complex "showwavespic=s=1200x220:colors=#38bdf8" -frames:v 1 "$OUT/waveform.png"
ffmpeg -nostats -i $VIDEO -vf "blackdetect=d=0.1:pix_th=0.10,freezedetect=n=0.002:d=1.5" -f null - 2> "$OUT/anomalies.txt"
```

#### Step 3：视觉模型逐张亲眼全看 + 疑点秒数 `8 fps` 防误杀复核
- 按 `grid_01.jpg`, `grid_02.jpg`, ... 顺序调用 `read_file` **逐张看完**，边看边记录精确秒数证据。
- **防冤杀铁律**：`blackdetect` / `freezedetect` 命中暗场或停顿（例如开场/转场的暗底淡入淡出）时，**严禁直接判为黑屏闪烁扣分**！必须对该疑点区间（如 `t=4.0..6.0`）加抽 `8 fps` 局部九宫格并由视觉模型亲眼复核确认：
```powershell
ffmpeg -y -ss 4.0 -t 2.0 -i $VIDEO -vf "fps=8,scale=480:270,drawtext=text='%{pts\:flt}':x=8:y=8:fontsize=20:fontcolor=white:box=1:boxcolor=black@0.65,tile=4x4:padding=3:color=0x18181b" -q:v 2 "$OUT/sub_4_6.jpg"
```

#### Step 4：原声试听 + 检片仪表对照
- 通过 `read_file` 亲听 `audio.mp3` 并审看 `waveform.png` + `ebur128.txt`：
  - 核对整体积分响度（LUFS）、True Peak（是否 > `0 dBTP` 削波爆音）、动态范围（LRA）；
  - 听辨人声清晰度、发音误读（如把 “Aether” 读错）、机械腔、BGM 在人声段是否压低（ducking）以及重拍点与视觉转场是否卡准。

---

### 3.2 流水线 B：3D / 建筑 / 交互网页类（`V01–V06` 与 `V03` 网页端）

采用经实盘验证最稳健的 **“三段式分工架构”**：

#### 段 1：起本地随机端口静态服 + 内置浏览器真人交互与实时截图
- **本地静态服规范**（避免 Windows `TIME_WAIT` 端口冲突与 `.mjs` MIME 报错）：
  - 直接托管 `bench-data/runs/<run_id>/output/<作品子目录>`，绑定 `("127.0.0.1", 0)` 分配临时空闲端口，显式注册 `.js`/`.mjs -> application/javascript`、`.css -> text/css`、`.svg -> image/svg+xml`。
  - **严禁在 `#/stage` 跨域 `<iframe>` 内操作**；单个 run 测完立即释放端口与关闭页面。
- **内置 `browser` 子智能体真人实操清单**：
  1. **桌面首屏（`1440×900`）**：等待 CDN（如 `unpkg.com` / `jsdelivr`）与 3D 场景加载稳定 4–5 秒后拍首屏图；
  2. **`H00` 全控件走查**：列出页面上所有可见可点击/可拖动/可输入 DOM 控件（或显式确认 0 控件），逐一真实操作一遍（反复切 2–3 次验证状态切换与无崩溃），同步测试 HUD 标注的快捷键（如 `1–5`、`WASD`、`H`、`Space`）；
  3. **多角度环绕与特写**：左键拖拽 360° 环绕（正面、侧面、背面、俯视）、滚轮拉近特写关键结构与材质细节、右键平移与极限低仰角拖拽（**必查地面/水面防穿透夹紧，看是否钻入地下/水底看到模型空壳**）；
  4. **题型专属实操**：2.5D↔3D 切换、机械高速传动、火箭 5+ 部件点击飞出与发射演示、走进建筑内部大厅/楼梯漫游、切换白天/黄昏/夜晚；
  5. **移动端 `390×844` 适配与还原**：切 `390×844` 后**必须等至少 2 秒 / 2 帧 `rAF` 稳定再截图**（规避 WebGL 画布异步 resize 残留假象），查 HUD 重叠/裁切/横向溢出；切回 `1440×900` 同样等 2 秒稳定后再拍终图。
  - 每个 run 通常实拍 **12–24 张** 实操截图。

#### 段 2：主评审模型逐张 `read_file` 亲眼审图 + 契约命名视角补查
- 对段 1 产出的每一张关键截图，主评审模型必须亲自调用 `read_file` 逐张审看，记录精确到截图名的视觉/结构/穿模/悬浮/排版证据。
- **`__bench.setView` 契约视角必查（防 `H03` 误判）**：对页面本身没有视角按钮的作品（常见于 `V03`、`V05`、`V06`），必须在独立只读采样阶段按契约调用 `window.__bench.setView(id)` 截出全部 5–6 个命名视角并由主评审模型逐张 `read_file` 审看（实战曾借此抓出 `V03` `hero_front` 被树叶挡死、`V05` `interior` 正中灯笼挡龙椅等隐藏缺陷）。

#### 段 3：GPU 空档独立只读 F12 运行态性能采样（不读源码）
因为内置 `browser` 子智能体沙盒不允许 `page.evaluate`，且并发重 3D 浏览器会互相抢占 GPU 导致 FPS 失真，因此将 F12 采样拆成**独立空档只读步骤**（复用 `skills/bench-grader/scripts/benchlib/probes/jslib.py` 的 `browser_session` 自动启用本机硬件 GPU + `goto_with_cdn_retry` 防外网 CDN 首跳超时）：

1. **交互态帧稳定与响应**：在持续 3–5 秒真实交互（拖拽/播特效/高速运转）窗口内采样 `rAF` 帧间隔，输出 **交互态平均 FPS、P50 / P95 / P99 帧时（ms）、掉帧率（>33.3ms）、Long Tasks（>50ms 次数与最长毫秒）** 与点击响应 **INP（ms）**。
2. **WebGL / Three.js 渲染与显存趋势**：
   - 抄录 `window.__renderer.info.render`（`calls`、`triangles`）与 `info.memory`（`geometries`、`textures`）在初始态与多次切换/操作后的差值（识别显存泄漏与合批优化水平）；
   - **关键防坑规则（`EffectComposer` 计数失真）**：若作品使用了 Three.js `EffectComposer` 后期管线，最后一帧全屏后处理 Pass 会覆盖 `renderer.info.render`，导致输出 **`calls: 1, triangles: 1`**。遇到 `calls == 1 && triangles <= 2` 时，**严禁误判为“极致合批优化”**，应标注为 `EffectComposer 末通道覆盖`，转以交互态 FPS / P95 / Long Tasks / 内存稳定性为准！
3. **JS Heap、移动端溢出与全周期报错**：
   - 抄录 `performance.memory.usedJSHeapSize` 初始/操作后差值；
   - `390×844` 下检查 `document.documentElement.scrollWidth > window.innerWidth` 与画布 DPR 限流；
   - 汇总全程 `console.error`、`pageerror` 与 WebGL 告警。

> **F12 只读采样核心片段**（严禁用于批量点击或替代人眼看图）：
> ```js
> (() => {
>   const r = window.__renderer;
>   const mem = performance.memory ? {
>     usedMB: +(performance.memory.usedJSHeapSize / 1048576).toFixed(1),
>     totalMB: +(performance.memory.totalJSHeapSize / 1048576).toFixed(1)
>   } : null;
>   const info = r && r.info ? {
>     calls: r.info.render.calls,
>     triangles: r.info.render.triangles,
>     geometries: r.info.memory.geometries,
>     textures: r.info.memory.textures,
>     effectComposerSuspected: r.info.render.calls === 1 && r.info.render.triangles <= 2
>   } : null;
>   const overflowX = document.documentElement.scrollWidth > window.innerWidth;
>   const canvas = document.querySelector('canvas');
>   const canvasSize = canvas ? { w: canvas.width, h: canvas.height, cssW: canvas.clientWidth, cssH: canvas.clientHeight } : null;
>   return { mem, info, overflowX, canvasSize, dpr: window.devicePixelRatio };
> })()
> ```

---

## 四、八大主题（`V01–V08`）专项端测与校准标尺

### 1. `V01` 鹈鹕骑自行车（11 项：`V01-H00` ~ `V01-H10`）
- **全部人工项**：`H00` 交互走查 · `H01` 整体观感 · `H02` 材质光照 · `H03` 命名视角构图 · `H04` 骑行动作自然度 · `H05` 一眼认出鹈鹕 · `H06` 自行车结构可信度 · `H07` 长喙/喙尖钩/喉囊/眼 · `H08` 鸟腿反向踝关节/全蹼足踩踏贴合 · `H09` 翅膀扶把与羽毛层次 · `H10` 2.5D↔3D 一致性与相位保持。
- **必做实操与看图**：点遍所有控件并反复切 `2.5D ↔ 3D` ≥ 3 次；拍头部特写、腿足踩踏连续 2–3 帧（重点查链条是否悬空直插、下喙有无穿帮小部件、脚掌贴合度）、2.5D/3D 同相位对比。
- **必采 F12**：`2.5D ↔ 3D` 切换 INP 与 `geometries/textures` 泄漏检查；高速骑行交互态 FPS/P95/Draw Calls；2.5D 持续驻留报错监控。

### 2. `V02` 自行车（9 项：`V02-H00` ~ `V02-H08`）
- **全部人工项**：`H00` 交互走查 · `H01` 整体观感 · `H02` 材质光照 · `H03` 命名视角构图 · `H04` 车架几何轮径协调 · `H05` 传动系统同步 · `H06` 轮组辐条胎纹不闪烁 · `H07` 前叉车把刹车线转向 · `H08` 运行动感与流畅。
- **必做实操与看图**：遍历视角/速度/转向控件；拉近特写 **车架头管与前叉连接处（防脱节）、牙盘-链条-飞轮-后拨连续 2 帧、辐条交叉、车把与刹车线走线**；查 `390×844` 滑块是否被挤压失效。
- **必采 F12**：高速运转交互态 FPS/P95/P99、10 秒 JS Heap 增长；注意识别 `EffectComposer` 导致的 `calls=1, tris=1`。

### 3. `V03` Minecraft 定格短片（13 项：`V03-H00` ~ `V03-H12`）
- **全部人工项**：`H00` 交互走查 · `H01` 整体观感 · `H02` 材质光照 · `H03` 命名视角构图 · `H04` 静音可读懂故事 · `H05` 三幕完整（零起蒙太奇→村庄保卫战含劫掠兽与卫道士→英雄交易） · `H06` 体素语法统一 · `H07` 光照服务剧情 · `H08` 构图纵深克制 · `H09` 接触与穿插（无穿模无悬浮） · `H10` 预备→动作→反应与停顿 · `H11` 声音设计 · `H12` 结尾首尾呼应。
- **双轨必做实操**：
  - **有 mp4（33 runs）**：`review.mp4` 1fps 全抽 6–8 张九宫格全看 + 原声试听 + `ebur128` + 浏览器实操控件（`H00`）+ `__bench.setView` 5 视角核验（`H03`）；
  - **无 mp4（2 runs）**：在浏览器中完整实播 `0..64s` 分段截全套帧逐张审看 + `__bench.setView` 5 视角 + 核查程序化 WebAudio 节点是否真实动态发声无报错。

### 4. `V04` Aether-9 3D 产品官网（11 项：`V04-H00` ~ `V04-H10`）
- **全部人工项**：`H00` 交互走查 · `H01` 整体观感 · `H02` 材质光照 · `H03` 命名视角构图 · `H04` 3D 真实感 · `H05` 118m×9m 比例/级间段/栅格舵/21 发动机 · `H06` 5+ 部件飞出说明与复位 · `H07` 尾焰与发射演示 · `H08` 桌面首屏与滚动排版 · `H09` 手机端体验 · `H10` 自选新颖交互。
- **必做实操与看图**：全页滚动；点击 ≥ 5 个部件看飞出与文案（**顺查文案与技术事实错误，如错写成“三级火箭”**）；跑完发射/回收全演示（查尾焰、分离、着陆点）；拉近看底部发动机喷口；**`390×844` 手机端测触控、HUD 重叠、是否触发误选文字**。
- **必采 F12**：滚动 + 爆炸视图 + 发射特效三阶段 FPS/P95/Long Tasks/Draw Calls；`390×844` `overflowX` 与报错流。

### 5. `V05` 方块世界宏大建筑（12 项：`V05-H00` ~ `V05-H11`）
- **全部人工项**：`H00` 交互走查 · `H01` 整体观感 · `H02` 材质光照 · `H03` 命名视角构图 · `H04` 宏大感与尺度层次 · `H05` 建筑设计统一与立面节奏 · `H06` 近看细节 · `H07` 真有可走入的内部空间 · `H08` 像素贴图与磨损 · `H09` 昼夜/火把月光氛围 · `H10` 地形水植被融合 · `H11` 镜头操作手感与辅助控件。
- **必做实操与看图**：遍历全部视角/昼夜/步行/导览控件；实拍远景、近景、鸟瞰、昼夜对比，**必须亲身进入建筑内部大厅/房间实拍**；校验 `__bench.setView` 5 视角；测试低仰角拖拽是否穿入水底/地下；测 `390×844` HUD 是否重叠。
- **必采 F12**：Draw Calls 与 Triangles（直击体素合批/面剔除水平）、室内外漫游与昼夜切换动态 FPS/P95/Heap。

### 6. `V06` 逼真建筑（11 项：`V06-H00` ~ `V06-H10`）
- **全部人工项**：`H00` 交互走查 · `H01` 整体观感 · `H02` 材质光照 · `H03` 命名视角构图 · `H04` 第一眼像照片 · `H05` 材质质感与使用痕迹 · `H06` 光照反射折射与黄昏色温 · `H07` 摄影感 · `H08` 建筑细部节点 · `H09` 街道环境融合 · `H10` 重渲染下镜头操控手感与预设控件。
- **必做实操与看图**：遍历视角预设/黄昏滑块/沉浸模式及 `1–5`/`H` 快捷键；360° 环绕查背面墙、悬空街具、屋顶摩尔纹与穿模角；拉近特写玻璃透射/反射与混凝土接缝；测地面防穿夹紧与 `390×844` 手机端；核验 `__bench.setView` 5 视角。
- **必采 F12**：重后处理与黄昏下拖拽交互态 FPS/P95/Long Tasks/INP、Draw Calls（标注 `EffectComposer` 覆盖）、`textures`/`geometries` 与报错流。

#### `V05` / `V06` 双轨打分口径（消除 `H00` 与 `H11`/`H10` 双重扣分）

`V05`/`V06` 契约层未强制要求 DOM 按钮，且“是否提供快捷视角、昼夜/黄昏切换、漫游辅助按钮”已在 `V05-H11` / `V06-H10` 明确计分。为防止无按钮作品被双重扣分、同时奖励把复杂 HUD 与移动端都做干净的工程实现，执行以下统一标尺：

| 作品交互形态（真机端测实见） | `H00`（工程稳健走查） | `V05-H11` / `V06-H10`（操控手感与辅助控件） |
|---|---|---|
| **0 个 UI 按钮**，仅 OrbitControls，且防穿地完好、0 报错、`390×844` 正常 | **`6–7/10`**（无故障不冤罚，因交互面有限封顶 `7`） | **`5–6/10`**（顺手但缺少视角预设与光照入口） |
| **0 个 UI 按钮**，且存在真缺陷（右键穿地下 / 提示快捷键无效 / 报错） | **`4–5/10`** | **`3–5/10`**（视穿地与卡顿程度扣分） |
| **有完整 HUD（5+ 控件）**，功能有效但有窄屏重叠 / 穿地 / 拖拽选字等工程瑕疵 | **`7–8/10`** | **`7–9/10`**（按视角预设、昼夜切换、步行手感拉开） |
| **有完整 HUD** + 桌面与 `390×844` 均零重叠零报错 + 严谨防穿地/碰撞边界 | **`9–10/10`** | **`9–10/10`**（辅以极重场景丝滑帧率可给 `10`） |

### 7. `V07A` / `V07C` Tempo 动效短片（6 项：`V07-H01` ~ `V07-H06`）
- **全部人工项**：`H01` 缓动质量与运动性格 · `H02` 编排层次与视线引导 · `H03` 构图排版安全边距 · `H04` 创意与记忆点 · `H05` 音画配合踩点 · `H06` 工艺（无闪烁/跳帧/穿帮/文字清晰）。
- **必做实操与看图**：1fps 全抽 **2 张九宫格（15 帧）** 全看 + 原声试听 + `waveform.png`/`ebur128.txt`；`blackdetect` 命中秒数必须做 `8 fps` 局部复核。

### 8. `V08` Aether-9 发布宣传片（5 项：`V08-H01` ~ `V08-H05`）
- **全部人工项**：`H01` 叙事与吸引力 · `H02` 转场与动效服务叙事 · `H03` 烧录字幕可读性与防遮挡 · `H04` 旁白同步与混音听感（BGM Ducking） · `H05` 视觉语言自洽与记忆点。
- **必做实操与看图**：`final.mp4` 1fps 全抽 **3–5 张九宫格**全看（重点逐帧查字幕压字/穿主体、字体一致）+ 原声试听（查专有名词读音与混音）+ `ebur128` 响度/True Peak/波形对照。

---

## 五、0–10 逐档定分、证据备注规范与写入协议

### 5.1 0–10 档定分原则
- 必须读取 [human-levels.json](../skills/bench-grader/config/human-levels.json) 对应 `item_id` 的 11 条描述（下标 `0..10`）：
  - `0` 分为**真实失效/缺失零分档**；
  - `1–10` 分严格结合该题 **Anchor Calibration 标杆档案** 与逐档描述落档。

### 5.2 结构化 `note` 规范（每项必填，拒绝空洞评语）
```text
[端测评审] 画面/交互实见：<精确到截图名/时间码/视角/控件点击现象与缺陷或亮点>；F12/检片数据：<交互态FPS/P95/DrawCalls/内存变化/移动端overflow/LUFS等实测值>；定档依据（<X>/10）：<对应 human-levels.json 第X档关键判据>
```

### 5.3 写入协议（支持原生 `wb score` CLI 与 Batch HTTP API）

#### 方式 1：原生 CLI 单项写入（推荐用于单项核改与少量写入）
```powershell
.\wb.cmd score <run_id> <item_id> <0-10整数> --by human --scale human-10 --note "[端测评审] ..." --json
# 清空单项：
.\wb.cmd score <run_id> <item_id> clear --by human --scale human-10 --json
```

#### 方式 2：`POST /api/runs/:id/manual` 整 run 批量提交（推荐用于按 run 一次性入库）
- **接口**：`POST http://127.0.0.1:41873/api/runs/<run_id>/manual`
- **认证头**：必须带 `x-wb-token`（从 `workbench/.runtime/runtime.json` 读取 `token`）。
- **超时建议**：服务端对 `items` 逐项调用 `wbbridge.py set-manual`（每项 ~1–1.5s），单 run 批量请求建议设 **`timeout >= 180` 秒**。
- **服务端强校验**：`by == "human"`、`scale == "human-10"`、`score` 为 `0..10` 整数。

```python
import json, pathlib, sys, urllib.request

run_id, payload_file = sys.argv[1], sys.argv[2]  # {"by": "human", "items": [{"item": ..., "score": 8, "scale": "human-10", "note": "..."}]}
rt = json.loads(pathlib.Path("workbench/.runtime/runtime.json").read_text(encoding="utf-8"))
req = urllib.request.Request(
    f"{rt.get('url', 'http://127.0.0.1:41873').rstrip('/')}/api/runs/{run_id}/manual",
    data=pathlib.Path(payload_file).read_bytes(),
    headers={"Content-Type": "application/json", "x-wb-token": rt["token"]},
    method="POST",
)
with urllib.request.urlopen(req, timeout=180) as resp:
    res = json.loads(resp.read().decode("utf-8"))
    assert res.get("ok"), res
    print("COMMITTED:", run_id, "total:", res.get("score", {}).get("total"), "pending:", len(res.get("score", {}).get("pending", [])))
```

### 5.4 收口与回滚规范
1. **写分期间严禁并发 `wb sync`**；所有互斥分片写完后，由总控执行**一次**最终同步与验收：
   ```powershell
   .\wb.cmd sync --json
   .\wb.cmd pending --method human --json
   ```
2. **回滚须知**：`wb score-restore` 仅还原 `score.json`，**不还原 `manual_scores.json`**；如需整批撤回，必须依赖开跑前做的 `manual_scores.json` 冷备份恢复后再重算。

---

## 六、全量耗时预算与人类最终抽检协议

### 6.1 v2.0 唯一全量预算（287 runs / 2,768 项）

| 波次 / 题型 | 唯一规模 | 单 run 看图与实测 | 单 run 实测耗时 | 推荐并发耗时 |
|---|---|---|---:|---:|
| **Wave 1 纯视频** (`V07A` / `V07C` / `V08`) | 77 runs (429 项) | 1fps 拼 **2–5 张九宫格** + 原声 + `ebur128` | 1.5–2.5 分钟 | **1–1.5 小时**（3–4 路） |
| **Wave 2 3D 建筑** (`V05` / `V06`) | 67 runs (770 项) | 真机交互 + 内部/黄昏 + `__bench.setView` + F12 | 5–8 分钟 | **3–4.5 小时**（2 路） |
| **Wave 3 强交互 3D & 定格** (`V01`/`V02`/`V03`/`V04`) | 143 runs (1,569 项) | 全控件/动画/手机端/九宫格 + F12 | 5–8 分钟 | **6–9.5 小时**（2 路） |
| **v2.0 全库合计** | **287 runs (2,768 项)** | 视觉模型亲看 **~3,500 张实拍/九宫格** | 平均 ~5 分钟 | **约 10–15.5 小时** |

### 6.2 人类最终抽检协议（15–25 分钟放行榜单）
1. **每题 Top-5 头部复核**：复核 `V01–V08` 各题前 5 名实拍图与九宫格，防止隐藏穿模或头部分差过窄；
2. **音频踩点与混音复核**：抽听 `V07-H05`、`V03-H11`、`V08-H04` 高低分边界样本；
3. **极端分与异常 F12 复核**：核查所有 `0` 分、`10` 分与 `capped`/`tier0_fail` 边缘样本的截图与 `note` 证据。

---

## 七、可直接派发的端测人工评审 Agent 主提示词模板

将下方占位符替换后，即可直接派发给任意新会话或互斥分片 Worker 执行（单份提示词已自包含全部红线与实盘防坑要点）：

```markdown
你是 Coding Bench v2.0 的「端测人工评审员（Human-Grade E2E Evaluator）」，请严格遵守 `docs/agent-human-grading-sop.md` 执行本批次人工评分。

本次任务范围：
- 负责题号：{{TASK}}（仅限 V01–V08，严禁改动 T01–T08 冻结运行）
- 互斥分片 run_id 列表：{{RUN_IDS}}（已按 ws_ref 去重）
- 运行模式：{{MODE}}（DRY_RUN = 仅输出完整评审报告与 JSON 草案，绝不写盘；COMMIT = 完整审验后入库）
- 同题标杆锚点摘要：{{ANCHORS_SUMMARY}}（若为空，先抽 3–4 个跨档位样本完成端测并建立本题 2/5/8/10 视觉标杆后再推进其余样本）

### 一、不可逾越的红线（违者整批作废）
1. **严禁使用任何脚本替代观看或交互**：禁止读取 `_grading/capture/`、`_grading/screens/`、`rig_audit.json`、`voxel_audit.json` 或自动探针分推算人工分；禁止写 Playwright 批量点按钮/勾清单/像素比对脚本；禁止读被测源码猜视觉、控件数或性能。
2. **视频必须 1 fps 从头全抽帧并全看**：用 `ffmpeg` 从 `t=0` 按 `1 fps` 全片抽帧加秒数水印拼 `3×3` 九宫格（输出到会话临时目录，严禁写入作品 `output/`），**逐张调用 `read_file` 亲眼看完** + 亲听 `audio.mp3` + 核查 `ebur128.txt` / `waveform.png`；若 `blackdetect` / `freezedetect` 告警或目视疑似闪烁/穿帮，必须对该秒区间抽 `8 fps` 局部九宫格亲眼复核，严禁误杀正常淡入淡出。
3. **网页与 3D 必须三段式真人直连端测**：
   - **段 1（交互端测）**：绕开 Workbench `#/stage`，用 `("127.0.0.1", 0)` 随机空闲端口（显式绑定 `.js/.mjs` MIME）托管 `output/<子目录>`；由内置 `browser` 子智能体真人逐个点遍所有控件、测快捷键、左键 360° 环绕、滚轮特写、进入建筑内部/触发特效、测试低仰角防穿地、切 `390×844` 手机端（切视口后等 ≥2 秒 / 2 帧 `rAF` 稳定再截图）并还原 `1440×900`，实拍 12–24 张截图。单机并发重 3D 浏览器 ≤ 2 路。
   - **段 2（视觉亲看 + 契约视角）**：主评审模型逐张 `read_file` 亲眼看完全部实拍图；对无视角按钮的页面（常见于 `V03`/`V05`/`V06`），必须调用 `window.__bench.setView(id)` 截出全部契约视角并逐张 `read_file` 核验 `H03`。
   - **段 3（GPU 空档只读 F12 采样）**：在无并发浏览器争抢显卡时，独立跑本机硬件 GPU 只读 F12 采样（复用 `goto_with_cdn_retry`），抄录交互态 FPS / P50 / P95 / P99 / Long Tasks / INP / Draw Calls / Triangles / geometries & textures 增减 / JS Heap / `390px` overflowX / 全程控制台报错。若遇 `calls=1, triangles<=2`，须识别为 `EffectComposer` 末通道覆盖，不误判为神优化。
4. **`V05`/`V06` 双轨口径防双重扣分**：`H00` 考工程稳健（0 按钮但 OrbitControls 零报错防穿地窄屏正常给 `6–7/10` 封顶 7，有穿地/假快捷键/报错给 `4–5/10`；有完整 HUD 但有窄屏重叠/穿地/选字给 `7–8/10`；完整 HUD 全端零瑕给 `9–10/10`）；视角预设/昼夜/漫游控件加分统一归口 `V05-H11` / `V06-H10`。
5. **严禁在批量写分期间执行 `wb sync`**；严禁改动 `method="agent"` 分数或 `T01–T08` 历史运行。

### 二、定档与写入协议
1. 逐项读取 `skills/bench-grader/config/human-levels.json` 对应 `item_id` 的 11 级（`0..10`）定义，结合同题标杆锚点确定 `0..10` 整数分。
2. 每项 `note` 统一格式：
   `[端测评审] 画面/交互实见：<截图名/时间码/实见现象>；F12/检片数据：<实测指标>；定档依据（<X>/10）：<对应 human-levels.json 第X档判据>`
3. 若 `{{MODE}} == DRY_RUN`：只输出实拍清单、F12/检片表、逐项得分与 JSON Payload 预览，绝不写盘。
4. 若 `{{MODE}} == COMMIT`：
   - 整 run 批量提交至 `POST http://127.0.0.1:41873/api/runs/<run_id>/manual`（读取 `workbench/.runtime/runtime.json` 带 `x-wb-token`，`timeout >= 180s`，Payload 严格满足 `{"by": "human", "items": [{"item": "...", "score": 0..10整数, "scale": "human-10", "note": "..."}]}`），或单项使用 `.\wb.cmd score <run_id> <item_id> <0-10> --by human --scale human-10 --note "..." --json`；
   - 确认返回 `ok: true` 后记录新总分与剩余待评数，**不要自行执行 `wb sync`**（交由总控在所有分片结束后单次执行 `.\wb.cmd sync --json` 并验收 `.\wb.cmd pending --method human --json`）。
```
