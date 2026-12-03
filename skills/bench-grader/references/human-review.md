# 人工评分与 Agent 审查

## 何时询问用户
在全部运行完成自动评分、agent 项也已填写之后，**一次性**向用户发出评分请求。内容包括：
1. `review/index.html`（盲评页面，可直接打分并导出 CSV）或 `review/human_sheet.csv`；
2. `review/usage_needed.csv`（如有缺失的用时/费用）；
3. 一句话说明：共多少个人工项、多少个运行、大概需要多少分钟（按每项 20–40 秒估算）。

人工项 ≤ 8 个且会话有选择题提问工具时，可以直接逐项提问：题干 = 检查项描述 + 运行别名 + 作品路径。工作台预览打的是 0–10（11 档，含真零分，旧 0–3 对应显示在 0、3、7、10）；没重评的旧 0–3 仍按除以 3 计入总分。Agent 审查和盲评里的两两比较仍是 0–3。

## 盲评规范
- 只显示别名（R001…），别名按哈希打乱，与模型名的对应关系保存在 `review/aliases.json`，不要在询问中透露。
- 同一检查项的所有运行并排比较，先整体浏览一遍再打分。
- 动画题优先看统一渲染的评审视频（`_grading/timeline/review.mp4`），不要看模型自己导出的视频。
- 严格对照锚点；介于两档之间取低档；备注写出扣分原因，便于复核。
- 建议两位评审各评一次，分差 ≥ 2 的项讨论后定分（可选）。

## Agent 审查（`method: agent`）
- 只评 `method: agent` 的项，不跨界改动 `method: human` 项。
- 每项必须在 `note` 写证据：文件路径 + 行号，或可复现的现象描述。
- 没有把握的项留空，交给用户。
- 不查看模型名；只按 `open` 列给出的路径阅读产出。
- 导入时加 `--by agent`；用户之后导入同一项会覆盖 agent 分数。

## v2.0 端测 Agent 代理人工评审（`method: human`，用户授权模式）
针对 v2.0（`V01–V08`）`method: human` 项，在用户明确授权启动“端测人工评审”任务时，可由多模态端测 Agent 按仓库 `docs/agent-human-grading-sop.md` 执行（v1.0 `T01–T08` 保持冻结不动）：
- **绝对红线**：严禁复用 `_grading/capture/`、`_grading/screens/`、`rig_audit`/`voxel_audit` 等自动探针产物推算人工分，严禁写 Playwright 批量点击/像素对比脚本或读源码猜视觉与流畅度。
- **视频类（`V07A`/`V07C`/`V08` 及带 mp4 的 `V03`）**：纯 `ffmpeg` 从 `t=0` 按 `1 fps` 全片抽帧拼 `3×3` 九宫格，视觉模型逐张亲眼看完；疑点暗场/冻帧加抽 `8 fps` 局部复核；亲听原声并核对 `ebur128` 响度与波形图。
- **网页/3D 类（`V01–V06` 与无 mp4 的 `V03`）**：绕开 Workbench `#/stage`，本地随机端口托管产物，用内置浏览器真人走查全部控件、拖拽环绕特写、进入内部、测低仰角防穿地与 `390×844` 手机端（切视口后等 2 帧 `rAF` 稳定再截图），逐张亲眼审看所有截图并核验 `__bench.setView` 契约视角；另在 GPU 空档独立补采只读 F12 性能指标（并发重 3D 浏览器 ≤ 2 路，识别 `EffectComposer` 引起的 `calls=1, triangles<=2` 覆盖）。
- **横评与尺规**：禁止单模型纵评；每题先抽 3–4 样本建立 `2 / 5 / 8 / 10` 视觉标杆后横向评完，统一以 `scale: "human-10"`（`0..10` 整数）对照 `config/human-levels.json` 定档，禁止与旧 `0–3` 混排；每条 `note` 均以 `[端测评审]` 开头记录画面/交互实见、F12/检片数据与定档依据。
- **冷备与写入**：批量清分或写入前先冷备份 `bench-data/runs/V*/{manual_scores.json,score.json}`；使用 `wb score <run_id> <item_id> <0-10> --by human --scale human-10 --note "..."` 或带 `x-wb-token` 的 `POST /api/runs/:id/manual`（`timeout >= 180s`），写盘期间禁止并发 `wb sync`，全部完成后执行一次 `wb sync --json`。

## 导入
```bash
python scripts/bench.py ingest-scores <csv> --by human|agent
```
CSV 至少包含 `item_id, alias, score`；score 为 0–3，可带小数；空值忽略。0–10 档（`human-10`）人工分请通过工作台预览页、`wb score ... --by human --scale human-10` 或 `POST /api/runs/:id/manual` 写入。
