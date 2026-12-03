"""运行目录管理：登记运行、加载、评分入口。"""
from __future__ import annotations

import hashlib
import json
import shutil
import uuid
from datetime import date
from pathlib import Path

from . import v2 as v2lib
from .common import Metrics, RunContext, bench_config, dump_json, load_json, load_rubric
from .probes import REGISTRY
from .scoring import LEGACY_SCORER_VERSION, load_manual, score_run


def runs_dir(data: Path) -> Path:
    return data / "runs"


def init_run(data: Path, task: str, model: str, harness: str, src: Path, variant: str | None = None,
             run_index: int | None = None, final_message: Path | None = None, workspace: str | None = None,
             started_at: str | None = None, ended_at: str | None = None, extra: dict | None = None) -> Path:
    rid = f"{task}{variant or ''}-{uuid.uuid4().hex[:8]}"
    rd = runs_dir(data) / rid
    (rd / "output").mkdir(parents=True)
    src = Path(src)
    if src.is_dir():
        shutil.copytree(
            src,
            rd / "output" / src.name,
            ignore=shutil.ignore_patterns("node_modules", ".git", "__pycache__", ".venv", ".pytest_cache"),
        )
    else:
        shutil.copy(src, rd / "output" / src.name)
    if final_message:
        shutil.copy(final_message, rd / "final_message.md")
    if run_index is None:
        run_index = 1 + sum(1 for m in all_meta(data) if m["task"] == task and m.get("variant") == variant and m["model"] == model and m["harness"] == harness)
    meta = {"run_id": rid, "task": task, "variant": variant, "model": model, "harness": harness, "run_index": run_index,
            "date": date.today().isoformat(), "workspace": workspace, "started_at": started_at, "ended_at": ended_at,
            "usage": {}, "failure_tag": None, "notes": "",
            # v2：题库版本由 rubric.suite 决定（v1 题一律 v1.0，不会被误计入 v2 榜单）；incident 见 bench.py mark-incident
            "benchmark_version": (bench_config().get("v2") or {}).get("version", "v2.0") if v2lib.suite_of(task) == "v2" else v2lib.V1_VERSION,
            "incident": None}
    meta.update(extra or {})
    dump_json(rd / "meta.json", meta)
    return rd


def all_meta(data: Path) -> list[dict]:
    out = []
    rd = runs_dir(data)
    if not rd.exists():
        return out
    for d in sorted(rd.iterdir()):
        m = load_json(d / "meta.json")
        if m:
            m["_dir"] = str(d)
            out.append(m)
    return out


_LEGACY_NOTE_PREFIXES: dict[str, tuple[str, ...]] = {
    "browser": (
        "browser:", "load failed:", "before step failed:", "scene setup failed:", "js metric ",
        "dwell:", "shot_set ", "audio click failed:", "sequence ", "mobile load failed:", "browser sample ",
    ),
    "claims": ("claims:", "声称的文件不存在:"),
    "capture": ("capture:",),
    "scene_audit": ("scene_audit:", "接触项无法判定"),
    "voxel_audit": ("voxel_audit",),
    "timeline": ("timeline ",),
    "api": ("api probe skipped", "api:", "PIN 明文出现在", "bench.json health", "hidden tests 失败于"),
    "video": ("video:",),
    "mcproject": ("mcproject:",),
}


def _clear_probe_notes(metrics: Metrics, probe_type: str) -> None:
    """Remove prior notes belonging to `probe_type` so `--only` re-probes stay clean."""
    tag = f"[{probe_type}] "
    crash = f"probe {probe_type} crashed:"
    legacy = _LEGACY_NOTE_PREFIXES.get(probe_type, ())
    metrics.notes = [
        n for n in metrics.notes
        if not (
            isinstance(n, str)
            and (n.startswith(tag) or n.startswith(crash) or any(n.startswith(p) for p in legacy))
        )
    ]


def grade_run(run_dir: Path, fast: bool = False, only: list[str] | None = None,
              archive_mode: str | None = None) -> dict:
    # Subprocesses use different cwd values; all runtime/database/JUnit paths
    # derived from the run must remain absolute when the CLI input is relative.
    run_dir = Path(run_dir).resolve()
    meta = load_json(run_dir / "meta.json")
    rubric = load_rubric(meta["task"])
    cfg = bench_config()
    old = load_json(run_dir / "metrics.json")
    metrics = Metrics.from_dict(old) if (old and only) else Metrics()
    ctx = RunContext(run_dir=run_dir, meta=meta, rubric=rubric, cfg=cfg, metrics=metrics, fast=fast)
    probes = [p for p in rubric.get("probes", []) if not only or p["type"] in only]
    for i, p in enumerate(probes, 1):
        ptype = p["type"]
        # 进度行：工作台据此显示“探针 i/n · 类型”（flush：stdout 接管道时默认整块缓冲）
        print(f"[probe {i}/{len(probes)}] {ptype} {meta['run_id']}", flush=True)
        _clear_probe_notes(metrics, ptype)
        n0 = len(metrics.notes)
        fn = REGISTRY[ptype]
        try:
            fn(ctx, p.get("opts") or {})
        except Exception as e:  # noqa: BLE001
            metrics.notes.append(f"probe {ptype} crashed: {type(e).__name__}: {e}")
        for idx in range(n0, len(metrics.notes)):
            note = str(metrics.notes[idx])
            if not note.startswith(f"[{ptype}] "):
                metrics.notes[idx] = f"[{ptype}] {note}"
    dump_json(run_dir / "metrics.json", metrics.to_dict())
    return rescore(run_dir, persist=True, mode=archive_mode or "probe")


def scores_dir(run_dir: Path) -> Path:
    return run_dir / "scores"


def archive_score(run_dir: Path, mode: str) -> str | None:
    """把当前 score.json 原样收进 scores/，并记进 scores/index.json。返回归档文件名。

    重评一定要可回滚：先归档旧分，再写新分。
    """
    src = run_dir / "score.json"
    if not src.exists():
        return None
    from datetime import datetime, timezone
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    safe_mode = "".join(c for c in mode if c.isalnum() or c in "-_") or "recompute"
    name = f"{stamp}_{safe_mode}.json"
    d = scores_dir(run_dir)
    d.mkdir(exist_ok=True)
    try:
        raw = src.read_bytes()
        (d / name).write_bytes(raw)
    except OSError:
        return None
    try:
        old = json.loads(raw.decode("utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError):
        old = {}
    idx_path = d / "index.json"
    idx = load_json(idx_path, {}) or {}
    entries = idx.get("entries") or []
    entries.append({
        "file": name, "at": datetime.now(timezone.utc).isoformat(), "mode": safe_mode,
        "total": old.get("total"), "gate_pass": old.get("gate_pass"),
        "tier0_pass": old.get("tier0_pass"), "capped": old.get("capped"),
        "scorer_version": old.get("scorer_version") or LEGACY_SCORER_VERSION,
        "complete": old.get("complete"), "pending": len(old.get("pending") or []),
    })
    dump_json(idx_path, {"entries": entries})
    return name


def rescore(run_dir: Path, *, persist: bool = False, mode: str = "recompute",
            archive: bool = True, preserve_auto: bool = False) -> dict:
    """重算一次运行的分数。

    默认 **不写盘**：aggregate / review / snapshot 等只读路径都走这里，
    过去它们会静默重写 score.json —— 改一次评分器就把全部历史分改一遍。
    只有明确要落盘的调用点才传 persist=True（grade_run、ingest-*、set-manual）。
    persist=True 且 archive=True 时，先归档旧的 score.json 再写新的。
    """
    meta = load_json(run_dir / "meta.json")
    rubric = load_rubric(meta["task"])
    metrics = Metrics.from_dict(load_json(run_dir / "metrics.json", {}) or {})
    old = load_json(run_dir / "score.json") if preserve_auto else None
    frozen_auto = frozen_head = None
    if isinstance(old, dict) and old.get("items"):
        frozen_auto = {it["id"]: it for it in old["items"] if it.get("method") == "auto"}
        frozen_head = {"gate_fail": old.get("gate_fail") or [], "tier0_fail": old.get("tier0_fail") or [],
                       "tier0_pass": old.get("tier0_pass", None)}
    sc = score_run(rubric, metrics, load_manual(run_dir), meta.get("variant"),
                   frozen_auto=frozen_auto, frozen_head=frozen_head)
    if isinstance(old, dict) and frozen_auto is not None:
        if old.get("scorer_version"):
            sc["scorer_version"] = old["scorer_version"]
        if old.get("rubric_hash"):
            sc["rubric_hash"] = old["rubric_hash"]
        sc["auto_preserved"] = True
    sc["run_id"] = meta["run_id"]
    if persist:
        if archive:
            archive_score(run_dir, mode)
        from datetime import datetime, timezone
        sc["computed_at"] = datetime.now(timezone.utc).isoformat()
        sc["computed_mode"] = mode
        dump_json(run_dir / "score.json", sc)
    return sc


def alias_map(data: Path) -> dict:
    path = data / "review" / "aliases.json"
    cur = load_json(path, {}) or {}
    metas = all_meta(data)
    prefix = bench_config().get("blinding", {}).get("alias_prefix", "R")
    new = [m["run_id"] for m in metas if m["run_id"] not in cur]
    new.sort(key=lambda r: hashlib.sha1(r.encode()).hexdigest())
    n = len(cur)
    for r in new:
        n += 1
        cur[r] = f"{prefix}{n:03d}"
    dump_json(path, cur)
    return cur
