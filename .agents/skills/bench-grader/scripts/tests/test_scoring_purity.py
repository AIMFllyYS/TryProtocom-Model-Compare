"""评分写入语义：只读路径不写盘；落盘路径归档旧分；封顶覆盖全部派生分。

这些测试保护的是“不要因为改评分器就把历史分改掉”这条约束：
  1. rescore() 默认是纯函数，不碰磁盘；
  2. persist=True 时把旧的 score.json 归档进 scores/ 并追加索引；
  3. Tier0 封顶必须同时作用于 tiers / editions / modules，并保留 raw_*。
"""
from __future__ import annotations

import io
import json
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from benchlib import runs  # noqa: E402
from benchlib.common import dump_json  # noqa: E402
from benchlib.scoring import SCORER_VERSION, score_run  # noqa: E402


def _write_run(tmp: Path, *, task_rubric: str = "V01") -> Path:
    """造一个只有 meta/metrics 的最小运行目录。rubric 由真实任务提供。"""
    rd = tmp / "runs" / f"{task_rubric}-test0001"
    rd.mkdir(parents=True)
    dump_json(rd / "meta.json", {"run_id": rd.name, "task": task_rubric, "variant": None})
    dump_json(rd / "metrics.json", {"values": {}, "na": {}, "artifacts": {}, "notes": []})
    return rd


# ---------------------------------------------------------------- 写盘语义


def test_rescore_does_not_write_by_default(tmp_path: Path):
    rd = _write_run(tmp_path)
    before = time.time() - 1
    stamp = (rd / 'score.json')
    assert not stamp.exists()

    sc = runs.rescore(rd)
    assert "total" in sc
    # 默认不落盘：score.json 仍然不存在
    assert not stamp.exists(), "rescore() 默认必须只读"


def test_rescore_leaves_existing_score_untouched(tmp_path: Path):
    rd = _write_run(tmp_path)
    dump_json(rd / "score.json", {"total": 40.0, "run_id": rd.name, "items": []})
    raw_before = (rd / "score.json").read_bytes()
    mtime_before = (rd / "score.json").stat().st_mtime

    runs.rescore(rd)
    assert (rd / "score.json").read_bytes() == raw_before
    assert (rd / "score.json").stat().st_mtime == mtime_before
    # 也不应该顺手建 scores/ 归档目录
    assert not (rd / "scores").exists()


def test_rescore_persist_archives_previous(tmp_path: Path):
    rd = _write_run(tmp_path)
    dump_json(rd / "score.json", {"total": 40.0, "run_id": rd.name, "items": [], "pending": []})

    runs.rescore(rd, persist=True, mode="recompute")

    sd = rd / "scores"
    assert sd.exists(), "落盘时必须先归档旧分"
    archived = sorted(p.name for p in sd.glob("*.json") if p.name != "index.json")
    assert len(archived) == 1
    assert archived[0].endswith("_recompute.json")
    old = json.loads((sd / archived[0]).read_text(encoding="utf-8"))
    assert old["total"] == 40.0, "归档的应当是重评前的旧分"

    idx = json.loads((sd / "index.json").read_text(encoding="utf-8"))
    assert len(idx["entries"]) == 1
    assert idx["entries"][0]["total"] == 40.0
    assert idx["entries"][0]["file"] == archived[0]

    # 新分已写入且带版本信息
    new = json.loads((rd / "score.json").read_text(encoding="utf-8"))
    assert new["scorer_version"] == SCORER_VERSION
    assert "computed_at" in new


def test_repeated_regrade_keeps_every_previous_score(tmp_path: Path):
    rd = _write_run(tmp_path)
    dump_json(rd / "score.json", {"total": 11.0, "run_id": rd.name, "items": [], "pending": []})
    runs.rescore(rd, persist=True, mode="recompute")
    dump_json(rd / "score.json", {"total": 22.0, "run_id": rd.name, "items": [], "pending": []})
    runs.rescore(rd, persist=True, mode="probe")

    idx = json.loads((rd / "scores" / "index.json").read_text(encoding="utf-8"))
    totals = [e["total"] for e in idx["entries"]]
    assert 11.0 in totals and 22.0 in totals
    modes = {e["mode"] for e in idx["entries"]}
    assert {"recompute", "probe"} <= modes


# ---------------------------------------------------------------- 封顶一致性

CFG_CAP = 40.0


def _cap_rubric():
    return {
        "dims": {"visual": 1.0},
        "tier0": [{"id": "T0", "metric": "x.loads", "rule": {"type": "bool"}, "desc": "能加载"}],
        "gates": [],
        "items": [
            {"id": "a", "dim": "visual", "tier": "basic", "metric": "x.a",
             "rule": {"type": "bool"}, "desc": "a", "edition": "base", "module": "engine"},
            {"id": "b", "dim": "visual", "tier": "advanced", "metric": "x.b",
             "rule": {"type": "bool"}, "desc": "b", "edition": "detail", "module": "engine"},
            {"id": "c", "dim": "visual", "tier": "excellent", "metric": "x.c",
             "rule": {"type": "bool"}, "desc": "c", "edition": "detail", "module": "nozzle"},
        ],
    }


def _metrics(**kw):
    from benchlib.common import Metrics
    m = Metrics()
    base = {"x.loads": True, "x.a": True, "x.b": True, "x.c": True}
    base.update(kw)
    for k, v in base.items():
        m.set(k, v)
    return m


def test_tier0_cap_covers_every_derived_score(monkeypatch):
    """封顶要同时作用于 total / dims / tiers / editions / modules，否则单次评分内部自相矛盾。"""
    import benchlib.scoring as scoring
    real = scoring.bench_config
    monkeypatch.setattr(scoring, "bench_config",
                        lambda: {**real(), "v2": {"tier0_cap": CFG_CAP}})
    s = score_run(_cap_rubric(), _metrics(**{"x.loads": False}), {})

    assert s["total"] == CFG_CAP and s["capped"] is True and s["cap_value"] == CFG_CAP
    for group in ("dims", "tiers", "editions"):
        for k, v in s[group].items():
            if v is not None:
                assert v <= CFG_CAP + 1e-9, f"{group}.{k}={v} 超过封顶 {CFG_CAP}"
    for mod, rec in s["modules"].items():
        if rec["score"] is not None:
            assert rec["score"] <= CFG_CAP + 1e-9, f"modules.{mod}={rec['score']} 超过封顶"


def test_raw_scores_preserved_under_cap(monkeypatch):
    """封顶后仍要留下未封顶原值，供勘误与区分度分析使用。"""
    import benchlib.scoring as scoring
    real = scoring.bench_config
    monkeypatch.setattr(scoring, "bench_config",
                        lambda: {**real(), "v2": {"tier0_cap": CFG_CAP}})
    s = score_run(_cap_rubric(), _metrics(**{"x.loads": False}), {})

    assert s["raw_total"] == 100.0, "未封顶原值应当是满分"
    assert s["raw_tiers"]["basic"] == 100.0
    assert s["raw_editions"]["base"] == 100.0
    assert s["total"] == CFG_CAP


def test_uncapped_run_marks_capped_false(monkeypatch):
    import benchlib.scoring as scoring
    real = scoring.bench_config
    monkeypatch.setattr(scoring, "bench_config",
                        lambda: {**real(), "v2": {"tier0_cap": CFG_CAP}})
    s = score_run(_cap_rubric(), _metrics(), {})
    assert s["capped"] is False and s["cap_value"] is None
    assert s["total"] == 100.0 and s["raw_total"] == 100.0


def test_gate_failure_still_zeroes_derived_scores():
    """门槛失败是清零，不是封顶：raw_* 还要保留原值以便解释。"""
    r = _cap_rubric()
    r["gates"] = [{"id": "G1", "metric": "x.entry", "rule": {"type": "bool"}, "desc": "入口存在"}]
    s = score_run(r, _metrics(**{"x.entry": False}), {})
    assert s["total"] == 0.0 and not s["gate_pass"]
    assert s["capped"] is False
    assert s["raw_total"] == 100.0
