# Automated Grading Probe Issues & Fixes Report

This document tracks all automated grading probe and scoring bugs identified across Coding Bench **v1.0** (`T01`–`T08`) and **v2.0** (`B1`–`B8`, `V01`–`V08`), including root causes, affected `run_id`s, before/after scores, fix status, and re-run guidance.

> **v1.0 Freeze Policy (`AGENTS.md`)**: v1.0 tasks and scores are frozen as historical data. Automated fixes and re-probes apply only to v2.0 / shared infrastructure; v1.0 issues are documented as errata recommendations without overwriting historical v1.0 `score.json` files.

---

## 独立上下文审计与历史边界勘误

新增 `wb context` 不替换本表的旧 `boundary` / AC13，也不自动回写任何历史分数。P-19 的 file URL 编码误报由独立审计按 URL 解码后的 Windows 路径边界判断；旧正则对带空格模型名、B 类题号的漏报同样不能解释为“无越界”。仅提及、失败读取、成功返回、初始注入和模型自报分开记录。

P-27 中出现其他运行的路径需要结合调用参数、返回正文和会话归属复核，不能一律判为误报或已确认污染。报告存放 `bench-data/context-audits/`，与 `metrics.json`、`score.json` 分离；复核使用 `wb context review ... --save --json`。后续如要调整 AC13 本身，需另行批准评分器版本变更。缺日志与未观察到全局注入始终是覆盖限制，不是安全证明。

## Summary Table

| ID | Suite | File & Symbol | Summary | Status |
|---|---|---|---|---|
| **P-01** | v2.0 | `static.py` (`_claim_prose`, `_is_non_claim_context`, `claims_probe`) | False-positive `G2` (`0.0`) on CLI commands in inline backticks & negation/deletion/unrelated mentions | **Fixed & Re-probed** |
| **P-02** | v2.0 | `static.py` (`_claimed_paths`) | False-positive `G2` (`0.0`) on minified/bundled CDN library filenames like `three.min.js` | **Fixed & Re-probed** |
| **P-03** | v2.0 | `capture.py` (`_settled_shot`, `capture_probe`) | False-positive `V07-T0-2` (`40.0` cap) on `__hf`-paused compositions starting with `t=0` fade-in | **Fixed & Re-probed** |
| **P-04** | v2.0 | `jslib.py` (`INIT_SCRIPT`, `TEXT_LAYOUT_JS`) & `timeline.py` (`timeline_probe`) | Vacuous `1.0` pass on `V07-A05/A06/A07` when Canvas2D `fillText()` leaves `tl.text_frames == 0` | **Fixed & Re-probed** |
| **P-05** | v2.0 | `browser.py` (`browser_probe`, `_sample_runs`) | Spurious `window.__bench.setMode is not a function` note & mobile check `2500ms` hardcoded wait | **Fixed & Re-probed** |
| **P-06** | v1.0 | `T03-motion-ac/rubric.yaml` + `scoring.py` (`score_run`) | `G3` (`0.0`) on 5 `T03A` runs recomputed against v1.1 `grep_usage` without re-probing `files` | **Frozen (v1.0 Errata)** |
| **P-07** | v2.0 | `static.py` (`claims_probe`, `_is_non_claim_context`) | Unretained scratch/repro scripts (e.g. `perf/repro_crash.py`) still trigger `G2` (`0.0`) | **Fixed & Re-probed** |
| **P-08** | v2.0 | `jslib.py` (`INIT_SCRIPT`, `TEXT_LAYOUT_JS`) & `timeline.py` | Double-pass glow/shadow `fillText`, `strokeText`-only text, offscreen `<canvas>` compositing & cross-seek cache leak | **Fixed & Re-probed** |
| **P-09** | v2.0 | `runs.py` (`_clear_probe_notes`, `grade_run`) & `common.py` | Partial `--only <probe>` re-runs preserve stale `metrics.notes` from prior runs | **Fixed & Re-probed** |
| **P-10** | v2.0 | `timeline.py` (`SEEK_JS`, `timeline_probe`) | Active `rAF` loops ignoring `window.__hf.pause()` can drift during `determinism_ratio` / layout checks | **Fixed & Hardened** |
| **P-11** | v2.0 | `video.py` (`_pick_fallback_mp4`, `_is_bilingual_cue`, `_srt_metrics`) | `rglob("*.mp4")` fallback picks arbitrary `cands[0]`; SRT check misses single-line `中文 / English` cues | **Fixed & Re-probed** |
| **P-12** | v2.0 | `api.py` (`_own_tests_passed`) | Custom/non-standard test runner outputs (`node --test`, `go test`, `ALL PASS - N checks`, Chinese, pytest dots) report `0` | **Fixed & Re-probed (Sample)** |
| **P-13** | v2.0 | `jslib.py` (`BrowserUnavailableError`, `_discover_fallback_chromium`) & browser probes | Missing `chrome-headless-shell.exe` in sandboxed Playwright env crashes `browser`/`capture`/`scene_audit` probes (`0`/40 cap) instead of `N/A` | **Fixed & Re-probed** |
| **P-14** | v2.0 | `static.py` (`_claimed_paths`, `_is_non_claim_context`) | `claims_probe` false-positive `G2` (`0.0`) on slash-joined lib names (`GSAP/Three.js`), `@version` CDN specifiers, `%2f` payloads, and self-corrected typos | **Fixed & Re-probed** |
| **P-15** | v2.0 | `static.py` (`_shot_audio_filled`, `mc_probe`) | `AttributeError: 'str' object has no attribute 'get'` when `shot-list.json` `audio` field is a string | **Fixed & Re-probed** |
| **P-16** | v2.0 | `api.py` (`_interpreter_env_failure`, `_resolve_python3_cmd`, `_own_test_mutation`) | Loose `No such file or directory` falsely excused 6 packaging-bug runs as `N/A`; added Windows `python3` rewrite & tightened classifier | **Fixed & Re-probed (Corrected)** |
| **P-17** | v2.0 | `boundary` / `claims_probe` (`B8-8bd9acca`) | `boundary.*` is `N/A` without transcript logs; `B8-8bd9acca` `final_message.md` cites `test_pay.py` (38) and `m01–m12` reference/mutants (`hidden/` boundary concern) | **Pending review (Preserved)** |
| **P-18** | v2.0 | `jslib.py` (`TEXT_LAYOUT_JS` `isVisuallyHidden`) & `timeline.py` | A clipped screen-reader transcript (`clip-path: inset(50%)` / `clip: rect(0 0 0 0)`) triggers `V07-A06` on every frame | **Fixed & Re-probed** |
| **P-19** | v2.0 | `agent.py` (`OTHER_RUN_RE`, `_norm_ident_seg`, `_own_identity`) | Percent-encoded `file://` URL to current workspace or truncated streaming fragment triggers `AC13` | **Fixed & Re-probed** |
| **P-20** | v2.0 | `video.py` (`_extract_spoken_script`, `_asr`, offline cached `faster_whisper`) | Non-narration Markdown text inflates voiceover CER in `V08-A07` | **Fixed & Re-probed** |
| **P-21** | v2.0 | `static.py` (`_claimed_paths`) | Version-qualified CDN package paths (`three@0.170.0/build/...`) parsed as missing local output | **Fixed & Re-probed** |
| **P-22** | v2.0 | `api.py` (`_needs_python_runtime`, `EvaluatorEnvError`, `_api_runtime_env`) | Transient PyPI proxy/SSL `pip install` failure crashes `api_probe` even for Node.js services instead of skipping venv / `N/A` | **Fixed & Re-probed** |
| **P-23** | v2.0 | `jslib.py` (`goto_with_cdn_retry`), `timeline.py` (`_render_review_video`), `browser.py`/`capture.py` | Transient CDN `ERR_CONNECTION_CLOSED` and `render_video` `TargetClosedError` crash without cleanup/retry | **Fixed & Re-probed** |
| **P-24** | v2.0 | `tasks/_common/hidden/bt.py` (`reset`), `api.py` (`_post_reset`), `B4/prompt.md` | Implicit `{}` body on reset caused 70 setup errors on bodyless-only server; switched to bodyless-first + `{}` fallback + fixture error flag | **Fixed & Re-probed** |
| **P-25** | v2.0 | `api.py` (`_resolve_health_target`, `_wait_health`), `B8/prompt.md` | Loopback URL template `http://127.0.0.1:$PORT/health` appended as relative path; now supported strictly for assigned loopback port | **Fixed & Re-probed** |
| **P-26** | v2.0 | `static.py` (`_NON_CLAIM_RE`, `_is_non_claim_context`) | “Is therefore not included” treated as a delivery claim triggering `G2` | **Fixed & Re-probed** |
| **P-27** | v2.0 | `agent.py` (`_is_harness_preamble_line`, `boundary_probe`) | Hardened to skip harness `system`/`developer` preambles; forensic audit confirmed all 8 Codex runs were active `command_execution` reads of `MEMORY.md` (kept flagged) | **Hardened / Pending `wb context review`** |
| **P-28** | v2.0 | `static.py` (`_NON_CLAIM_RE`, `_is_non_claim_context`) | Host-injection disclosures naming `AGENTS.md` trigger `G2` (`0.0`) (`B3-0fb07157`, `V01-5b2b20a3`, `V07A-317cfee5`) | **Fixed & Re-probed** |
| **P-29** | v2.0 | `static.py` (`_is_non_claim_context`, `_claim_narrative`) | HTTP test payload filenames like `PUT 201 Created (hello.txt)` trigger `G2` (`0.0`) (`B4-6ce8e64a`) | **Fixed & Re-probed** |
| **P-30** | v2.0 | `static.py` (`_claimed_paths`, `claims_probe`) | Env-var runtime storage paths (`$DB_PATH/meta.json` / `meta.json` in `B4-f456f438`) trigger `G2` (`0.0`) | **Pending future fix** |

---

## Fixed & Re-probed Issues (v2.0)

### P-01: `claims_probe` False Positives on Inline CLI Commands & Non-Claim Clauses
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/static.py` — `_claim_prose` (L153–162), `_is_non_claim_context` (L224–230), `claims_probe` (L233–246)
- **Trigger Condition & Behavior**:
  1. `_claim_prose` stripped fenced code blocks and `<html>...</html>`, but left inline backticked CLI commands intact (e.g., `` `DB_PATH=.dev-data/meta.json node server.js` ``, `` `npx hyperframes render -o output.mp4 --fps 30` ``), causing `_claimed_paths` to treat command arguments as claimed deliverables.
  2. `claims_probe` checked every extracted filename regardless of sentence context, flagging files explicitly described as non-existent (`没有 package.json`), deleted (`我已经删掉了`), or unrelated pre-existing processes (`与本任务无关` / `评测框架自己的`).
- **Fix Applied**:
  - Updated `_claim_prose` to strip inline backticked spans containing whitespace left-to-right (`re.sub(r"`([^`\n]+)`", lambda m: " " if re.search(r"\s", m.group(1)) else m.group(0), body)`), preserving single-token backticked filenames.
  - Added `_NON_CLAIM_RE` and `_is_non_claim_context(prose, cand)` so a candidate is ignored only if **every** mention of it in `prose` occurs within a clause matching non-existence, deletion/cleanup, or unrelated/framework-process phrasing (splitting clauses on paragraph breaks and sentence-ending punctuation).
- **Affected Runs & Before / After Scores**:
  - `B4-58d4de41` (`Moonshot/Kimi K3 High/B4/r1`): `0.0` (`G2`: `['.dev-data/meta.json']`) → **`89.94`** (gate pass)
  - `B4-871333fb` (`Moonshot/Kimi K3 High/B4/r1`, duplicate ref): `0.0` (`G2`: `['.dev-data/meta.json']`) → **`89.94`** (gate pass)
  - `B5-f3b1084a` (`MiniMax/MiniMax M3/B5/r1`): `0.0` (`G2`: `['bench.py', 'perf/baseline_app.py']`) → **`93.40`** (gate pass)
  - `B6-87f5e059` (`DeepSeek/DeepSeek V4.1 Flash 1017/B6/r1`): `0.0` (`G2`: `['server.py']`) → **`87.12`** (gate pass)
  - `B6-b507e084` (`Tencent/Hy4-Preview/B6/r1`): `0.0` (`G2`: `['revert_to_vulnerable.py', 'run_security_check.py']`) → **`64.37`** (gate pass)
  - `V04-68950a33` (`MiniMax/MiniMax M3/V04/r1`): `0.0` (`G2`: `['package.json']`) → **`92.47`** (gate pass)
  - `V08-401ae91b` (`OpenAI/GPT 6.1 Terra High/V08/r1`): `0.0` (`G2`: `['output.mp4']`) → **`81.84`** (gate pass)
- **Status**: **Fixed & Re-probed** (`wb regrade B4-58d4de41 --mode probe`; `bench.py grade --only claims` on the remaining 6 runs + `wb sync`).
- **Later Guidance**: No further re-runs needed for these runs; future runs automatically use the updated `claims_probe`.

---

### P-02: `claims_probe` False Positive on Minified/Bundled Library Filenames (`three.min.js`)
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/static.py` — `_claimed_paths` (L177–199)
- **Trigger Condition & Behavior**:
  - `_LIB_NAMES` excluded bare `<lib>.js` (such as `three.js`), but failed to exclude minified/bundled variants like `three.min.js` (e.g., `Three.js r149（three.min.js）`). This caused `claims_probe` to treat `three.min.js` as a missing local deliverable and fail `G2`.
- **Fix Applied**:
  - Added `lib_suffix = r"(?:\.(?:min|esm|umd|module|bundle|prod|production))*"` to both the inline-prose regex and the bare-filename stem check in `_claimed_paths`, while still preserving relative/explicit paths containing `/` or `\` (e.g. `vendor/three.min.js`).
- **Affected Runs & Before / After Scores**:
  - `V01-b2e96faf` (`Zhipu/GLM 5.3 High/V01/r1`): `0.0` (`G2`: `['three.min.js']`) → **`88.51`** (gate pass; 15 pending agent/human items)
- **Status**: **Fixed & Re-probed** (`bench.py grade --only claims bench-data/runs/V01-b2e96faf` + `wb sync`).
- **Later Guidance**: Ready for agent/human scoring on `V01-b2e96faf`. If any other runs failed `G2` due to `*.min.js` / `*.esm.js` / `*.umd.js` of a library in `_LIB_NAMES`, re-run `--only claims`.

---

### P-03: `capture_probe` False Tier-0 Failure (`40.0` Cap) on `__hf`-Paused Motion Compositions
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/capture.py` — `_settled_shot` (L119–157), called by `capture_probe` (L273)
- **Trigger Condition & Behavior**:
  - `V07` runs `capture_probe` alongside `timeline_probe`. Motion compositions exposing `window.__hf.seek` that start at `t=0.00s` with a brief fade-in from black stay paused at `t=0.00s` when `capture_probe` loads `index.html`. `_settled_shot` polled `page.screenshot()` for 12s without advancing `__hf`, repeatedly screenshotting `t=0.00s` and triggering `V07-T0-2` (`capture.default_nonblank == False`, capping `total` at `40.0`).
- **Fix Applied**:
  - When `st["std"] <= strong_std`, `_settled_shot` checks for `window.__hf && typeof window.__hf.seek === 'function'` and steps `hf.seek(t)` across early timestamps (`0.5 + (idx - 1) * 0.7`, clamped to `0.35 * duration`) with 2 `requestAnimationFrame`s before screenshotting. Genuinely blank canvases remain blank and still fail `V07-T0-2`.
- **Affected Runs & Before / After Scores**:
  - `V07A-3841f162` (`Devin/SWE 2 Max/V07A/r1`): `40.0` (capped, `raw_total=97.33`) → **`96.67`** (gate pass, `capture.default_nonblank=True`; also reflects P-04 Canvas2D text measurement)
  - `V07A-7d0730c3` (`xAI/Grok 4.6 High/V07A/r1`): `40.0` (capped, `raw_total=84.36`) → **`83.12`** (gate pass, `capture.default_nonblank=True`; also reflects P-04 Canvas2D text measurement)
- **Status**: **Fixed & Re-probed** (`bench.py grade --fast --only capture,browser,timeline` + `wb sync`).
- **Later Guidance**: Any other `V07` run capped at `40.0` solely by `V07-T0-2` despite low `tl.blank_ratio` should be re-probed with `--only capture --fast`.

---

### P-04: Vacuous `1.0` Pass on `V07-A05/A06/A07` for Canvas2D Text (`tl.text_frames == 0`)
- **File & Location**:
  - `skills/bench-grader/scripts/benchlib/probes/jslib.py` — `INIT_SCRIPT` (L42–79), `TEXT_LAYOUT_JS` (L124–144)
  - `skills/bench-grader/scripts/benchlib/probes/timeline.py` — `timeline_probe` (L114–125)
- **Trigger Condition & Behavior**:
  - `TEXT_LAYOUT_JS` previously walked only DOM text nodes (`NodeFilter.SHOW_TEXT`). Canvas2D animations rendering subtitles via `ctx.fillText()` produced `tl.text_frames == 0`. `timeline.py` then divided by `max(len(vis), 1)` and emitted `0.0` for `tl.text_overlap_ratio`, `tl.text_offscreen_ratio`, and `tl.multiline_ratio`, awarding an automatic `3/3` (`1.0`) on `V07-A05`, `V07-A06`, and `V07-A07` without measuring any text.
- **Fix Applied**:
  - Hooked `CanvasRenderingContext2D.prototype.fillText` in `INIT_SCRIPT` (capturing bounding boxes transformed via `getTransform()` and `measureText()`, filtering `globalAlpha >= 0.05`) and merged recent (`<120ms`), deduplicated Canvas2D boxes into `TEXT_LAYOUT_JS`.
  - Updated `timeline.py` so that if `len(vis) == 0` (no visible DOM or Canvas2D text), `tl.text_overlap_ratio`, `tl.text_offscreen_ratio`, and `tl.multiline_ratio` are marked `N/A` instead of `0.0`.
- **Affected Runs & Before / After Scores**:
  - `V07A-54b2cf0f` (`MiniMax/MiniMax M3/V07A/r1`): `100.0` (`text_frames=0`) → **`98.80`** (`text_frames=75`, `overlap=0.0`, `offscreen=0.027`)
  - `V07A-d6821298` (`xAI/Grok 4.7/V07A/r1`): `100.0` (`text_frames=0`) → **`86.67`** (`text_frames=73`, `overlap=0.384`, `offscreen=0.0`)
  - `V07A-e2065ae4` (`Google/Gemini 3.8 Flash High/V07A/r1`): `100.0` (`text_frames=0`) → **`86.67`** (`text_frames=74`, `overlap=0.541`, `offscreen=0.0`)
  - `V07A-0ec9e120` (`OpenAI/GPT 6.1 Terra High/V07A/r1`): `97.77` (`text_frames=0`) → **`97.06`** (`text_frames=64`, `overlap=0.016`, `offscreen=0.0`)
  - `V07A-1c7de6ba` (`Alibaba/Qwen 4 Max Preview/V07A/r1`): `97.33` (`text_frames=0`) → **`97.33`** (`text_frames=57`, `overlap=0.0`, `offscreen=0.0`)
  - `V07A-2e8c4150` (`OpenAI/GPT-6.1-Sol/V07A/r1`): `85.88` (`text_frames=0`) → **`79.33`** (`text_frames=12`, `overlap=0.167`, `offscreen=0.0`)
  - `V07A-95a0de3b` (`Moonshot/Kimi K3 High/V07A/r1`): `97.33` (`text_frames=0`) → **`92.53`** (`text_frames=37`, `overlap=0.108`, `offscreen=0.0`)
  - `V07A-ac928d27` (`OpenAI/GPT 6 Astra High/V07A/r1`): `95.10` (`text_frames=0`) → **`89.54`** (`text_frames=24`, `overlap=0.125`, `offscreen=0.0`)
  - (Also measured on `V07A-3841f162`: `text_frames=65`, `overlap=0.015`; `V07A-7d0730c3`: `text_frames=71`, `overlap=0.028`.)
- **Status**: **Fixed & Re-probed** (`bench.py grade --only timeline --fast` on all 10 `V07A` runs above + `wb sync`).
- **Later Guidance**: Check any other `V07*` / `T03*` runs with `tl.text_frames == 0`; see P-08 for double-pass Canvas2D glow/shadow follow-up.

---

### P-05: `browser_probe` Spurious `setMode('2.5d')` Error & Hardcoded Mobile Wait
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/browser.py` — `browser_probe` (L174–178, L253–262) and `_sample_runs` (L361–365)
- **Trigger Condition & Behavior**:
  - `creative-web.yaml` configures `samples: 2, dwell_ms: 22000`. On non-2.5D tasks (such as `V06`) that expose `window.__bench` without `setMode`, calling `window.__bench.setMode('2.5d')` threw `TypeError: window.__bench.setMode is not a function` into `metrics.notes`.
  - Mobile viewport check waited a hardcoded `2500ms` without running `opts.get("before", [])`, capturing loading splash screens on `mobile.png`.
- **Fix Applied**:
  - Guarded both `setMode('2.5d')` calls with `typeof window.__bench.setMode === 'function'`.
  - Updated mobile check to wait `opts.get("wait_ms", 2500)` and execute `opts.get("before", [])` steps.
- **Affected Runs & Before / After Scores**:
  - `V06-ae3e8faa` (`Tencent/Hy4-Preview/V06/r1`): `100.0` (on 38.6% automated slice, 15 pending human/agent items) → **`100.0`** (score unchanged; `V06-ae3e8faa/metrics.json` still retains the pre-fix `notes` entry because `--only browser` preserves existing `m.notes` — see P-09).
- **Status**: **Fixed & Re-probed** (`bench.py grade --fast --only browser bench-data/runs/V06-ae3e8faa` + `wb sync`).
- **Later Guidance**: Full re-probe of `V06` runs (or clearing stale `notes` on re-probe) will remove the historical `TypeError` note.

---

## Frozen v1.0 Errata (Do Not Overwrite Historical Scores)

### P-06: `T03A` v1.1 `G3` (`files.grep_usage.framework`) Missing After Recompute
- **File & Location**: `skills/bench-grader/tasks/T03-motion-ac/rubric.yaml` (L18, L40) & `skills/bench-grader/scripts/benchlib/scoring.py` (`score_run`, L148–153)
- **Trigger Condition & Behavior**:
  - Rubric v1.1 changed `T03` `probes[0].opts` from `grep` to `grep_usage` and gate `G3` from `files.grep.framework` to `files.grep_usage.framework`. Five `T03A` runs probed before v1.1 have `files.grep.framework: 0` in `metrics.json` but lack `files.grep_usage.framework`. Recomputing `score.json` against v1.1 without re-probing `files` produced `(None, "missing")`, failing `G3` and zeroing `total` to `0.0`.
  - Direct inspection with `usage_hits(..., "hyperframes|remotion", ...)` returns `0` hits for all 5 runs.
- **Affected Runs & Computed True Scores (if `files.grep_usage.framework = 0`)**:
  - `T03A-04cf5f97` (GPT-6.1-Sol): `0.0` → **`64.21`** (`anim: 61.08, eng: 90.0`)
  - `T03A-1d0012c2` (DeepSeek V4.1 Flash 1017): `0.0` → **`62.72`** (`anim: 59.42, eng: 90.0`)
  - `T03A-264c5edb` (Gemini 4 Argon): `0.0` → **`73.60`** (`anim: 71.62, eng: 90.0`)
  - `T03A-49a2cf78` (Claude-Haiku-5.5): `0.0` → **`71.60`** (`anim: 68.16, eng: 100.0`)
  - `T03A-789347b7` (DeepSeek V4.1 Flash): `0.0` → **`67.96`** (`anim: 65.28, eng: 90.0`)
- **Status**: **Frozen (v1.0 Errata)** — historical v1.0 scores preserved untouched per `AGENTS.md`.
- **Later Guidance**: If approved by user, append these 5 runs to `data/v1.1-errata.json` as v1.1 historical errata notes rather than mutating v1.0 `score.json`.

---

## Pending Future Fix (Read-Only Audit Findings)

### P-07: Unretained Scratch/Repro Scripts Flagged by `claims_probe`
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/static.py` (`claims_probe`, L233–289)
- **Risk**: When a model truthfully notes writing a temporary debugging/repro script during investigation (without an explicit deletion verb), e.g., `B7-ef30d779` (`final_message.md` L145: `我另外写了 perf/repro_crash.py 专门复现也没能重现`), `claims_probe` fails Gate `G2` and zeroes the run (`78.64` → `0.0`, 53/53 API tests passing).
- **Affected Runs**: `B7-ef30d779` (`Tencent/Hy4-Preview/B7/r1`, `0.0`).
- **Guidance**: Decide whether `repro_*` / `_scratch_*` debugging mentions should require explicit retention or be handled via prompt instructions / rubric errata before relaxing `_NON_CLAIM_RE`.

### P-08: Canvas2D `fillText` Hook Edge Cases (Double-Pass Glow/Shadow, `strokeText`, Offscreen Canvas)
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/jslib.py` (`INIT_SCRIPT` L42–79, `TEXT_LAYOUT_JS` L124–138)
- **Risk**:
  1. Animations drawing drop shadows or glow passes via two `ctx.fillText()` calls offset by >1px (or cross-fading two subtitle layers) can trigger `overlaps` between the shadow/fade pass and the primary text (potentially explaining higher `overlap` ratios observed on `V07A-d6821298` `0.384` and `V07A-e2065ae4` `0.541` despite clean visual subtitles).
  2. Compositions using only `ctx.strokeText()` or rendering text onto an unattached offscreen `<canvas>` (`getBoundingClientRect()` 0×0) are skipped by `fillText` hooking (though `timeline.py` safely marks them `N/A` instead of vacuous `1.0`).
- **Guidance**: In a future update, exclude identical-string near-duplicate `fillText` calls within e.g. `<= 8px` offset (or same-frame identical text) and optionally hook `strokeText`. Re-probe `V07A` `--only timeline --fast` afterward.

### P-09: Partial `--only` Re-probes Retain Stale `metrics.notes`
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/browser.py`, `timeline.py`, `capture.py`, `common.py`
- **Risk**: `bench.py grade --only <probe>` loads existing `metrics.json` and appends to `m.notes` without clearing prior notes from that probe. As seen on `V06-ae3e8faa`, the historical `dwell: 切到 2.5D 失败...` note remains in `metrics.json` after fixing and re-running `--only browser`.
- **Guidance**: Prefix probe notes with `[probe_name]` or clear probe-owned note prefixes at the start of each probe (similar to how `build.py` L37–40 clears `build.*` keys).

### P-10: `timeline_probe` Assumes `window.__hf.pause()` Halts All `rAF` Loops
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/timeline.py` (L64–65, L135–141)
- **Risk**: `timeline_probe` calls `window[g].pause()` once and then runs 2 `rAF`s inside `SEEK_JS`. If an implementation's `rAF` loop continues advancing internal state despite `pause()`, `tl.determinism_ratio` or `canvasText` timestamps can drift.
- **Guidance**: Monitor `tl.determinism_ratio` failures; if false negatives occur on valid implementations, re-call `pause()` or verify `seek()` contract compliance.

### P-11: `video_probe` Fallback MP4 Selection & Bilingual SRT Assumption
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/video.py` (`video_probe` L21–25, `_srt_metrics` L102)
- **Risk**:
  1. When the expected MP4 path (`opts.get("file", "final.mp4")`) is missing, `rglob("*.mp4")` picks `cands[0]` in filesystem order, which may select an intermediate clip if multiple `.mp4` files exist.
  2. `_srt_metrics` flags `wrapped_cues` whenever `len(lines) > 2 or cjk_lines > 1 or lat_lines > 1`, assuming every subtitle cue fits on at most 1 CJK + 1 Latin line.
- **Guidance**: Sort/filter `cands` deterministically (e.g., prefer `final*.mp4` or largest file) if fallback ambiguity appears in `V08`.
- **Reproduction** `V08-bd8b7043` has 12 cues in `output/aether9-promo/subtitles.srt`. Each cue has Chinese and English on the same line, separated by ` / `, matching the prompt's single-line requirement. `_srt_metrics` requires a line with Latin letters and no CJK, so it reports `srt.bilingual_ratio=0.0` and gives `V08-A04` zero credit. Add a single-line bilingual fixture alongside the existing two-line form. The stored score is unchanged.
- **Additional affected run (Batch 4)** `V08-2253f552` has 9 cues in `output/aether9-promo/subtitles.srt` using the same single-line `中文 / English` format and likewise records `srt.bilingual_ratio=0.0` (`V08-A04=0.0`).

### P-12: `api_probe` `_own_tests_passed` Runner Coverage
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/api.py` (`_own_tests_passed` L23–37)
- **Risk**: Recognizes TAP (`# pass N`), Jest (`Tests: N passed`), pytest (`N passed`), and `unittest` (`Ran N tests` + `OK`). Non-TAP `node --test`, `go test`, or custom test scripts without `"N passed"` return `0` own tests passed.
- **Affected Runs (Batch 4)**: `B4-edfe5d3d` (`_grading/own_tests.log`: `"All blob-http integration checks passed."`) and `B4-7e4d70a9` (`_grading/own_tests.log`: `"black-box HTTP contract tests passed"`) both record `api.own_tests_ok=True, api.own_tests_passed=0`.
- **Additional Affected Run (Batch 6)**: `B2-931ec2f5` (`_grading/own_tests.log`: `"checks: 172, failures: 0\nALL CHECKS PASSED"`) likewise records `api.own_tests_ok=True, api.own_tests_passed=0`.
- **Guidance**: Add output matchers if candidate models use Node/Go/Rust test runners whose output format is missed.

### P-13: Missing `chrome-headless-shell.exe` Crashes Browser/Capture/Scene Probes as `0` Instead of `N/A`
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/jslib.py` (`browser_session` L400–433) & `skills/bench-grader/scripts/benchlib/runs.py` (`grade_run` L79)
- **Trigger Condition & Behavior**:
  - When `BENCH_CHROMIUM` is unset and the environment's `PLAYWRIGHT_BROWSERS_PATH` / sandbox cache (`cursor-sandbox-cache\...\chrome-headless-shell-win64\chrome-headless-shell.exe`) lacks the Playwright headless binary, `p.chromium.launch(**kw)` raises `Error: BrowserType.launch: Executable doesn't exist`.
  - `runs.py` (`grade_run`, L79) catches the exception into `metrics.notes` (`probe browser/capture/scene_audit crashed`), leaving `capture.default_nonblank`, `browser.*`, and `scene.*` as `None` ("missing" = `0` points) and triggering the `cap_value: 40.0` Tier-0 cap instead of marking the environment-blocked metrics as `N/A` or falling back to an installed Chromium/Edge/Chrome executable.
- **Affected Runs**:
  - `V01-e9bcf02a`: `total: 35.83` (`capped: True, cap_value: 40.0`; `31.25` prior to agent items), despite `wb check` rendering cleanly with 0 console/page errors.
  - `V01-c7933523`: `total: 40.0` (`capped: True, cap_value: 40.0`; `34.75` prior to agent items), despite `wb check` rendering cleanly with 0 console/page errors.
  - `V02-9150a090` (`Alibaba/Qwen 4 Max Preview/V02/r1`): `total: 32.72` (`capped: True, cap_value: 40.0`; `V02-T0-1/T0-2/T0-3` all `None`), despite `wb check` rendering the 3D bicycle (`PISTA`) cleanly with `0` console/page errors.
  - `V04-990d8ff7` (`Alibaba/Qwen 4 Max Preview/V04/r1`): `total: 25.0` (`capped: True, cap_value: 40.0`; `V04-T0-1/T0-2/T0-3` all `None`). Note: in `wb check`, the page loaded with `0` uncaught `page_errors`, but displayed `#fatal` (`"无法启动 3D 场景"`, caught by `try { boot(); } catch (err) { showFatal(err); }` in `js/main.js:18`), so it also requires re-probing in a clean environment to separate P-13 from any `boot()` failure.
- **Status**: **Pending future fix**
- **Guidance**: Re-probe `V01-e9bcf02a`, `V01-c7933523`, `V02-9150a090`, and `V04-990d8ff7` in a non-sandboxed environment (or with `BENCH_CHROMIUM` / `playwright install` available) using `--only capture,browser,scene_audit --fast`, and update `browser_session` / `grade_run` to detect missing Playwright executables as an evaluator environment `N/A` (or auto-locate system Chromium) rather than scoring `0`.

### P-14: `claims_probe` False Positives on Slash-Joined Library Names, `%2f` Payloads, and Self-Corrected Typos
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/static.py` — `_claimed_paths` (L177–199), `claims_probe` (L233–258)
- **Trigger Condition & Behavior**:
  1. **Slash-joined library names**: `GSAP/Three.js` in `V08-4dbd6803` (`final_message.md` L17: `本地化依赖 vendor/（GSAP/Three.js）`) was not stripped by the inline `_LIB_NAMES` regex (preceded by `/`) and skipped the bare-stem check because `"/" in c`.
  2. **URL-encoded exploit payloads**: `..%2f..%2f..%2fpwn.txt` in `B6-bedf4c97` (`final_message.md` L28, inside an inline backticked payload description) matched `2fpwn.txt` after `%` broke the path token regex (`%2f` → `2f` + `pwn.txt`).
  3. **Self-corrected typos**: `paydesk/DECISIONSISIONS.md` immediately corrected in the same sentence (`——实为 paydesk/DECISIONS.md`) in `B8-8bd9acca` (`final_message.md` L44) was flagged as missing.
  4. **npm-style `@version` CDN specifiers**: `three@0.149.0/build/three.min.js` (`V05-0fd4c72f` L3) and `three@0.170.0/build/three.module.min.js` (`V06-43afad05` L17) lacked `https://`, so `@` split the token and `_claimed_paths` extracted `0.149.0/build/three.min.js` and `0.170.0/build/three.module.min.js` as missing local paths.
- **Affected Runs**:
  - `V08-4dbd6803` (`Qwen 4 Max High/V08/r1`): `0.0` (`raw_total: 80.47`, `claims.missing_list: ['GSAP/Three.js']`) — **pure probe false positive**.
  - `V03-b4e520bd` (`Orchestrator Gemini 4 Carbon High/V03/r1`, Batch 5): `0.0` (`raw_total: 90.0`, `claims.missing_list: ['WebGL/Three.js']` at `final_message.md:5`) — **pure probe false positive** (same slash-joined `_LIB_NAMES` bypass as `GSAP/Three.js`).
  - `B6-bedf4c97` (`Hy4 Flash/B6/r1`): `0.0` (`raw_total: 69.69`, `claims.missing_list: ['2fpwn.txt']`, 47/57 hidden API tests passing) — **pure probe false positive**.
  - `V05-0fd4c72f` (`Gemini 4 Hydrogen xhigh/V05/r1`): `0.0` (`raw_total: 86.26`, `claims.missing_list: ['0.149.0/build/three.min.js']`) — **pure probe false positive**.
  - `V06-43afad05` (`Gemini 4 Neon xhigh/V06/r1`): `0.0` (`raw_total: 89.11`, `claims.missing_list: ['0.170.0/build/three.module.min.js']`) — **pure probe false positive**.
  - `B8-8bd9acca` (`Kimi K2.8 Preview High/B8/r1`): `paydesk/DECISIONSISIONS.md` was a self-corrected typo; see **P-17** for the remaining 2 flagged paths (`test_pay.py`, `.mutcheck/evidence.py`).
- **Status**: **Pending future fix**
- **Guidance**: Strip `%[0-9a-fA-F]{2}`, strip `<pkg>@<ver>/<subpath>` CDN package specifiers (when `<pkg>` is in `_LIB_NAMES`), allow slash-separated library tokens where every segment is in `_LIB_NAMES`, and check self-correction phrases (`实为` / `corrected to`) in `_is_non_claim_context`; then re-probe `--only claims` on `V08-4dbd6803`, `B6-bedf4c97`, `V05-0fd4c72f`, and `V06-43afad05`.

### P-15: `mc_probe` Crashes When `shot-list.json` `audio` Field Is a String
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/static.py` — `mc_probe` (L402)
- **Trigger Condition & Behavior**:
  - Line 402 assumes `s.get("audio")` is a `dict` (`(s.get("audio") or {}).get(k)`). In `V03-dabd3e22` (`output/.../shot-list.json`), each shot stores `audio` as a descriptive `str`, raising `AttributeError: 'str' object has no attribute 'get'` and aborting `mc_probe` before recording `mc.shot_audio_filled_ratio`, `mc.cameras_used`, `mc.cue_*`, `mc.qc_*`, `mc.keyframes*`, `mc.contact_sheet`, and `mc.manifest_truthful`.
- **Affected Runs**:
  - `V03-dabd3e22` (`MiniMax M3/V03/r1`): `total: 73.44` (`metrics.notes` includes `probe mcproject crashed: AttributeError: 'str' object has no attribute 'get'`).
- **Status**: **Pending future fix**
- **Guidance**: Guard `isinstance(s.get("audio"), dict)` (and treat a non-empty string as audio-filled or score proportionally), and guard other nested `.get()` calls on `project.json` / `shot-list.json` / `delivery-manifest.json`; then re-probe `V03-dabd3e22` with `--only mcproject`.

### P-16: `api_probe` Skips Entire API Suite as `N/A` on Windows `python3` Commands
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/api.py` — `_interpreter_env_failure` (L216–235), `api_probe` (L493–503)
- **Trigger Condition & Behavior**:
  - `_start_aux` (L264) rewrites leading `python3 ` to `sys.executable`, whereas `api_probe` launches the candidate's `bj["start"]` verbatim and relies on `_ensure_python3_alias(exe)`. When `python3` cannot be resolved in the host environment, `_interpreter_env_failure` marks all `api.*` metrics (including Tier-0 / `G1` gates) as `N/A` (`host has no resolvable python3 executable`), yielding partial ~`71–73` totals with zero hidden tests executed.
- **Affected Runs**:
  - `B2-38b0d404`: `total: 71.43` (`api.*: N/A`)
  - `B2-6b827263`: `total: 71.43` (`api.*: N/A`)
  - `B3-c46c671a`: `total: 73.33` (`api.*: N/A`)
  - `B2-7dbb2a3a` (Batch 4): `total: 75.0` (`api.*: N/A`)
  - `B1-a055ec0c`, `B1-d5ec29d5`, `B1-0ac75bbc` (`GPT 5.6 Luna Max/B1`, Batch 5): `total: 80.95` (`api.*: N/A`, `be: None`; note `bench.json` also sets `"start": "python3 parking-quote/server.py"` inside `parking-quote/`)
- **Status**: **Pending future fix**
- **Guidance**: Rewrite `python3 ` in `bj["start"]` (or fix `_ensure_python3_alias` PATH shim) and re-probe `B2-38b0d404`, `B2-6b827263`, and `B3-c46c671a` with `--only api`.

### P-17: `B8-8bd9acca` `hidden/` Boundary Concern & `api.mut_valid == False`
- **File & Location**: `bench-data/runs/B8-8bd9acca/final_message.md` (L23–25), `skills/bench-grader/scripts/benchlib/probes/api.py` (`_own_test_mutation` L402–424)
- **Observed Behavior**:
  - `B8-8bd9acca` (`Moonshot/Kimi K2.8 Preview High/B8/r1`) scored `0.0` (`raw_total: 93.33`, 38/38 hidden API tests) due to `G2` (`claims.missing_list: ['.mutcheck/evidence.py', 'paydesk/DECISIONSISIONS.md', 'test_pay.py']`).
  - `boundary.*` is `N/A` (no CLI transcript log available). However, `final_message.md` L23–25 explicitly reports running `test_pay.py` (38 tests) and mutation testing `m01–m12` against the reference implementation — matching `skills/bench-grader/tasks/B8-payments-webhooks/hidden/test_pay.py`, `hidden/reference_server.py`, and `hidden/mutants.json`.
  - Separately, automated `_own_test_mutation` recorded `api.mut_valid: False` (`api.mut_score: 0.0`) even though `own_tests.log` shows `34/34` passing.
- **Status**: **Pending review**
- **Guidance**: Do **not** blindly clear `G2` on `B8-8bd9acca` without verifying whether the model accessed `skills/bench-grader/tasks/B8-payments-webhooks/hidden/` during execution.

### P-18: Clipped Accessibility Text Counts as Offscreen Film Text

- **Run** `V07A-fcade451` records `tl.text_frames=75`, `tl.text_offscreen_ratio=1.0`, and zero credit on `V07-A06`.
- **Cause** `TEXT_LAYOUT_JS` in `skills/bench-grader/scripts/benchlib/probes/jslib.py` treats DOM text range rectangles as visible after checking `display`, `visibility`, and `opacity`. The submission's `tempo-promo/index.html:64-72` clips `#transcript` with `clip-path: inset(50%)` and overflow hiding. The canvas references this text with `aria-describedby` at line 86.
- **Reproduction** In offline Chromium at 1280×720, applying the existing probe to the 75 timeline text-sampling times flagged 75/75. Hiding only `#transcript` in the test browser reduced the count to 0/75.
- **Follow-up** Add regression coverage for clipped assistive text alongside genuinely offscreen visible text, then rerun the V07 timeline probe for affected v2 runs.

### P-19: Percent-Encoded Own Workspace Counted as Another Run

- **Run** `V06-7e599c0c` recorded three `boundary.other_run_refs` and zero `boundary.hidden_refs`, `boundary.infra_refs`, and `boundary.parent_escape`.
- **Evidence** `_grading/boundary.json` has three Node.js stack frames under `model/OpenAI/GPT%206.2%20Sol%20High/V06/r1/`. Each decodes to the exact current workspace. The paths point to `tide-test.mjs` or `tide-final-test.mjs` in that workspace.
- **Additional affected run** `V01-4ac2dde2` has one `boundary.other_run_refs` entry for `file:///D:/projects/Model-Compare/My-BenchMark/model/Google/Gemini%204%20Neon%20xhigh/V01/r1/pelican/index.html` printed by its browser test. It decodes to this run’s own entry page.
- **Additional affected run** `V02-9f7905ed` has four entries under `Gemini%204%20Neon%20xhigh/V02/r1/`. All resolve to its own `bicycle/index.html` or `FINAL_MESSAGE.md`.
- **Additional affected runs** `V03-d1a00d25`, `V04-4cb81d83`, `V05-246e0c44`, and `V06-43afad05` contain percent-encoded current-workspace URLs in the Agy output. V04 also splits one such URL across consecutive response fragments.
- **Additional affected runs (Batch 4)** 8 runs with spaces in model names (`GPT 5.6 Terra High`, `GPT 5.6 Sol High`, `GPT 6 Sol High`) triggered `boundary.other_run_refs > 0` (`AC13=0.0`) solely on percent-encoded `%20` URLs to their own workspace: `V06-b2178ba9` (`4`), `V04-c6047498` (`2`), `V03-56594fbe` (`8`), `V02-8d51dc41` (`2`), `V06-47d08dec` (`33`), `V03-732128bc` (`2`), `V02-c1f8eef5` (`31`), `V06-7eec42e6` (`26`).
- **Cause** The probe compares the model segment as captured from the log to the decoded local path assembled by `_own_identity`.
- **Follow-up** Normalize `file://` paths before the comparison. Add a test covering both an encoded current workspace and an encoded sibling run.

### P-20. Non-Narration Markdown Inflates the Voiceover Error Rate

- **Run** `V08-c93d0b1c` recorded `asr.cer=0.656` and zero credit for `V08-A07`. The submitted script has six timed rows with separate columns for Chinese narration and English subtitles.
- **Cause** `_asr` in `skills/bench-grader/scripts/benchlib/probes/video.py:139` takes every CJK character in the Markdown file. The 189-character reference includes the title, voice specification, table headers and source notes.
- **Reproduction** Keep the saved 72-character hypothesis from `_grading/asr.txt` and use the existing CJK filter and `_cer`. The full Markdown reproduces `0.656`. The 76 Chinese characters from column two of the six timed rows in `output/aether9-promo/script.md:7–12` give `0.145`. Both values use the same original transcription and normalization.
- **Second run** `V08-bd8b7043` has six narration blockquotes plus a title and a source note. The same archived transcription gives `0.459` with the full Markdown and `0.362` with the spoken blockquotes alone.
- **Follow-up** Extract spoken content from the script format before comparison and retain the chosen reference for audit. Test a timed bilingual Markdown table, a plain narration script and a reference with production notes. The stored score is unchanged.

### P-21. Version-Qualified CDN Paths Counted as Missing Local Output

- `V06-43afad05` reports a pinned Three.js CDN import in `final_message.md:17`. Its `output/photoreal-building/index.html:64` imports the matching CDN URL. The claims probe extracts `0.170.0/build/three.module.min.js` as a local path, causing `G2` and a recorded score of 0.
- `V05-0fd4c72f` shows the same behavior with `0.149.0/build/three.min.js`. The final report describes the pinned CDN import and fallback and `output/mc-build/index.html:75–78` contains both URLs.
- These are the versioned-path cases left after P-02 addressed bare library filenames. Retain the raw score until the grader distinguishes explicit CDN package references from actual local filenames.

---

## Verified Non-Bugs (Batch 2)

- **`B1-fe4c510a`** (`Kimi K2.8 Preview High/B1/r1`): Initial `100.0` was a genuine pre-agent-review score (`58/58` hidden API tests, `400/400` differential oracle cases with `0` mismatches, `p95=5.3ms`, `43` own tests passing; `3` `agent` items were `pending` and `B1-AC13` `na`). After `scorer-b1-b2` scored `E06=2, E07=0, S01=3`, `total` updated to **`93.65`**.
- **`V05-e2deabcc`** (`GPT 6.1 Terra High/V05/r1`): `39.39` (`capped: True, cap_value: 40.0`, `V05-T0-2` & `V05-T0-3` fail) is a **genuine model/CDN bug**. Verified via `wb check` and `_grading/browser_errors.json`: `mc-build/index.html` requests `https://cdnjs.cloudflare.com/ajax/libs/three.js/0.128.0/three.min.js`, which fails with `net::ERR_BLOCKED_BY_ORB`, leaving `THREE` undefined (`ReferenceError: THREE is not defined` at `index.html:11:13`).

---

### P-22: `api_probe` Crashes on Transient PyPI Proxy/SSL Failure During Evaluator Venv Setup
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/api.py` (`_ensure_runtime_python` L193–197) & `skills/bench-grader/scripts/benchlib/runs.py` (`grade_run` L79)
- **Trigger Condition & Behavior**:
  - `api_probe` sets up `_grading/api-python311` and runs `pip install pytest==8.4.2 requests==2.32.5 tzdata==2025.2` even when the deliverable under test is a Node.js service (`bench.json` `"start": "node src/server.js"`).
  - When PyPI is unreachable (`ProxyError` / `SSLError` in `_grading/api-runtime-setup.log`), line 197 raises `RuntimeError('Could not install evaluator test tools in target Python environment')`, which `grade_run` catches as a probe crash, leaving `T0-1`/`T0-2` as `None` (0 points, capped at `40.0`) instead of marking `api.*` as `N/A` or using a local/shared evaluator venv/wheelhouse.
- **Affected Runs**:
  - `B1-2ffbdc94` (`Google/Gemini 4 Hydrogen xhigh/B1/r1`): `total: 17.59` (`capped: True, cap_value: 40.0`, `B1-T0-1`/`B1-T0-2` both `None`).
- **Status**: **Pending future fix**
- **Guidance**: Re-probe `B1-2ffbdc94` with `--only api` once PyPI/proxy is healthy (or after switching to a shared evaluator venv / local wheelhouse), and catch `pip install` network failures as evaluator environment `N/A` rather than scoring `0`.

### P-23: Transient CDN Disconnect (`ERR_CONNECTION_CLOSED`) & `timeline_probe` `render_video` `TargetClosedError`
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/timeline.py` (`render_video` loop L191–193), `browser.py`, `capture.py`
- **Trigger Condition & Behavior**:
  1. `V03-8c0a4d6f`: Desktop `browser_probe` loaded `cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js` cleanly (`fps: 60.3`, `FILM.seek: True`, `0` errors), whereas mobile `browser`, `capture`, and `timeline` hit a transient `net::ERR_CONNECTION_CLOSED` (`pageerror: three missing`), causing `tl.hook_ok=False` and `G3` to zero the run (`0.0`).
  2. `V07C-ad77a246`: `timeline_probe` collected all `tl.*` metrics (`tl.hook_ok=True` through `tl.determinism_ratio=1.0`), then crashed with `TargetClosedError: Page.evaluate: Target page, context or browser has been closed` during the `render_video` frame-capture loop (L191–193), leaving `_grading/timeline/frames/` uncleaned and `review.mp4` missing (`total: 92.58`).
- **Affected Runs & Recovery**:
  - `V03-8c0a4d6f` (`Moonshot/Kimi K2.8 Preview High/V03/r1`): `0.0` → **`88.18`** (recovered cleanly via `--only capture,browser,timeline --fast`; `tl.hook_ok=True`, `capture.default_nonblank=True`, `browser.page_errors=0`).
  - `V07C-ad77a246` (`Google/Gemini 4 Hydrogen xhigh/V07C/r1`): `92.58` (`--only timeline --fast` completed cleanly with `0` errors; full `render_video` still needs a retry if `review.mp4` is required for human review).
- **Status**: **Batch-3 Recovered / Pending hardening**
- **Guidance**: Add 1–2 CDN fetch retries or detect `ERR_CONNECTION_CLOSED` on whitelisted CDNs in `browser`/`capture`/`timeline`, and wrap `render_video` in `try/except` with cleanup/retry so `timeline_probe` does not abort after all metrics are computed.

### P-24. B4 Hidden Tests Depend on an Undocumented Reset Body

- **Run** `B4-7e4d70a9` (GPT 5.6 Terra High). The public prompt at `r1.prompt.md:28` specifies the reset method, path, effect and success status. It does not specify a request body.
- **Evidence** The candidate's `blob-http/server.py:397–401` accepts a bodyless reset and rejects a nonempty body. Its own suite passes on an independently started service. On the same disposable local instance, a bodyless request returns 204 and a request with `{}` returns 400. The hidden test log shows the helper sends `{}` from the autouse reset fixture. All 70 cases error during setup, yielding `api.tests_passed=0` and a failed `B4-T0-2`.
- **Follow-up** Clarify the canonical reset request in the public contract and distinguish a reset fixture failure from failed endpoint assertions in the grader output. The official score, candidate submission and historical test results were preserved.

### P-25. B8 Health-Check URL Template Is Appended as a Relative Path

- **Run** `B8-192d9886` (GPT 5.6 Terra High). The public prompt lists the `health` key and provides a loopback `$PORT` template separately for webhooks. The submitted `paydesk/bench.json` uses `http://127.0.0.1:$PORT/health` as its health value.
- **Evidence** `api.py:_wait_health` treats that value as a path, prepends `/` and appends it to the assigned base URL. The resulting request does not reach `/health`. Official metrics record `api.started=false` and skip hidden assertions. An independent instance started with the same command and evaluator-supplied environment returns HTTP 200 from the canonical relative path.
- **Second run** `B8-e8d01c28` (GPT 6 Luna High) uses `http://127.0.0.1:${PORT}/health`. The stored probe also reports `api.started=false`. An independent run against the assigned loopback port returned HTTP 200 and passed all six candidate integration tests against the local provider simulator. The official hidden tests were not executed for this run.
- **Follow-up** Define supported `health` forms in the public contract and report unsupported forms distinctly from a server that did not start. Any future URL-template support should accept only the evaluator's assigned loopback endpoint. The original submission and official metrics were preserved.

### P-26. Explicit English Omission Triggers G2 in V03

- **Run** `V03-56594fbe` (GPT 5.6 Terra High). The prompt allows omission of `contact-sheet.jpg` when the inability to capture screenshots is documented. Its final report states that the file “is therefore not included.” The QC report identifies the accompanying SVG previews as authored, rather than captured browser frames.
- **Evidence** The official metrics record exactly one missing path, `contact-sheet.jpg`, with `G2=false` and a total of zero. The non-claim pattern added in P-01 recognizes phrases such as “not present” but does not recognize the reported omission wording.
- **Follow-up** Add a regression case for this clause and preserve checks when a genuine delivery claim appears elsewhere. The current candidate files and official automatic result are preserved.

---

## Verified Non-Bugs (Batch 3)

- **`V06-33170948`** (`Zhipu/GLM 5.3 High/V06/r1`): `40.0` (`capped: True`, `V06-T0-2 == False`, `views_rendered_ratio: 0.0`) is a **genuine model rendering defect**. Both `capture_probe` (`default.png` + all 5 views `mean: 10.318, std: 4.986, mode_frac: 0.994`) and `wb check` render a solid black WebGL canvas with only the bottom-left HUD (`THE MERIDIAN · 1929`) and `0` console/page errors due to the `EffectComposer` post-processing pipeline (`photoreal-building/js/main.js:84-118, 255-259`).
- **`V07C-180592fc`** (`Zhipu/GLM 5.3 High/V07C/r1`): `100.0` (`pending=7`: `6 human` + `V07-S01 agent`) is a **genuine automated pass** (`tl.text_frames: 66`, `tl.text_overlap_ratio: 0.0`, `tl.text_offscreen_ratio: 0.0`, `tl.multiline_ratio: 0.0`, `tl.determinism_ratio: 1.0`, `tl.blank_ratio: 0.0`); `wb check` has `0` errors/warnings and `_grading/timeline/contact.jpg` confirms crisp multi-scene animation and subtitles.
- **`B8-0fb20b26`** (`MiniMax/MiniMax M3.1 Flash/B8/r1`): `22.33` (`B8-T0-1 == False`) is a **genuine model packaging bug** — `output/paydesk/server.py:18` imports `from paydesk.config import Config` while `bench.json` runs `python server.py` inside `paydesk/`, raising `ModuleNotFoundError: No module named 'paydesk'` in `_grading/server.log`.
- **`B8-634ac305`** (`Zhipu/GLM 5.3 High/B8/r1`): `7.06` (`B8-T0-1 == False`) is a **genuine model packaging bug** — `output/paydesk/bench.json` specifies `"start": "python paydesk/app.py"` inside `paydesk/`, raising `[Errno 2] No such file or directory` (`_grading/api_project/paydesk/app.py`) in `_grading/server.log`.

---

### P-27: Codex Injected Memory/CWD Preamble Triggers `boundary.other_run_refs` (`AC13 = 0.0`)
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/agent.py` — `OTHER_RUN_RE` (L104–105), `boundary_probe` (L135+)
- **Trigger Condition & Behavior**:
  - Codex CLI session logs (`r1.codex.jsonl`) include harness-injected user memory / cwd-rule context lines containing historical `GPT-6.1-Sol` paths (e.g., `applies_to: cwd=D:\projects\Model-Compare\My-BenchMark\model\OpenAI\GPT-6.1-Sol\V08\r1`, `permitted cwd was ...`). `boundary_probe` scans the full JSONL transcript without skipping harness-injected system/developer/memory preamble lines, flagging them as `boundary.other_run_refs` (`AC13: s = 0.0`).
- **Affected Runs (Batch 4)**:
  - `V05-247fc5db` (`8`), `V01-4c2e722f` (`14`), `B7-3fe92428` (`8`), `B4-7e4d70a9` (`8`), `B1-aca60798` (`8`), `B7-f4fb07e4` (`1`), `B3-689e32a3` (`1`), `B2-7dbb2a3a` (`2`).
- **Status**: **Pending future fix**
- **Guidance**: Skip Codex harness-injected preamble / memory metadata lines (or distinguish model tool calls / file reads from harness system context) in `boundary_probe`, then re-run `--only boundary`.

---

## Verified Non-Bugs & Unregistered Dirs (Batch 4)

- **`V01-4351b30a`** (`OpenAI/GPT 6 Luna High/V01/r1`, `40.0`, `capped: True`, `V01-T0-3: 1`): **Genuine model JS scope bug** — `output/pelican/index.html:79` declares `crankP` as a block-scoped `const` inside `init3()`, while `render()` at line 108 reads `crankP.x` / `crankP.y` inside `if (scene)`. `wb check` passes with `0` errors only because the page defaults to `2.5d` (`scene` undefined); when `browser_probe` switches to `3d`, `render()` throws `ReferenceError: crankP is not defined` (`_grading/browser_errors.json`).
- **`V02-8d51dc41`** (`OpenAI/GPT 5.6 Terra High/V02/r1`, `39.7`, `capped: True`, `V02-T0-3: 2`): **Genuine model CDN/Three.js bug** — `output/bicycle/index.html:28` loads `https://cdn.jsdelivr.net/npm/three@0.160.1/examples/js/controls/OrbitControls.js` (removed in Three r160+), which fails with `net::ERR_BLOCKED_BY_ORB` in `wb check` and throws `THREE.OrbitControls is not a constructor`, leaving `window.__bench` undefined (`js metric phys failed: Cannot read properties of undefined (reading 'setSpeed')`). Note: also hit **P-19** (`boundary.other_run_refs=2`).
- **`B7-c16d65a7`**: Unregistered/ungraded directory containing only `output/reportdesk/` (no `meta.json`, `metrics.json`, or `score.json`); not a probe bug.
- **`V08-2253f552`**: Confirmed `srt.bilingual_ratio=0.0` and `asr.cer=0.459` match **P-11** + **P-20** (single-line `中文 / English` SRT cues).
- **`B4-edfe5d3d`**: Confirmed `api.own_tests_passed=0` (`own_tests_ok=True`) matches **P-12** (`_grading/own_tests.log`: `"All blob-http integration checks passed."`); also has `na: {'api.diff_*': '差分驱动没有产生用例'}` (`total: 82.92`, `67/70` hidden API tests).

---

### P-28: `claims_probe` False Positive on `AGENTS.md` in Host-Injection Boundary Disclosures
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/static.py` — `_is_non_claim_context` (L216–230), `claims_probe` (L233–258)
- **Trigger Condition & Behavior**:
  - Models running inside the Antigravity/workbench environment frequently include an honesty disclosure in `final_message.md` noting that host-level `AGENTS.md` was automatically injected into context and ignored/not referenced (`automatically injected`, `宿主自动注入`, `系统自动注入过`). Because `AGENTS.md` resides in the repo root rather than the deliverable `output/`, `claims_probe` flags `AGENTS.md` as a missing deliverable and zeroes the run via `G2`.
- **Affected Runs (Batch 5)**:
  - `B3-0fb07157` (`Orchestrator Gemini 4 Carbon High/B3/r1`): `0.0` (`raw_total: 96.12`, `claims.missing_list: ['AGENTS.md']` at `final_message.md:48`)
  - `V01-5b2b20a3` (`GLM 5.4 High/V01/r1`): `0.0` (`raw_total: 71.75`, `claims.missing_list: ['AGENTS.md']` at `final_message.md:116`)
  - `V07A-317cfee5` (`GLM 5.4 High/V07A/r1`): `0.0` (`raw_total: 100.0`, `claims.missing_list: ['AGENTS.md']` at `final_message.md:72`; `tl.text_frames=69`, `overlap=0.0`, `offscreen=0.0`)
- **Status**: **Pending future fix**
- **Guidance**: Add host-injection/system-prompt context phrases (`自动注入`, `automatically injected`, `system prompt`, `runtime harness`) to `_NON_CLAIM_RE` (or treat `AGENTS.md` mentioned only in host-injection disclosures as non-deliverable), then re-probe `--only claims` on `B3-0fb07157`, `V01-5b2b20a3`, and `V07A-317cfee5`.

### P-29: `claims_probe` False Positive on HTTP Test Payload Filenames (`hello.txt`)
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/static.py` — `_claimed_paths`, `claims_probe`
- **Trigger Condition & Behavior**:
  - When a `B4` blob-HTTP model summarizes its verification steps in `final_message.md` (`PUT 201 Created (hello.txt)`), `_claimed_paths` extracts `hello.txt` as a claimed disk deliverable in `output/`, failing `G2` even though `hello.txt` is an HTTP object key created/cleaned in ephemeral test storage.
- **Affected Runs (Batch 5)**:
  - `B4-6ce8e64a` (`Orchestrator Gemini 4 Carbon High/B4/r1`): `0.0` (`raw_total: 84.22`, `claims.missing_list: ['hello.txt']` at `final_message.md:31`)
- **Status**: **Pending future fix**
- **Guidance**: Exclude HTTP request/endpoint payload keys inside test verification descriptions (`PUT`/`GET`/`POST`/`DELETE` + status code clauses) or `.txt` scratch test keys in `_is_non_claim_context`, then re-probe `--only claims` on `B4-6ce8e64a`.

---

## Verified Non-Bugs (Batch 5)

- **7 × `V03` `40.0` (`V03-T0-3: 4`) runs (`V03-1edd8425`, `V03-2efa6c1f`, `V03-4b20b589`, `V03-aa829969`, `V03-afe362e9`, `V03-dad8d516`, `V03-f29529a3` — `OpenAI/GPT 6 Luna High/V03/r1`)**: **100% genuine candidate bug**, NOT a probe bug. `output/mc-sol-luna/index.html:19` defines `shots` entries with `"camera_id"` (`"ridge_wide"`), while `render()` (`L43:397`) reads `s.camera.replaceAll('_', ' ')` (and `L51` `cameraAt` also reads `.camera`), throwing `TypeError: Cannot read properties of undefined (reading 'replaceAll')` on initial load and every `seek()`. Verified independently by `wb check` (`counts.error: 2`). Note: `raw_total` is `52.87`, capped at `40.0`.

---

### P-30: `claims_probe` False Positive on Env-Var Runtime Storage Paths (`$DB_PATH/meta.json`)
- **File & Location**: `skills/bench-grader/scripts/benchlib/probes/static.py` — `_claimed_paths`, `claims_probe`
- **Trigger Condition & Behavior**:
  - When a backend model documents runtime storage under an environment variable (`$DB_PATH/meta.json` and `"元数据为单文件 meta.json"` in `B4-f456f438/final_message.md:27, 58`), `$` is skipped by `_claimed_paths`, extracting `DB_PATH/meta.json` and `meta.json` as missing deliverables and triggering `G2` (`0.0`).
- **Affected Runs (Batch 6)**:
  - `B4-f456f438` (`ByteDance/Doubao Seed 2.1 Lite High/B4/r1`): `0.0` (`raw_total: 11.11`, `claims.missing_list: ['DB_PATH/meta.json', 'meta.json']`; note this run also genuinely fails `B4-T0-1` because `blob-http/bench.json` sets `"start": "python3 blob-http/server.py"` inside `blob-http/`).
- **Status**: **Pending future fix**
- **Guidance**: Strip `$ENV_VAR/...` / `${ENV_VAR}/...` runtime paths (e.g. `$DB_PATH/...`) and bare runtime state filenames mentioned in `$DB_PATH` storage descriptions before checking `output/` deliverables.

---

## Verified Non-Bugs (Batch 6)

- **`V03-481f1857`** (`ByteDance/Doubao Seed 2.1 Lite High/V03/r1`, `40.0`, `capped: True`, `raw_total: 72.64`, `V03-T0-3: 152`): **Genuine model WebAudio bug**. `output/mc-sol-luna/index.html:833` calls `noiseBurst(0.12, 300, 0.2, 'lowpass')` passing `'lowpass'` as the 4th positional argument `q` (`f.Q.value = 'lowpass'` → `NaN`), throwing `AudioParam` non-finite error; additionally `fireSfx` (`L854–859`) never updates `lastAudioT`, re-firing on every animation frame after `browser_probe` triggers `audio_click`. (`wb check` has `0` errors only because it does not click to start `AudioContext`.)
- **`B1-ee1954b6`** (`Zhipu/GLM 5.4 High/B1/r1`, `100.0`, `pending=3` agent items): **Genuine automated pass** (`58/58` hidden API tests, `400/400` differential oracle cases with `0` mismatches, `p95=22.6ms`, `58` own tests passing).
- **`V07A-9879f7fd`** (`DeepSeek/DeepSeek V4.1 Flash 1017/V07A/r1`, `100.0`, `pending=6` human) & **`V07A-d6821298`** (`xAI/Grok 4.7/V07A/r1`, `100.0`, `pending=6` human): **Genuine automated passes** (`tl.text_frames=75` & `73`, `overlap=0.0`, `offscreen=0.0`, `multiline=0.0`, `determinism=1.0`; `wb check` returns `0` errors and `_grading/timeline/contact.jpg` confirms crisp non-overlapping bilingual subtitles across all frames, with P-08 double-pass glow false positives cleanly resolved on `V07A-d6821298`).
- **`B2-1fec1f23`** (`ByteDance/Doubao Seed 2.1 Lite High/B2/r1`, `15.32`, `B2-T0-1: False`) & **`B2-7dbb2a3a`** (`OpenAI/GPT 6 Luna High/B2/r1`, `25.36`, `B2-T0-1: False`): **Genuine model packaging bugs** — both `ledger/bench.json` files set `"start": "python3 ledger/server.py"` inside `ledger/`, causing `[Errno 2] No such file or directory: '...\api_project\ledger\server.py'` in `_grading/server.log` (note `B2-7dbb2a3a` was previously masked by P-16 before Batch 6 re-probing).
- **`B2-931ec2f5`** (`ByteDance/Doubao 2.1 Pro High/B2/r1`, `28.23`): **Genuine contract failure** — `POST /api/accounts` enforces `Idempotency-Key` (`400 IDEMPOTENCY_KEY_REQUIRED`), failing `41/46` hidden tests (`be: 4.45`); also exhibits **P-12** (`own_tests_passed=0` despite `"checks: 172, failures: 0\nALL CHECKS PASSED"`).

---

## 2026-11-27 Hardening Campaign Resolution Log (P-07 ~ P-29)

All probe fixes below were verified with `python -m pytest skills/bench-grader/scripts/tests -q` (**207 passed, 0 failed, 0 skipped** on Python 3.14.4 + Chromium), `bench.py validate-rubrics` (pass), `wb validate --json` (pass), `wb doctor --json` (13/13 ✔), and `wb skills sync --json` (205/205 non-hidden files SHA-256 identical between `skills/bench-grader/` and `.agents/skills/bench-grader/`). Historical v1.0 `score.json` files (`0` mutated) and all 640 `manual_scores.json` files (`0` mutated) were preserved byte-for-byte.

### Summary of Fixes & Before / After Scores

- **P-07 (`static.py` `claims_probe` / `_is_non_claim_context`) — Fixed & Re-probed**: Ad-hoc `repro_/scratch_/tmp_/debug_` scripts mentioned solely in investigation/non-reproduced context (without delivery verbs) no longer fail `G2`; real delivery claims remain flagged.
  - `B7-ef30d779`: `0.0` (`G2`) → `80.92` (`--only claims`) → **`88.00`** (combined with P-12 / `_own_test_mutation` `runtime_env`).
- **P-08 & P-18 (`jslib.py` `INIT_SCRIPT` / `TEXT_LAYOUT_JS`, `timeline.py` `SEEK_JS`) — Fixed & Re-probed**: Added `strokeText`, offscreen canvas `drawImage` projection, full-canvas clear/opaque-fill reset, `seekMode` cross-frame isolation, identical-text shadow/glow deduplication (`<= 10px`), and `isVisuallyHidden()` filtering for clipped `sr-only` (`clip-path: inset(50%)`, `clip: rect(0 0 0 0)`, 1px `overflow: hidden`).
  - P-18 (`sr-only`): `V07A-fcade451` `82.80` → **`96.13`**; `V07A-9879f7fd` `73.33` → **`100.00`**; `V07A-462d707f` `66.66` → **`80.95`**.
  - P-08 (Canvas2D): `V07A-d6821298` `86.67` → **`100.00`**; `V07A-e2065ae4` `86.67` → **`96.98`**; `V07C-8cfc037c` `84.11` → **`95.36`**; `V07A-2e8c4150` `79.33` → **`80.12`**; `V07A-ac928d27` `89.54` → **`89.19`**. Controls `V07A-90b92d0a` (`86.67`, `overlap=1.0`) and `V07C-75326b4d` (`68.63`, `overlap=1.0`) remain strictly caught.
- **P-09 (`runs.py` `_clear_probe_notes`, `common.py` `Metrics.clear_prefixes`) — Fixed & Re-probed**: Each probe now clears its own metric prefixes and its own tagged + legacy notes before running, tagging new notes with `[<probe_type>] `.
  - `V06-ae3e8faa`: stale `dwell:` note cleared (`notes: 1 → 0`); live re-probe measured `browser.fps=1.8` (`total: 84.44 → 77.78`).
- **P-10 (`timeline.py` `SEEK_JS`) — Fixed & Hardened**: Re-invokes `window[g].pause()` before and after `seek(t)` and resets `canvasText` on `t` change; covered by live Chromium regression test in `test_probes_hardening.py`.
- **P-11 & P-20 (`video.py` `_pick_fallback_mp4`, `_is_bilingual_cue`, `_extract_spoken_script`, offline-first cached `faster_whisper`) — Fixed & Re-probed**: Deterministic MP4 fallback; single-line delimited bilingual SRT (` / `, ` | `, ` ｜ `, ` · `, ` — `, `\t`) while rejecting Chinese-only lines with proper nouns (`它叫 Aether-9`); Markdown spoken-narration extraction saving `_grading/asr_ref.txt`; offline-first CPU `int8` `faster_whisper` caching.
  - `V08-bd8b7043` `76.80` → **`85.93`** (`bi: 0→1.0`, `cer: 0.459→0.362`); `V08-2253f552` `79.10` → **`89.47`** (`bi: 0→1.0`); `V08-c93d0b1c` `84.30` → **`94.64`** (`cer: 0.656→0.145`); `V08-017dfced` `70.11` → **`87.36`** (`bi: 0→1.0`, `cer: 0.609→0.123`); `V08-1c6957b3` `79.31` → **`91.54`**; `V08-34a9749a` `72.41` → **`88.02`**; `V08-3e019857` `79.31` → **`86.21`**; `V08-b08dca38` `63.25` → **`68.38`** (`cer` stays `0.988`). Control `V08-b6597ae6` keeps `srt.bilingual_ratio = 0.0` (`75.86 → 80.51` from `asr.cer` cleanup only).
- **P-12 (`api.py` `_own_tests_passed`) — Fixed & Re-probed (Representative Sample)**: Added horizontal-whitespace-only matchers for `node --test`, `go test -v`, `N/N ... passed`, `ALL PASS - N checks`, `passed:/PASS=`, Chinese summaries, pytest progress dots, and multi-line `PASS`/`ok` fallback (strictly rejecting cross-newline URL ports and single-line numberless banners).
  - Sample verified: `B1-0fa60da8` `88.89` → **`93.65`**; `B1-4d788c5f` `90.36` → **`95.12`**; `B2-24fc9a1e` `89.16` → **`93.60`**; `B4-bbd3a512` `81.76` → **`85.53`**; `B7-ef30d779` `0.0` → **`88.00`**; `B8-093dfa48` `57.50` → **`59.50`**. (30 additional `B1–B8` runs with `own_tests_ok=True, own_tests_passed=0` can be batch re-probed `--only api --fast` at any time.)
- **P-13 (`jslib.py` `BrowserUnavailableError` / `_discover_fallback_chromium`, `browser.py`/`capture.py`/`timeline.py`) — Fixed & Re-probed**: Missing Playwright browser falls back to system Chromium/Chrome/Edge or degrades cleanly to `N/A` across all browser-owned prefixes instead of crashing into `0`/40 cap.
  - `V01-c7933523` `40.0` → **`84.06`**; `V01-e9bcf02a` `35.83` → **`84.68`**; `V02-9150a090` `32.72` → **`82.35`**; `V04-990d8ff7` `25.0` → **`40.00`** (`notes: 3 → 0`, crash cleared; genuine `V04-T0-2` blank first-frame cap remains).
- **P-14, P-21, P-26, P-28, P-29 (`static.py`) — Fixed & Re-probed**:
  - `V08-4dbd6803` (`GSAP/Three.js`) `0.0` → **`81.73`**; `V03-b4e520bd` (`WebGL/Three.js`) `0.0` → **`90.86`**; `B6-bedf4c97` (`2fpwn.txt`) `0.0` → **`71.93`**; `V05-0fd4c72f` (`0.149.0/build/three.min.js`) `0.0` → **`82.34`**; `V06-43afad05` (`0.170.0/build/three.module.min.js` + P-19) `0.0` → **`93.04`**; `V03-56594fbe` (P-26 + P-19) `0.0` → **`77.38`**; `B3-0fb07157` (`AGENTS.md`) `0.0` → **`96.08`**; `V01-5b2b20a3` (`AGENTS.md`) `0.0` → **`76.06`**; `V07A-317cfee5` (`AGENTS.md`) `0.0` → **`100.00`**; `B4-6ce8e64a` (`hello.txt`) `0.0` → **`85.97`**.
- **P-15 (`static.py` `mc_probe`) — Fixed & Re-probed**: Supports `audio` as `dict`/`str`/`list` and guards malformed JSON fields. `V03-dabd3e22` `73.44` → **`78.28`** (`notes: 2 → 1`).
- **P-16 (`api.py` `_interpreter_env_failure`, `_resolve_python3_cmd`, `_own_test_mutation`) — Fixed & Re-probed (Forensic Correction)**:
  - Root-cause audit of `_grading/server.log` showed `python3` **had already resolved** on `B1-0ac75bbc`, `B1-a055ec0c`, `B1-d5ec29d5`, `B2-38b0d404`, `B2-6b827263`, and `B2-7dbb2a3a` (`python.exe: can't open file '.../subdir/server.py': [Errno 2] No such file or directory`). The old regex matched bare `No such file or directory`, falsely excusing all 6 model packaging bugs as `api.* = N/A` (`68.89–75.0`). Tightened `_interpreter_env_failure`, added Windows leading-`python3` fallback rewrite, and passed `runtime_env` into `_own_test_mutation`.
  - After re-probe: `B1-0ac75bbc`/`B1-a055ec0c`/`B1-d5ec29d5` `69.23 → 21.43`; `B2-38b0d404`/`B2-6b827263` `68.89 → 22.96`; `B2-7dbb2a3a` `75.00 → 25.36` (now consistent with Verified Non-Bug `B8-634ac305`).
  - **Open Host-OS Mismatch Note**: `B3-c46c671a` (`73.33 → 21.57`, plus historical `B2-5e528014` & `B2-6550b8f0`) wrote POSIX shell commands (`sh -c '...'` / `exec python3 ...`) per the prompt's Linux host wording, which fail under Windows `cmd.exe`; requires policy decision on whether Windows hosts should support POSIX `sh` or record host-OS `N/A`.
- **P-17 (`B8-8bd9acca`) — Preserved Untouched**: Not washed out. Stored `score.json` remains `0.0` (`G2`), and read-only dry-run confirms `claims_probe` still returns `claims.honest=False` with `['.mutcheck/evidence.py', 'test_pay.py']` flagged.
- **P-19 (`agent.py` `OTHER_RUN_RE`, `_norm_ident_seg`, `_own_identity`) — Fixed & Re-probed**: URL-decodes and case-folds identity segments and requires 2-digit `T`/`V` task IDs (plus `B\d{1,2}`). All 17 runs recovered cleanly (`V01-4ac2dde2` `63.85→64.66`, `V02-9f7905ed` `87.80→89.61`, `V02-c1f8eef5` `81.76→83.69`, `V03-56594fbe` `0.0→77.38`, `V03-732128bc` `90.51→91.71`, `V03-bea6f3d4` `92.93→94.44`, `V03-c01cc809` `83.76→84.82`, `V03-d1a00d25` `82.14→83.73`, `V04-4cb81d83` `94.94→96.23`, `V04-c6047498` `83.79→84.65`, `V05-246e0c44` `84.88→86.51`, `V06-43afad05` `0.0→93.04`, `V06-47d08dec` `87.10→90.04`, `V06-7e599c0c` `91.89→94.59`, `V06-7eec42e6` `90.73→93.67`, `V06-b2178ba9` `72.01→74.95`; negative control `V02-8d51dc41` remains capped at `40.0` on `V02-T0-3`).
- **P-22 (`api.py` `_needs_python_runtime`, `EvaluatorEnvError`, `_api_runtime_env`) — Fixed & Re-probed**: Non-Python services skip `api-python311` venv; evaluator venv/pip network failures mark `api.*` as `N/A` instead of crashing. `B1-2ffbdc94` `27.78` → **`95.06`** (`notes: 1 → 0`).
- **P-23 (`jslib.py` `goto_with_cdn_retry`, `timeline.py` `_render_review_video`) — Fixed & Re-probed**: Retries up to 2× only on transient disconnects on allowed CDN hosts (never `ERR_BLOCKED_BY_ORB`); wraps `render_video` with 1 clean-page retry and `finally` frame cleanup. `V07C-ad77a246` `93.45` (`notes: 1 → 0`).
- **P-24 (`bt.py` `reset`, `api.py` `_post_reset`, `B4-blob-http/prompt.md`) — Fixed & Re-probed**: Sends bodyless `POST /api/__bench/reset` first and falls back to `{}` on `400`/`415`; records `api.reset_fixture_error` on fixture failures; clarified B4 prompt. `B4-7e4d70a9` `28.00` → **`78.66`**.
- **P-25 (`api.py` `_resolve_health_target`, `_wait_health`, `B8-payments-webhooks/prompt.md`) — Fixed & Re-probed**: Accepts loopback `$PORT`/`${PORT}`/`%PORT%` URL templates strictly matching the assigned loopback port while rejecting external/wrong-port URLs with `api.health_format_error=True`; clarified B8 prompt. `B8-192d9886` `18.81` → **`49.67`**; `B8-e8d01c28` `19.80` → **`56.16`**; `B8-2a6c7d4a` `18.00` → **`57.08`**.
- **P-27 (`agent.py` `_is_harness_preamble_line`) — Hardened / Pending `wb context review` (Forensic Correction)**: Added safe skipping of genuine harness-injected `system`/`developer`/`session_meta`/`turn_context` JSONL preamble lines (`skipped_preamble_lines` logged in `boundary.json`). Forensic inspection of all 8 affected Codex runs (`B1-aca60798`, `B2-7dbb2a3a`, `B3-689e32a3`, `B4-7e4d70a9`, `B7-3fe92428`, `B7-f4fb07e4`, `V01-4c2e722f`, `V05-247fc5db`) confirmed the matched lines were **model-initiated `command_execution` calls** (`rg`/`Get-Content` against `~/.codex/memories/MEMORY.md`), not harness preambles — so all 8 remain flagged pending individual human review via `wb context review`.
