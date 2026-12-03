#!/usr/bin/env python3
"""v2.1 勘误：在临时副本里用新评分口径重算，输出新旧对照，**绝不回写 bench-data**。

v2.1 修了四处口径：
  1. Tier0 封顶原先只封 total/dims，tiers/editions/modules 漏封 → 单次评分自相矛盾；
  2. 接触项“找不到命名部件”原先按 0 分计 → rubric 要求记 N/A；
  3. 待评项不计分母但没披露覆盖率；
  4. 失败归因把 Tier0 失败写成“能力不足”。

历史分是旧评分器算出来的，保持冻结。本脚本只产出一份对照报告（data/v2.1-errata.json），
是否采纳由人决定；采纳走 `wb regrade <run_id> --mode recompute`（会自动归档旧分、可回滚）。

用法：
  python scripts/errata_v2_1.py --data bench-data                      # 全量扫描
  python scripts/errata_v2_1.py --data bench-data --tasks V01 V02      # 只看出题
  python scripts/errata_v2_1.py --data bench-data --runs V01-15164a12  # 指定运行
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from benchlib import runs as runlib  # noqa: E402
from benchlib.common import bench_config, load_json, load_rubric  # noqa: E402
from benchlib.scoring import LEGACY_SCORER_VERSION, SCORER_VERSION  # noqa: E402

REASONS = {
    "tier0-cap-leak": "Tier0 封顶只作用于 total/dims，tiers/editions/modules 未封顶（单次评分内部自相矛盾）",
    "contact-na": "关键接触项找不到命名部件时按 0 分计，rubric 要求记 N/A（不计入分母）",
    "pending-coverage": "待评项不进分母但未披露覆盖率，导致不同覆盖率的分数被并排比较",
}


def _tier0_leak(sc: dict) -> bool:
    """旧口径下 tiers/editions/modules 是否超过 total（即封顶漏了这些派生分）。"""
    if not sc.get("tier0_fail"):
        return False
    totals = sc.get("total") or 0
    vals = [v for v in (sc.get("tiers") or {}).values() if isinstance(v, (int, float))]
    vals += [v for v in (sc.get("editions") or {}).values() if isinstance(v, (int, float))]
    vals += [m.get("score") for m in (sc.get("modules") or {}).values()
             if isinstance(m, dict) and isinstance(m.get("score"), (int, float))]
    return any(v > totals + 1e-9 for v in vals)


def _contact_issue(sc: dict, metrics: dict) -> bool:
    """接触项存在“找不到命名部件”却被计分的情况。"""
    found = (metrics.get("values") or {}).get("rig.contacts_found_ratio")
    if found is None or found >= 1.0:
        return False
    for it in sc.get("items") or []:
        if it.get("module") == "contact" and it.get("status") == "scored":
            return True
    return False


def mine(data: Path, tasks: list[str] | None, only_runs: list[str] | None) -> list[dict]:
    """挑出受 v2.1 口径影响的运行（只看旧评分结果，不重算）。"""
    out = []
    for meta in runlib.all_meta(data):
        rid = meta["run_id"]
        if only_runs and rid not in only_runs:
            continue
        if tasks and meta.get("task") not in tasks:
            continue
        rd = Path(meta["_dir"])
        sc = load_json(rd / "score.json")
        if not isinstance(sc, dict) or "total" not in sc:
            continue
        metrics = load_json(rd / "metrics.json", {}) or {}
        reasons = []
        if _tier0_leak(sc):
            reasons.append("tier0-cap-leak")
        if _contact_issue(sc, metrics):
            reasons.append("contact-na")
        pend = len(sc.get("pending") or [])
        if pend and "pending_weight_ratio" not in sc:
            reasons.append("pending-coverage")
        if reasons:
            out.append({"run_id": rid, "task": meta.get("task"), "variant": meta.get("variant"),
                        "model": meta.get("model"), "harness": meta.get("harness"),
                        "run_index": meta.get("run_index"), "reasons": reasons,
                        "scorer_version": sc.get("scorer_version") or LEGACY_SCORER_VERSION,
                        "original": {
                            "total": sc.get("total"), "gate_pass": sc.get("gate_pass"),
                            "tier0_pass": sc.get("tier0_pass"),
                            "tier0_fail": [g.get("id") for g in (sc.get("tier0_fail") or [])],
                            "dims": sc.get("dims"), "tiers": sc.get("tiers"),
                            "editions": sc.get("editions"),
                            "modules": {k: (v or {}).get("score") if isinstance(v, dict) else v
                                        for k, v in (sc.get("modules") or {}).items()},
                            "pending": pend,
                        }})
    return out


def recalculate(data: Path, targets: list[dict]) -> None:
    """在临时副本里用 v2.1 重算，把 corrected 填进 targets。原目录只读。"""
    for rec in targets:
        src = data / "runs" / rec["run_id"]
        with tempfile.TemporaryDirectory(prefix="errata-v21-") as tmp:
            dst = Path(tmp) / "run"
            shutil.copytree(src, dst, ignore=shutil.ignore_patterns(
                "node_modules", ".git", "__pycache__", "_grading", "scores"))
            try:
                sc = runlib.rescore(dst, persist=False)
            except Exception as e:  # noqa: BLE001
                rec["corrected"] = {"error": f"{type(e).__name__}: {e}"}
                continue
            rec["corrected"] = {
                "total": sc.get("total"), "gate_pass": sc.get("gate_pass"),
                "tier0_pass": sc.get("tier0_pass"),
                "tier0_fail": [g.get("id") for g in (sc.get("tier0_fail") or [])],
                "dims": sc.get("dims"), "tiers": sc.get("tiers"),
                "editions": sc.get("editions"),
                "modules": {k: (v or {}).get("score") if isinstance(v, dict) else v
                            for k, v in (sc.get("modules") or {}).items()},
                "raw_total": sc.get("raw_total"), "capped": sc.get("capped"),
                "pending": len(sc.get("pending") or []),
                "pending_weight_ratio": sc.get("pending_weight_ratio"),
                "scorer_version": sc.get("scorer_version"),
            }
            delta = None
            if isinstance(sc.get("total"), (int, float)) and isinstance(rec["original"]["total"], (int, float)):
                delta = round(sc["total"] - rec["original"]["total"], 2)
            rec["total_delta"] = delta


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="bench-data")
    ap.add_argument("--out", default="data/v2.1-errata.json")
    ap.add_argument("--tasks", nargs="*")
    ap.add_argument("--runs", nargs="*")
    ap.add_argument("--no-recalc", action="store_true", help="只挑受影响运行，不做重算")
    a = ap.parse_args()

    data = Path(a.data).resolve()
    targets = mine(data, a.tasks, a.runs)
    if not targets:
        print("没有受 v2.1 口径影响的运行")
        return 0

    if not a.no_recalc:
        recalculate(data, targets)

    by_reason: dict[str, int] = {}
    for t in targets:
        for r in t["reasons"]:
            by_reason[r] = by_reason.get(r, 0) + 1
    changed = [t for t in targets if (t.get("total_delta") or 0) != 0]
    tier0 = [t for t in targets if "tier0-cap-leak" in t["reasons"]]

    payload = {
        "version": "v2.1-errata",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "scorer_version": SCORER_VERSION,
        "baseline_scorer": LEGACY_SCORER_VERSION,
        "note": ("历史分保持冻结，未写入任何 score.json。本报告只在临时副本里用 v2.1 口径重算，"
                 "供人工审阅。采纳方式：wb regrade <run_id> --mode recompute（会自动归档旧分、可回滚）。"),
        "summary": {
            "affected": len(targets),
            "total_would_change": len(changed),
            "tier0_derived_scores_inconsistent": len(tier0),
            "by_reason": by_reason,
        },
        "runs": targets,
    }
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"受影响运行 {len(targets)} 个（其中总分会被改写 {len(changed)} 个）")
    for r, n in sorted(by_reason.items(), key=lambda kv: -kv[1]):
        print(f"  {r}: {n}  — {REASONS.get(r, '')}")
    print(f"\n写入 {out}")
    print("未改动 bench-data 中任何文件。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
