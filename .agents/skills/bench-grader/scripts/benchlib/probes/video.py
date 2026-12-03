"""视频探针（ffprobe / ffmpeg）：规格、响度、切换密度、冻帧、黑帧、字幕文件、可选 ASR。"""
from __future__ import annotations

import json
import re
import shutil
from pathlib import Path

from ..common import RunContext, run_cmd

CJK = re.compile(r"[\u4e00-\u9fff]")
LATIN = re.compile(r"[A-Za-z]")
_BILINGUAL_SEP_RE = re.compile(r"\s+(?:/|\||｜|·|—|——)\s+|\t+")
_SCRATCH_MP4_PARTS = {"tmp", "temp", "cache", "draft", "preview", "clips", "clip", "segments", "segment", "intermediate", "_grading"}


def _pick_fallback_mp4(root: Path) -> Path | None:
    """Deterministically choose the most likely final MP4 when the expected filename is absent."""
    cands = [p for p in root.rglob("*.mp4") if "node_modules" not in p.parts]
    if not cands:
        return None

    def key(p: Path):
        rel = p.relative_to(root)
        parts_low = {part.lower() for part in rel.parts[:-1]}
        is_scratch = 1 if (parts_low & _SCRATCH_MP4_PARTS or re.search(r"(?:draft|preview|clip|seg|tmp|test|raw)", p.stem, re.I)) else 0
        stem_low = p.stem.lower()
        name_rank = 0 if stem_low.startswith("final") else (1 if stem_low.startswith(("output", "render", "promo", "master")) else 2)
        try:
            size = p.stat().st_size
        except OSError:
            size = 0
        return (is_scratch, name_rank, len(rel.parts), -size, rel.as_posix())

    return sorted(cands, key=key)[0]


def video_probe(ctx: RunContext, opts: dict) -> None:
    m = ctx.metrics
    m.clear_prefixes(("video.", "srt.", "asr."))
    if not shutil.which("ffprobe"):
        m.mark_na("video.*", "评测机未安装 ffmpeg/ffprobe")
        return
    root = ctx.project_root()
    f = root / opts.get("file", "final.mp4")
    if not f.exists():
        picked = _pick_fallback_mp4(root)
        if picked is not None:
            f = picked
    m.set("video.exists", f.exists())
    if not f.exists():
        return
    m.artifacts["video"] = str(f)
    code, out, _ = run_cmd(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(f)], timeout=60)
    info = json.loads(out) if code == 0 else {}
    v = next((s for s in info.get("streams", []) if s.get("codec_type") == "video"), {})
    a = next((s for s in info.get("streams", []) if s.get("codec_type") == "audio"), {})
    dur = float(info.get("format", {}).get("duration", 0) or 0)
    m.set("video.duration", round(dur, 2))
    m.set("video.width", int(v.get("width", 0) or 0))
    m.set("video.height", int(v.get("height", 0) or 0))
    fr = v.get("avg_frame_rate", "0/1")
    try:
        num, den = fr.split("/")
        m.set("video.fps", round(float(num) / float(den), 2) if float(den) else 0)
    except ValueError:
        m.set("video.fps", 0)
    m.set("video.h264", v.get("codec_name") == "h264")
    m.set("video.aac", a.get("codec_name") == "aac")
    m.set("video.has_audio", bool(a))
    exp = opts.get("expected_duration")
    if exp:
        m.set("video.duration_err", round(abs(dur - exp), 2))
    if a:
        _, out, _ = run_cmd(["ffmpeg", "-nostats", "-i", str(f), "-af", "ebur128=peak=true", "-f", "null", "-"], timeout=300)
        summ = out.split("Summary:")[-1]
        mi = re.search(r"I:\s*(-?[\d.]+) LUFS", summ)
        mp = re.search(r"True peak:\s*Peak:\s*(-?[\d.]+|-inf) dBFS", summ, re.S)
        m.set("video.lufs_i", float(mi.group(1)) if mi else None)
        m.set("video.true_peak", float(mp.group(1)) if mp and mp.group(1) != "-inf" else None)
    _, out, _ = run_cmd(["ffmpeg", "-nostats", "-i", str(f), "-vf", "select='gt(scene,0.3)',showinfo", "-an", "-f", "null", "-"], timeout=600)
    cuts = len(re.findall(r"pts_time:", out))
    m.set("video.scene_cuts", cuts)
    m.set("video.cuts_per_10s", round(cuts / max(dur, 1e-6) * 10, 2))
    _, out, _ = run_cmd(["ffmpeg", "-nostats", "-i", str(f), "-vf", "freezedetect=n=0.003:d=0.5", "-an", "-f", "null", "-"], timeout=600)
    m.set("video.freeze_s", round(sum(float(x) for x in re.findall(r"freeze_duration:\s*([\d.]+)", out)), 2))
    _, out, _ = run_cmd(["ffmpeg", "-nostats", "-i", str(f), "-vf", "blackdetect=d=0.1:pix_th=0.10", "-an", "-f", "null", "-"], timeout=600)
    m.set("video.black_s", round(sum(float(x) for x in re.findall(r"black_duration:\s*([\d.]+)", out)), 2))

    srt = root / opts.get("srt", "subtitles.srt")
    if srt.exists():
        _srt_metrics(srt.read_text(encoding="utf-8", errors="replace"), dur, m)
    else:
        m.set("srt.exists", False)

    if opts.get("asr"):
        _asr(ctx, f, root / opts.get("script", "script.md"), m)


def _ts(s: str) -> float:
    h, mi, rest = s.strip().split(":")
    sec, ms = rest.replace(".", ",").split(",")
    return int(h) * 3600 + int(mi) * 60 + int(sec) + int(ms) / 1000


def _is_bilingual_cue(lines: list[str]) -> bool:
    """True when a subtitle cue has both CJK and a distinct Latin translation.

    Supports both two-line form (one CJK line + one Latin-only line) and single-line
    bilingual form separated by an explicit delimiter (` / `, ` | `, ` · `, ` — `, tab)
    into a CJK half and a Latin-only half (>= 4 Latin letters, no CJK). Bare proper
    nouns inside a Chinese-only line (e.g. `它叫 Aether-9`) remain non-bilingual.
    """
    has_c = any(CJK.search(ln) for ln in lines)
    has_l = any(LATIN.search(ln) and not CJK.search(ln) for ln in lines)
    if has_c and has_l:
        return True
    if not has_c:
        return False
    for ln in lines:
        parts = [p.strip() for p in _BILINGUAL_SEP_RE.split(ln) if p.strip()]
        if len(parts) >= 2:
            cjk_part = any(CJK.search(p) for p in parts)
            lat_part = any(not CJK.search(p) and len(LATIN.findall(p)) >= 4 for p in parts)
            if cjk_part and lat_part:
                return True
    return False


def _srt_metrics(text: str, dur: float, m) -> None:
    blocks = [b for b in re.split(r"\n\s*\n", text.strip()) if "-->" in b]
    cues = []
    for b in blocks:
        lines = [ln for ln in b.splitlines() if ln.strip()]
        idx = next(i for i, ln in enumerate(lines) if "-->" in ln)
        s, e = lines[idx].split("-->")
        try:
            cues.append((_ts(s), _ts(e.split()[0]), lines[idx + 1:]))
        except (ValueError, IndexError):
            continue
    m.set("srt.exists", True)
    m.set("srt.cues", len(cues))
    bad_lines = 0
    bilingual = 0
    for _, _, lines in cues:
        bilingual += int(_is_bilingual_cue(lines))
        cjk_lines = sum(1 for ln in lines if CJK.search(ln))
        lat_lines = sum(1 for ln in lines if not CJK.search(ln) and LATIN.search(ln))
        if len(lines) > 2 or cjk_lines > 1 or lat_lines > 1:
            bad_lines += 1
    m.set("srt.wrapped_cues", bad_lines)
    m.set("srt.bilingual_ratio", round(bilingual / len(cues), 3) if cues else 0)
    overlaps = sum(1 for i in range(1, len(cues)) if cues[i][0] < cues[i - 1][1] - 0.01)
    m.set("srt.overlaps", overlaps)
    m.set("srt.out_of_range", sum(1 for s, e, _ in cues if e > dur + 0.5 or s < 0 or e <= s))
    covered = sum(max(0, min(e, dur) - s) for s, e, _ in cues)
    m.set("srt.coverage", round(covered / dur, 3) if dur else 0)


_META_KEY_RE = re.compile(
    r"^\s*(?:[-*•>]\s*)*(?:\*\*|__)?(?:项目|出品|公司|主角|型号|片名|影片|成片|时长|片长|画面|音频|配音|声音|音色|语言|字幕|烧录|"
    r"配乐|背景音乐|音乐|音效|事实|口径|来源|语气|核心|主题|叙事|主线|时间轴|备注|创作依据|画面数字|所有[型数参]|n\d+\s*的|口号[「\"])"
    r"[^。\n]{0,24}[：:]",
    re.I,
)
_NON_NARR_HEADING_RE = re.compile(
    r"(?:说明|事实|备注|制作|参数|屏幕|混音|音频|配乐|音效|声音|叙事结构|结构|设计|构思|一句话|为什么|核心立意|主题|主线|概念|"
    r"English|Notes|Metadata|Specs|Facts|On-screen)",
    re.I,
)
_NARR_HEADING_RE = re.compile(r"(?:旁白|配音|台词|解说|正文|Spoken|Voiceover|Narration)", re.I)
_META_FOOTER_RE = re.compile(
    r"assets/|subtitles\.srt|bench_tts\.py|虚构概念发布片|艺术示意|不增添性能参数|不含推测数值|表外数据",
    re.I,
)


def _extract_spoken_script(text: str) -> str:
    """Extract spoken narration from Markdown scripts, stripping headings, specs, and notes."""
    clean = re.sub(r"(?s)(```|~~~).*?\1", "\n", text)
    clean = re.sub(r"(?s)<!--.*?-->", "", clean)
    lines = clean.splitlines()

    # 1. Markdown table with a narration/TTS column (prefer TTS > 旁白/配音/台词 > 中文)
    tables: list[tuple[list[str], list[list[str]]]] = []
    i = 0
    while i < len(lines):
        if "|" in lines[i] and i + 1 < len(lines) and re.match(r"^\s*\|?[\s:\-|]+\|[\s:\-|]*$", lines[i + 1]):
            hdr = [c.strip() for c in lines[i].strip().strip("|").split("|")]
            i += 2
            rows = []
            while i < len(lines) and "|" in lines[i] and lines[i].strip():
                rows.append([c.strip() for c in lines[i].strip().strip("|").split("|")])
                i += 1
            tables.append((hdr, rows))
        else:
            i += 1
    best_cells: list[str] = []
    best_prio = -1
    for hdr, rows in tables:
        for idx, h in enumerate(hdr):
            hl = h.lower()
            prio = -1
            if "tts" in hl and not any(k in hl for k in ("start", "起点", "时间")):
                prio = 3
            elif any(k in hl for k in ("旁白", "配音", "台词", "解说", "narration", "voiceover", "spoken")):
                if not any(k in hl for k in ("窗口", "起点", "时间", "时长", "音频文件", "文件")):
                    prio = 2
            elif ("中文" in h or "字幕" in h) and not any(k in hl for k in ("英文", "english", "窗口", "入", "出", "时间")):
                if len(hdr) >= 3:
                    prio = 1
            if prio > best_prio:
                cells = []
                for r in rows:
                    if idx < len(r):
                        val = re.sub(r"[*_`]", "", r[idx]).strip()
                        if val and not re.fullmatch(r"[—\-–/\\|]+", val) and not re.fullmatch(r"[（(][^）)]+[）)]", val):
                            cells.append(val)
                if len(CJK.findall("".join(cells))) >= 12:
                    best_prio = prio
                    best_cells = cells
    if best_cells:
        return "\n".join(best_cells)

    # 2. Explicit VO/旁白 labeled bullets (`- **旁白...**:` -> `- 中文：...` or `- [ts] ...`)
    vo_lines: list[str] = []
    in_vo = False
    for ln in lines:
        s = ln.strip()
        if re.match(r"^[-*]\s*\*\*旁白\b", s):
            in_vo = True
            after = re.split(r"[：:]", s, maxsplit=1)
            if len(after) > 1 and len(CJK.findall(after[1])) >= 4:
                vo_lines.append(after[1].strip())
            continue
        if in_vo:
            if re.match(r"^[-*]\s*\*\*", s) or re.match(r"^#{1,6}\s", s) or not s:
                in_vo = False
            else:
                m_zh = re.match(r"^[-*]\s*中文[：:]\s*(.+)$", s)
                if m_zh:
                    vo_lines.append(m_zh.group(1).strip("` "))
                elif re.match(r"^[-*]\s*\[[\d:,. \->]+\]\s*(.+)$", s):
                    part = re.sub(r"^[-*]\s*\[[\d:,. \->]+\]\s*", "", s)
                    part = re.sub(r"\([^)]*[A-Za-z][^)]*\)\s*$", "", part)
                    vo_lines.append(part.strip())
    if len(CJK.findall("".join(vo_lines))) >= 15:
        return "\n".join(vo_lines)

    # 3. Spoken blockquotes (excluding metadata blockquotes)
    bq: list[str] = []
    for ln in lines:
        s = ln.strip()
        if s.startswith(">"):
            inner = s.lstrip(">").strip()
            if not inner or _META_KEY_RE.match(s) or _META_FOOTER_RE.search(inner):
                continue
            if CJK.search(inner):
                bq.append(inner)
    if len(CJK.findall("".join(bq))) >= 15:
        return "\n".join(bq)

    # 4. Section-aware spoken paragraphs / numbered / timestamped lines
    out: list[str] = []
    skip_section = False
    for ln in lines:
        s = ln.strip()
        if not s or re.fullmatch(r"[-*_]{3,}", s):
            continue
        hm = re.match(r"^#{1,6}\s+(.+)$", s)
        if hm:
            title = hm.group(1)
            is_non_narr = bool(_NON_NARR_HEADING_RE.search(title))
            is_narr = bool(_NARR_HEADING_RE.search(title)) and not bool(re.search(r"说明|备注|Notes", title, re.I))
            skip_section = is_non_narr and not is_narr
            continue
        if re.match(r"^(?:On-screen|English)\b", s, re.I):
            skip_section = True
            continue
        if re.match(r"^(?:Spoken\s+Mandarin|中文旁白|旁白全文)", s, re.I):
            skip_section = False
            continue
        if skip_section or _META_KEY_RE.match(s) or _META_FOOTER_RE.search(s):
            continue
        s = re.sub(r"^\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?\s*[–—\-~]\s*\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?\s*", "", s)
        s = re.sub(r"^\d+\.\s+", "", s)
        if CJK.search(s):
            out.append(s)
    res = "\n".join(out)
    return res if CJK.search(res) else text


def _cer(ref: str, hyp: str) -> float:
    ref, hyp = list(ref), list(hyp)
    if not ref:
        return 1.0
    prev = list(range(len(hyp) + 1))
    for i, r in enumerate(ref, 1):
        cur = [i] + [0] * len(hyp)
        for j, h in enumerate(hyp, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r != h))
        prev = cur
    return prev[-1] / len(ref)


_FASTER_WHISPER_MODEL = None


def _get_faster_whisper_model():
    global _FASTER_WHISPER_MODEL
    if _FASTER_WHISPER_MODEL is not None:
        return _FASTER_WHISPER_MODEL
    from faster_whisper import WhisperModel  # type: ignore
    try:
        _FASTER_WHISPER_MODEL = WhisperModel("small", device="cpu", compute_type="int8", local_files_only=True)
    except Exception:  # noqa: BLE001
        _FASTER_WHISPER_MODEL = WhisperModel("small", device="cpu", compute_type="int8")
    return _FASTER_WHISPER_MODEL


def _asr(ctx: RunContext, video: Path, script: Path, m) -> None:
    try:
        model = _get_faster_whisper_model()
        segs, _ = model.transcribe(str(video), language="zh")
        hyp = "".join(s.text for s in segs)
    except Exception:  # noqa: BLE001
        try:
            import whisper  # type: ignore
            hyp = whisper.load_model("small").transcribe(str(video), language="zh")["text"]
        except Exception:  # noqa: BLE001
            m.mark_na("asr.*", "评测机未安装 faster-whisper / openai-whisper，跳过语音转写")
            return
    spoken_ref = _extract_spoken_script(script.read_text(encoding="utf-8", errors="replace")) if script.exists() else ""
    ref = "".join(CJK.findall(spoken_ref))
    hyp_c = "".join(CJK.findall(hyp))
    m.set("asr.chars", len(hyp_c))
    m.set("asr.cer", round(_cer(ref, hyp_c), 3) if ref else None)
    (ctx.work_dir / "asr.txt").write_text(hyp, encoding="utf-8")
    if spoken_ref:
        (ctx.work_dir / "asr_ref.txt").write_text(spoken_ref, encoding="utf-8")
