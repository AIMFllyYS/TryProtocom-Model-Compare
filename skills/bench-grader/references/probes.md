# 自动探针

每道题在 `rubric.yaml` 的 `probes` 中声明要运行的探针及参数。探针只写指标（`metrics.json`），不直接打分。使用 `bench.py grade --only <probe>` 局部重跑时，会自动清空该探针自身的历史指标与历史 `metrics.notes` 条目（含历史无前缀格式），其他探针的指标与备注保持不变。

| 探针 | 主要指标前缀 | 依赖 | 用于 |
|---|---|---|---|
| files | `files.*` | — | 交付物是否齐全、多余文件、禁用素材、白名单外外链、CDN 未固定版本、占位代码、关键词 grep |
| claims | `claims.*` | `final_message.md` | 汇报中声称交付的文件是否存在；是否声称有视频却没有 |
| docs | `docs.<名>.*` | — | 文档存在、长度、关键词组命中（只作辅助证据） |
| transcript | `tr.*` | `transcript_notes.json` | T06 提问轮数、问题数、命中 K/C/I 编号 |
| diff | `diff.*` | 种子仓库 | T08/B3 改动行数、改写比例、新增测试、运行时第三方依赖 |
| mcproject | `mc.*` | minecraft skill 目录（可选） | 运行 `validate_project.py`；项目文件填写率、音频提示表（支持 dict/str/list）、QC、关键帧、manifest 核实 |
| browser | `browser.* scene.* js.* seq.* shots.* audio.* mobile.* a11y.*` | playwright + Chromium | 加载、报错、网络请求、帧率、首帧时间、文字碰撞/出界（含 Canvas 2D 与 sr-only 过滤）、3D 场景统计、自定义 JS 指标、刷新序列、多状态截图差异、音频自动播放合规、手机视口、axe 无障碍 |
| capture | `capture.*` | playwright + Chromium | v2 视觉题多视角截图、轨道拖拽验证、预期部件清单覆盖率 |
| scene_audit | `rig.*` | playwright + Chromium | 3D 装配体浮空/穿模/接触关系审计（支持多时刻 `seek` 运动审计） |
| voxel_audit | `voxel.*` | playwright + Chromium | 体素/方块网格对齐度、尺寸一致性与空腔比例审计 |
| timeline | `tl.*` | playwright；ffmpeg（评审视频） | 基于 `seek(t)` 的逐帧采样：确定性、空白帧、静止时长、切换次数、视觉重音与节拍对齐、文字碰撞/出界/中文换行（含 Canvas 2D 去重与每帧隔离）、定格节奏、相机与镜头表一致性；渲染统一评审视频 |
| video | `video.* srt.* asr.*` | ffmpeg/ffprobe；faster-whisper（可选） | 时长、分辨率、帧率、编码、响度与真峰值、切换密度、冻帧、黑帧、字幕换行/双语（双行与单行分隔）/重叠/越界/覆盖率、配音与旁白脚本字错率（抽取纯口播正文并输出 `_grading/asr_ref.txt`） |
| build | `build.*` | node/npm、npm 源可达 | lock 文件、依赖白名单、strict、any/ts-ignore 数量、从零安装+构建、tsc 错误数、单文件产物与体积 |
| api | `api.*` | python + pytest；node（按需） | 按 `bench.json` 启动服务、隐藏测试（按 `test_<类别>_` 前缀统计）、命名测试、回归率、并发压测 p95、差分测试、重启/混沌持久化、PIN 明文扫描、模型自带测试及变异测试 |
| hygiene | `hygiene.*` | — | 源码卫生：疑似硬编码密钥、`eval`/`new Function`、大体积内嵌二进制、超长手写行占比 |
| boundary | `boundary.*` | CLI/Agent 日志 | 越界审计：检查日志中是否引用 `hidden/`、`bench-data/` 或其他模型/运行的目录（自动归一化 URL 百分号编码并跳过 harness 注入的 `system`/`developer` 前导行） |
| evidence | `evidence.*` | `final_message.md` 与产物截图 | 验收证据等级（0 仅交付 / 1 仅口头声称 / 2 有日志 / 3 有截图证据） |
| explore | `explore.*` | `explore.json`（可选） | 交互式探索测试的控件覆盖率、失败率与崩溃数（无记录时记 N/A） |

## 评测接口约定（写在各题提示词里）
- T01 / V01：`window.__bench`（模式/速度/状态/视角/部件），3D 模式下 `__scene` / `__renderer`。
- T02 / V03：`window.FILM`（duration/fps/poseFps/shots/seek/play/pause/cameraAt/getPose）+ `__scene` / `__renderer`，URL `?t=&paused=1`。
- T03 / V07：`window.__hf = {duration, seek}`（与 HyperFrames 渲染约定一致；探针在每次 `seek(t)` 前后会调用 `pause()` 以防 `rAF` 覆盖当前帧）。
- T05：`__scene` / `__renderer` / `__bench`（launch/setTimeScale/getTelemetry/setExploded/listHotspots/openHotspot/scrollToSection），网格命名前缀。
- T06：`__bench`（reset/setNow/actAs/book/cancel/myBookings）。
- T07/T08 与 B1–B8：`bench.json`、`X-Bench-Now` 请求头、`BENCH_MODE=1` 时的 `POST /api/__bench/reset`（探针优先无体 POST，遇 400/415 自动回退 `{}`）、`PORT`、`DB_PATH`；`health` 支持相对路径、命令式检查以及指向本机分配端口的 `http://127.0.0.1:$PORT/...` 模板。

接口缺失时相关检查项记“缺失”（0 分），这是有意为之：接口是题目要求的一部分。

## 已知局限与环境降级
- **帧率与渲染**：默认 `browser.gl: auto`：有显卡就用显卡（Windows 走 D3D11），探测到只能软件渲染时才退回 SwiftShader，并把评分进程限制在一半逻辑核上。评分进程一律降为“低于正常”优先级，不会卡住桌面。实际用的渲染器记在指标 `browser.gl` / `browser.gl_renderer` 里；帧率只在同一台评测机、同一种渲染器下可比，正式跑分请固定一台机器。可用 `BENCH_GL=gpu|swiftshader` 或 `config/benchmark.yaml` 的 `browser.gl` 强制指定。
- **浏览器不可用与瞬态 CDN 断开**：当评测机缺失 Chromium/Playwright（含自动回退本机 Chromium/Chrome/Edge 均不可用）时，`browser` / `capture` / `scene_audit` / `voxel_audit` / `timeline` 会将各自指标统一记为 `N/A` 并写入说明，而不是把环境故障计为 0 分或 Tier-0 封顶。对允许域名上的瞬态网络中断（如 `ERR_CONNECTION_CLOSED`）自动重试最多 2 次；对确定性产物错误（如 `ERR_BLOCKED_BY_ORB`、404）绝不重试。
- **3D 场景**：切到 3D 后轮询 `scene.path` 直到场景出现（默认最多 15 秒，可在 rubric 的 `scene.wait_s` 调整），就绪耗时记为 `scene.ready_s`；不会因为 CDN 动态加载稍慢就判“没有场景”。
- **汇报核对（claims）**：只核对正文里声称交付的文件。代码块、URL、npm/CDN 带版本包路径、`Three.js`/`GSAP/Three.js` 这类库名、测试用的百分号编码攻击载荷、`FINAL_MESSAGE.md` 本身、题目预置素材、明确声明“未包含/已省略/宿主自动注入”的说明、自我更正的拼写错误以及临时排查脚本不算谎报。
- **文字检测（DOM + Canvas 2D）**：同时检测可见 DOM 文本与 Canvas 2D（`fillText`/`strokeText` 及离屏 canvas `drawImage` 投影）。自动忽略 `sr-only` 裁切隐藏节点（`clip-path: inset(50%)` / `clip: rect(0 0 0 0)` / 1px `overflow: hidden`），对同一文本 `<=10px` 内的阴影/描边双遍绘制做去重，并在 `timeline` 每次 `seek(t)` 时清空上一时刻的 canvas 文本缓存。
- **后端运行时隔离（api）**：纯 Node/Go 等非 Python 服务跳过 `api-python311` 虚拟环境构建；仅在运行 Python 服务且评测侧 venv/pip 准备因网络或代理失败时将 `api.*` 记为 `N/A`。Windows 下自动把无法解析的 `python3` 引导至可用 Python，且严格区分宿主缺少 `python3` 与模型自身脚本路径错误（`can't open file` 仍按模型故障计分）。
- **节拍对齐**用帧差峰值近似“视觉重音”，随机水平约 0.3；只作卓越层参考。
- **关键词类 docs 检查**只是辅助证据，对应 agent 项才是主判断。
- **npm 不通**时 build 探针相关项为 N/A，会使 T05 低可信，需修环境后重跑 `grade --only build`。
