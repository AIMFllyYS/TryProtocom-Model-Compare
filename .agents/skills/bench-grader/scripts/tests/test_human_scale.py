"""人工 0–10（含真零分）：旧 0–3 仍除以 3；新档除以 10；改分不重写已落盘的自动项。"""
from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from benchlib.common import dump_json, load_rubric, task_dirs  # noqa: E402
from benchlib.human_levels import HUMAN_LEVEL_COUNT, levels_for, load_levels  # noqa: E402
from benchlib.scoring import Metrics, score_run  # noqa: E402
from benchlib import runs  # noqa: E402


def _rubric():
    return {"dims": {"x": 1}, "items": [
        {"id": "H", "dim": "x", "tier": "basic", "method": "human", "desc": "d", "anchors": ["a", "b", "c", "d"]},
        {"id": "A", "dim": "x", "tier": "basic", "method": "agent", "desc": "d", "anchors": ["a", "b", "c", "d"]},
        {"id": "P", "dim": "x", "tier": "basic", "method": "auto", "desc": "d", "metric": "p.ok", "rule": {"type": "bool"}},
    ]}


def _metrics():
    return Metrics.from_dict({"values": {}, "na": {}, "artifacts": {}, "notes": []})


def test_legacy_human_still_divides_by_three():
    sc = score_run(_rubric(), _metrics(), {"H": {"score": 2, "by": "human"}})
    assert sc["items"][0]["s"] == pytest.approx(2 / 3)


def test_human10_divides_by_ten_including_true_zero():
    sc0 = score_run(_rubric(), _metrics(), {"H": {"score": 0, "scale": "human-10", "by": "human"}})
    item0 = next(i for i in sc0["items"] if i["id"] == "H")
    assert item0["status"] == "scored"
    assert item0["s"] == pytest.approx(0.0)
    assert item0["value"] == 0.0

    sc7 = score_run(_rubric(), _metrics(), {"H": {"score": 7, "scale": "human-10", "by": "human"}})
    item7 = next(i for i in sc7["items"] if i["id"] == "H")
    assert item7["s"] == pytest.approx(0.7)
    assert item7["value"] == 7

    sc10 = score_run(_rubric(), _metrics(), {"H": {"score": 10, "scale": "human-10", "by": "human"}})
    item10 = next(i for i in sc10["items"] if i["id"] == "H")
    assert item10["s"] == pytest.approx(1.0)
    assert item10["value"] == 10


def test_agent_ignores_human10_scale():
    sc = score_run(_rubric(), _metrics(), {"A": {"score": 3, "scale": "human-10", "by": "agent"}})
    item = next(i for i in sc["items"] if i["id"] == "A")
    assert item["s"] == pytest.approx(1.0)


def test_frozen_auto_survives_human_rescore(tmp_path: Path):
    rd = tmp_path / "runs" / "V01-test0001"
    rd.mkdir(parents=True)
    dump_json(rd / "meta.json", {"run_id": rd.name, "task": "V01", "variant": None})
    dump_json(rd / "metrics.json", {"values": {}, "na": {}, "artifacts": {}, "notes": []})
    dump_json(rd / "manual_scores.json", {})
    old_auto = {"id": "V01-M01", "dim": "3d", "tier": "basic", "method": "auto", "weight": 1,
                "desc": "kept", "status": "scored", "s": 0.25, "edition": "base", "module": None}
    dump_json(rd / "score.json", {"total": 10, "run_id": rd.name, "items": [old_auto], "pending": [],
                                  "gate_fail": [], "tier0_pass": True, "tier0_fail": [], "scorer_version": "legacy-1"})
    dump_json(rd / "manual_scores.json", {"V01-H05": {"score": 0, "scale": "human-10", "by": "human"}})
    sc = runs.rescore(rd, persist=False, preserve_auto=True)
    kept = next(i for i in sc["items"] if i["id"] == "V01-M01")
    assert kept["s"] == 0.25
    human = next(i for i in sc["items"] if i["id"] == "V01-H05")
    assert human["s"] == pytest.approx(0.0)
    assert sc["scorer_version"] == "legacy-1"
    assert sc["auto_preserved"] is True


def test_wbbridge_accepts_zero_and_rejects_out_of_range(tmp_path: Path):
    repo_root = Path(__file__).resolve().parents[4]
    sys.path.insert(0, str(repo_root / "workbench" / "py"))
    import wbbridge

    rd = tmp_path / "runs" / "V01-zero0001"
    rd.mkdir(parents=True)
    dump_json(rd / "meta.json", {"run_id": rd.name, "task": "V01", "variant": None})
    dump_json(rd / "metrics.json", {"values": {}, "na": {}, "artifacts": {}, "notes": []})
    dump_json(rd / "manual_scores.json", {})

    captured = []
    orig_out = wbbridge.out
    try:
        wbbridge.out = lambda data=None, **kw: captured.append(data if data is not None else kw)
        wbbridge.cmd_set_manual(SimpleNamespace(
            data=str(tmp_path), root=str(repo_root), run=rd.name, item="V01-H05",
            score="0", note="完全无形态", by="human", scale="human-10",
        ))
        assert captured[-1]["manual"]["V01-H05"]["score"] == 0.0
        assert captured[-1]["manual"]["V01-H05"]["scale"] == "human-10"

        wbbridge.cmd_set_manual(SimpleNamespace(
            data=str(tmp_path), root=str(repo_root), run=rd.name, item="V01-H05",
            score="-1", note="", by="human", scale="human-10",
        ))
        assert "error" in captured[-1]

        wbbridge.cmd_set_manual(SimpleNamespace(
            data=str(tmp_path), root=str(repo_root), run=rd.name, item="V01-H05",
            score="11", note="", by="human", scale="human-10",
        ))
        assert "error" in captured[-1]
    finally:
        wbbridge.out = orig_out


def test_every_human_item_has_eleven_clean_levels():
    load_levels.cache_clear()
    forbidden = ("只差", "刚出现", "刚开始", "刚冒出", "刚起来", "还差一点", "封面那一帧", "身体仍然悬空")
    n = 0
    for tid in task_dirs():
        rub = load_rubric(tid)
        for it in rub.get("items", []):
            if it.get("method") != "human":
                continue
            n += 1
            levels = levels_for(it)
            assert len(levels) == HUMAN_LEVEL_COUNT == 11, it["id"]
            assert len(set(levels)) == 11, it["id"]
            for idx, txt in enumerate(levels):
                assert 10 <= len(txt) <= 46, (it["id"], idx, txt)
                for bad in forbidden:
                    assert bad not in txt, (it["id"], idx, bad, txt)
                if it["id"].startswith("V01-"):
                    assert "物种" not in txt, (it["id"], idx, txt)
    assert n >= 100
