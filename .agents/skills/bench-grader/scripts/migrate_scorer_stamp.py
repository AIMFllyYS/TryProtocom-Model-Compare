#!/usr/bin/env python3
"""给存量运行盖"评分器版本"章：只写版本字段，绝不重算、绝不改分。

为什么要盖章：v2.1 修正了 Tier0 封顶（tiers/editions/modules 漏封）、接触项记 N/A、
待评覆盖率披露、失败归因。这些只对**新评分**生效。历史 score.json 是旧版评分器算出来的，
必须能一眼看出差别，否则榜单会把两套口径混在一起。

确保安全的两条：
  1. 只补字段：scorer_version / rubric_hash / computed_at（缺失时），以及 v2.1 字段的
     **旧版等价物**（raw_* 用当时的实际值回填，capped=False）。已有的值一律不覆盖。
  2. 不重算、不碰 metrics。改写前后 total/dims/tiers/editions/items 的哈希必须完全一致。

用法：
  python scripts/migrate_scorer_stamp.py --data bench-data            # 预览（默认 dry-run）
  python scripts/migrate_scorer_stamp.py --data bench-data --apply    # 实际写入
  python scripts/migrate_scorer_stamp.py --data bench-data --apply --force-legacy   # 连已有版本号也重盖
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from benchlib.common import dump_json, load_json, load_rubric  # noqa: E402
from benchlib.runs import all_meta  # noqa: E402
from benchlib.scoring import LEGACY_SCORER_VERSION, rubric_fingerprint  # noqa: E402

# 决定分数的字段：盖章前后必须完全一致
GRADE_KEYS = ("total", "dims", "tiers", "editions", "gate_pass", "gate_fail",
              "tier0_pass", "tier0_fail", "passed", "complete", "na_ratio", "pending", "items")


def grade_hash(sc: dict) -> str:
    core = {k: sc.get(k) for k in GRADE_KEYS}
    core["modules"] = {k: (v or {}).get("score") if isinstance(v, dict) else v
                       for k, v in (sc.get("modules") or {}).items()}
    blob = json.dumps(core, ensure_ascii=False, sort_keys=True, default=str)
    return hashlib.sha1(blob.encode("utf-8")).hexdigest()[:16]


def stamp_one(rd: Path, force_legacy: bool) -> tuple[bool, str, str | None]:
    """返回 (是否改动, 原因, 版本)。"""
    sp = rd / "score.json"
    if not sp.exists():
        return False, "没有 score.json", None
    try:
        sc = json.loads(sp.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError) as e:
        return False, f"读不了 score.json：{e}", None

    before_hash = grade_hash(sc)
    changed = False

    # 1) 版本字段：默认只补缺失的；--force-legacy 时把有版本号的也统一盖成 legacy
    if "scorer_version" not in sc or (force_legacy and sc.get("scorer_version") is None):
        sc["scorer_version"] = LEGACY_SCORER_VERSION
        changed = True
    elif force_legacy and sc.get("scorer_version") != LEGACY_SCORER_VERSION:
        sc["scorer_version"] = LEGACY_SCORER_VERSION
        changed = True
    version = sc.get("scorer_version")

    # 2) rubric 指纹：历史 rubric 可能已经被改过，无法还原当时那份，所以只记录当前值并标明未知
    if "rubric_hash" not in sc:
        try:
            sc["rubric_hash"] = rubric_fingerprint(load_rubric(load_json(rd / "meta.json")["task"]))
        except Exception:  # noqa: BLE001
            sc["rubric_hash"] = None
        sc["rubric_hash_current_only"] = True
        changed = True

    # 3) v2.1 字段的旧版等价物：用当时的实际值回填，保证读取方不必到处判空
    defaults = {
        "raw_total": sc.get("total"),
        "raw_dims": sc.get("dims"),
        "raw_tiers": sc.get("tiers"),
        "raw_editions": sc.get("editions"),
        "raw_modules": sc.get("modules"),
        # 旧版评分器只封 total/dims，其余派生分没被封 —— 这正是 v2.1 要修的，
        # 但历史分的"事实"就是 capped 标签只对 total 成立，所以记 capped_core_only。
        "capped": bool(sc.get("tier0_fail")),
        "cap_value": None,
        "capped_core_only": bool(sc.get("tier0_fail")),
    }
    for k, v in defaults.items():
        if k not in sc:
            sc[k] = v
            changed = True

    # 4) 待评覆盖率：旧版没记，用 items 现算（纯展示字段，不影响分数）
    if "pending_weight_ratio" not in sc:
        items = sc.get("items") or []
        total_w = sum(float(i.get("weight") or 0) for i in items)
        pend_w = sum(float(i.get("weight") or 0) for i in items if i.get("status") == "pending")
        sc["pending_weight_ratio"] = round(pend_w / total_w, 4) if total_w else 0.0
        sc["scored_weight_ratio"] = round(
            sum(float(i.get("weight") or 0) for i in items
                if i.get("status") in ("scored", "missing")) / total_w, 4) if total_w else 0.0
        sc["incomplete"] = None  # 旧版没有这个判定，留空而不是事后追认
        changed = True

    if not changed:
        return False, "已盖章", version

    after_hash = grade_hash(sc)
    if after_hash != before_hash:
        return False, "!! 分数哈希变化，拒绝写入", version

    dump_json(sp, sc)
    return True, "已盖章", version


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="bench-data")
    ap.add_argument("--apply", action="store_true", help="实际写入（默认只预览）")
    ap.add_argument("--force-legacy", action="store_true", help="把已有 scorer_version 的也统一盖成 legacy-1")
    a = ap.parse_args()

    data = Path(a.data).resolve()
    metas = all_meta(data)
    stats = {"stamped": 0, "skipped": 0, "refused": 0, "missing": 0}
    versions: dict[str, int] = {}
    refused: list[str] = []

    for m in metas:
        rd = Path(m["_dir"])
        if not a.apply:
            sp = rd / "score.json"
            if not sp.exists():
                stats["missing"] += 1
                continue
            sc = load_json(sp, {}) or {}
            v = sc.get("scorer_version") or LEGACY_SCORER_VERSION
            versions[v] = versions.get(v, 0) + 1
            stats["stamped" if "scorer_version" not in sc else "skipped"] += 1
            continue
        ok, why, v = stamp_one(rd, a.force_legacy)
        if why.startswith("!!"):
            stats["refused"] += 1
            refused.append(f"{rd.name}: {why}")
            continue
        if why == "没有 score.json":
            stats["missing"] += 1
            continue
        stats["stamped" if ok else "skipped"] += 1
        versions[v or "?"] = versions.get(v or "?", 0) + 1

    mode = "APPLY" if a.apply else "DRY-RUN"
    print(f"[{mode}] 运行 {len(metas)} 个")
    print(f"  盖章 {stats['stamped']} · 已盖过 {stats['skipped']} · 无分数 {stats['missing']} · 拒绝 {stats['refused']}")
    for v, n in sorted(versions.items(), key=lambda kv: -kv[1]):
        print(f"  scorer_version={v}: {n}")
    for r in refused[:10]:
        print(f"  !! {r}")
    if not a.apply:
        print("\n这是预览。加 --apply 才会写入。")
    return 1 if stats["refused"] else 0


if __name__ == "__main__":
    sys.exit(main())
