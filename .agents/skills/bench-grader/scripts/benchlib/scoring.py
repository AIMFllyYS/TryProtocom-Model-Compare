"""评分引擎：指标 → 检查项得分 → 单次运行的维度分与总分。

检查项得分 s ∈ [0, 1]；状态：
  scored   已评分
  na       评测环境原因无法检查（不计入分母，计入 N/A 占比）
  missing  被测产出缺失导致指标不存在（按 0 分计）
  pending  人工 / agent 项尚未评分（不计入分母，报告标注“未完成”）
"""
from __future__ import annotations

import math
from pathlib import Path

from .common import Metrics, bench_config, load_json

TIER_WEIGHT = {"basic": 1, "advanced": 2, "excellent": 3, "clean": 1}
TIER_LABEL = {"basic": "基础", "advanced": "进阶", "excellent": "卓越", "clean": "扣分项"}

# value_expr 的 eval 白名单（__builtins__ 为空，只暴露这些安全函数）。
EXPR_ENV = {"min": min, "max": max, "abs": abs, "len": len, "sum": sum, "all": all, "any": any,
            "round": round, "bool": bool, "int": int, "float": float}
# _value 会把指标缺失导致的异常归为 na/missing；其余异常（如白名单外的名字）属于 rubric 写法错误，不应被吞掉。
EXPR_OK_ERRORS = (KeyError, TypeError, ZeroDivisionError, ValueError)


def _clamp(x: float) -> float:
    return max(0.0, min(1.0, x))


def apply_rule(rule: dict, v) -> float:
    t = rule.get("type", "bool")
    if t == "bool":
        return 1.0 if bool(v) == rule.get("expect", True) else 0.0
    if t == "eq":
        return 1.0 if v == rule["value"] else 0.0
    if v is None:
        return 0.0
    v = float(v)
    if t == "ratio":
        return _clamp(v)
    if t == "min":
        lo = rule["min"]
        if v >= lo:
            return 1.0
        z = rule.get("zero")
        return _clamp((v - z) / (lo - z)) if z is not None and lo != z else 0.0
    if t == "max":
        hi = rule["max"]
        if v <= hi:
            return 1.0
        z = rule.get("zero")
        return _clamp((z - v) / (z - hi)) if z is not None and z != hi else 0.0
    if t == "linear":
        bad, good = float(rule["bad"]), float(rule["good"])
        if rule.get("log"):
            v, bad, good = math.log10(max(v, 1e-9)), math.log10(max(bad, 1e-9)), math.log10(max(good, 1e-9))
        return _clamp((v - bad) / (good - bad)) if good != bad else 0.0
    if t == "band":
        lo, hi, tol = rule["lo"], rule["hi"], rule["tol"]
        if lo <= v <= hi:
            return 1.0
        d = lo - v if v < lo else v - hi
        return _clamp(1 - d / tol)
    raise ValueError(f"unknown rule type {t}")


def _value(item: dict, metrics: Metrics):
    """返回 (value, status)。支持 metric（单个指标）与 value_expr（多指标组合表达式）。"""
    vals = metrics.values
    if "value_expr" in item:
        try:
            v = eval(item["value_expr"], {"__builtins__": {}}, {**EXPR_ENV, "v": vals})
            return v, "scored"
        except EXPR_OK_ERRORS:
            na = next((metrics.is_na(k) for k in _expr_keys(item["value_expr"]) if metrics.is_na(k)), None)
            return None, "na" if na else "missing"
    key = item["metric"]
    if key in vals and vals[key] is not None:
        return vals[key], "scored"
    if metrics.is_na(key):
        return None, "na"
    return None, "missing"


def _expr_keys(expr: str) -> list[str]:
    import re
    return re.findall(r"v\[['\"]([^'\"]+)['\"]\]", expr)


def item_weight(item: dict) -> float:
    return float(item.get("weight", TIER_WEIGHT.get(item.get("tier", "basic"), 1)))


def score_run(rubric: dict, metrics: Metrics, manual: dict, variant: str | None = None, *,
              frozen_auto: dict | None = None, frozen_head: dict | None = None) -> dict:
    cfg = bench_config()
    vconf = (rubric.get("variants") or {}).get(variant or "", {})
    dims_w = vconf.get("dims", rubric.get("dims", {}))
    items_out, gate_fail = [], []
    for g in rubric.get("gates", []):
        if g.get("variants") and variant not in g["variants"]:
            continue
        v, st = _value(g, metrics)
        if st == "na":
            continue
        s = apply_rule(g.get("rule", {"type": "bool"}), v) if st == "scored" else 0.0
        if s < 1:
            gate_fail.append({"id": g["id"], "desc": g["desc"], "value": v})
    # Tier0（可用性，v2）：页面能加载、不崩溃、非空白、核心交互不抛错……与门槛不同，失败不清零，
    # 而是把该次运行的总分与各维度分封顶到 v2.tier0_cap，同时记 tier0_pass=False（稳定性的“可用率”据此统计）。
    tier0_fail = []
    for g in rubric.get("tier0", []):
        if g.get("variants") and variant not in g["variants"]:
            continue
        v, st = _value(g, metrics)
        if st == "na":
            continue
        s = apply_rule(g.get("rule", {"type": "bool"}), v) if st == "scored" else 0.0
        if s < 1:
            tier0_fail.append({"id": g["id"], "desc": g["desc"], "value": v})
    has_tier0 = bool(rubric.get("tier0"))
    for it in rubric.get("items", []):
        if it.get("variants") and variant not in it["variants"]:
            continue
        rec = {"id": it["id"], "dim": it["dim"], "tier": it.get("tier", "basic"), "method": it.get("method", "auto"),
               "weight": item_weight(it), "desc": it["desc"],
               "edition": it.get("edition", "base"), "module": it.get("module"), "judge": it.get("judge")}
        if rec["method"] in ("human", "agent"):
            ms = manual.get(it["id"])
            if ms is None or ms.get("score") in (None, ""):
                rec.update(status="pending", s=None)
            else:
                sc = float(ms["score"])
                # 人工预览的新档是 0–10（含真零分档）。没有 scale 的旧 0–3（以及全部 Agent 分）仍除以 3。
                if rec["method"] == "human" and ms.get("scale") == "human-10":
                    unit = _clamp(sc / 10.0)
                else:
                    unit = _clamp(sc / 3.0)
                rec.update(status="scored", s=unit, value=sc, by=ms.get("by", rec["method"]), note=ms.get("note", ""))
                if ms.get("scale"):
                    rec["scale"] = ms.get("scale")
        else:
            v, st = _value(it, metrics)
            rec["value"] = v
            if st == "scored":
                rec.update(status="scored", s=round(apply_rule(it["rule"], v), 4))
            elif st == "na":
                rec.update(status="na", s=None, na_reason=metrics.is_na(it.get("metric", "")) or "")
            else:
                rec.update(status="missing", s=0.0)
        items_out.append(rec)

    # 人工改分时保住已经落盘的自动项和门槛/可用性结论，避免一次点选把探针口径整份重算。
    if frozen_auto:
        items_out = [frozen_auto[r["id"]] if r.get("method") == "auto" and r["id"] in frozen_auto else r for r in items_out]
    if frozen_head is not None:
        gate_fail = list(frozen_head.get("gate_fail") or [])
        if frozen_head.get("tier0_pass") is None:
            tier0_fail = []
            has_tier0 = False
        else:
            tier0_fail = list(frozen_head.get("tier0_fail") or [])
            has_tier0 = True

    gate_pass = not gate_fail
    counted = [r for r in items_out if r["status"] in ("scored", "missing")]
    dims = {}
    for d in dims_w:
        rs = [r for r in counted if r["dim"] == d]
        w = sum(r["weight"] for r in rs)
        dims[d] = round(100 * sum(r["weight"] * r["s"] for r in rs) / w, 2) if w else None
    wsum = sum(r["weight"] for r in counted)
    total = round(100 * sum(r["weight"] * r["s"] for r in counted) / wsum, 2) if wsum else 0.0
    if not gate_pass:
        dims = {d: 0.0 for d in dims}
        total = 0.0
    elif tier0_fail:
        cap = float((cfg.get("v2") or {}).get("tier0_cap", 40))
        dims = {d: (min(v, cap) if v is not None else None) for d, v in dims.items()}
        total = min(total, cap)
    # 版次（基础 / 细节）与细节模块的得分，只作展示与分析，不改变总分公式
    editions, modules = {}, {}
    for ed in sorted({r["edition"] for r in counted}):
        rs = [r for r in counted if r["edition"] == ed]
        w = sum(r["weight"] for r in rs)
        editions[ed] = round(100 * sum(r["weight"] * r["s"] for r in rs) / w, 1) if w else None
    for mod in sorted({r["module"] for r in counted if r["module"]}):
        rs = [r for r in counted if r["module"] == mod]
        w = sum(r["weight"] for r in rs)
        modules[mod] = {"score": round(100 * sum(r["weight"] * r["s"] for r in rs) / w, 1) if w else None, "items": [r["id"] for r in rs]}
    all_w = sum(r["weight"] for r in items_out)
    na_w = sum(r["weight"] for r in items_out if r["status"] == "na")
    pend = [r["id"] for r in items_out if r["status"] == "pending"]
    tiers = {}
    for t in TIER_WEIGHT:
        rs = [r for r in counted if r["tier"] == t]
        w = sum(r["weight"] for r in rs)
        tiers[t] = round(100 * sum(r["weight"] * r["s"] for r in rs) / w, 1) if w else None
    return {
        "gate_pass": gate_pass, "gate_fail": gate_fail, "total": total, "dims": dims, "dim_weights": dims_w,
        "tiers": tiers, "items": items_out, "na_ratio": round(na_w / all_w, 3) if all_w else 0,
        "low_confidence": (na_w / all_w if all_w else 0) > cfg.get("low_confidence_na_ratio", 0.2),
        "pending": pend, "complete": not pend,
        "passed": gate_pass and not tier0_fail and total >= cfg.get("pass_threshold", 60),
        "tier0_pass": (not tier0_fail) if has_tier0 else None, "tier0_fail": tier0_fail,
        "editions": editions, "modules": modules,
    }


def load_manual(run_dir: Path) -> dict:
    return load_json(run_dir / "manual_scores.json", {}) or {}
