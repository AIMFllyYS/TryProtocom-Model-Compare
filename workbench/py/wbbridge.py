#!/usr/bin/env python3
"""bench-workbench ↔ bench-grader 桥接脚本。

工作台服务端（Node）通过本脚本调用 bench-grader 的 Python 实现，保证规范、评分、用量解析与 skill 完全一致。
所有命令向 stdout 输出一行 JSON：{"ok": true, "data": ...} 或 {"ok": false, "error": "..."}。

  python wbbridge.py spec                                   # 规范数据（= build-spec 使用的数据）+ 完整配置 + 单价表
  python wbbridge.py snapshot --data <bench-data>           # 全部运行：meta、重新计分后的 score、用量、人工分、产物、别名
  python wbbridge.py rescore  --data <bench-data> --run <id>
  python wbbridge.py set-manual --data <bench-data> --run <id> --item <item_id> --score <0-3|0-10|""> [--scale human-10] [--note ..] [--by human|agent]
  python wbbridge.py probe-page --url <url> [--viewport 1440x900] [--wait 2500] [--shot out.png] [--mobile]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
GRADER = Path(os.environ.get("WB_GRADER_DIR") or HERE.parents[1] / "skills" / "bench-grader")
sys.path.insert(0, str(GRADER / "scripts"))


def _write_stdout(s: str) -> None:
    """写 stdout，任何编码问题都降级处理：桥接的输出是服务端的唯一结果通道，不能在这里抛异常。"""
    try:
        sys.stdout.write(s)
        sys.stdout.flush()
    except UnicodeEncodeError:
        # 兜底：stdout 的编码器仍然拒绝某些字符（例如被替换成只认 GBK 的流）时，
        # 用替换字符写出。宁可个别字符显示成 ?，也不能让整条 JSON 结果丢失。
        enc = getattr(sys.stdout, "encoding", None) or "ascii"
        sys.stdout.write(s.encode(enc, "replace").decode(enc, "replace"))
        sys.stdout.flush()


def out(data=None, error: str | None = None) -> None:
    payload = {"ok": error is None, "data": data} if error is None else {"ok": False, "error": error}
    # 生产环境由 PY_ENV() 设 PYTHONIOENCODING=utf-8，但直接跑脚本时可能是 GBK 控制台
    # （历史上 'gbk' codec 无法编码 '\u2212' 导致桥接崩掉、服务端报“无输出”）。
    # 服务端始终按 utf-8 解码 stdout，这里强制成 utf-8 + replace，保证一定能写出结果。
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001  stdout 可能被替换成没有 reconfigure 的对象
        pass
    # 评分代码内部可能 print；用标记行分隔，服务端只解析标记之后的 JSON
    _write_stdout("\n@@WB@@" + json.dumps(payload, ensure_ascii=False, default=str))


def _clean(v):
    """JSON 不支持 inf/nan：统一转为字符串标记，前端按 'inf' 处理。"""
    import math
    if isinstance(v, float):
        if math.isinf(v):
            return "inf"
        if math.isnan(v):
            return None
        return v
    if isinstance(v, dict):
        return {k: _clean(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_clean(x) for x in v]
    return v


def cmd_spec(a):
    from benchlib import spec
    from benchlib.common import CONFIG_DIR, bench_config, load_yaml
    data = spec.collect()
    data["config_full"] = bench_config()
    try:
        data["prices"] = load_yaml(CONFIG_DIR / "prices.yaml") or {}
    except Exception:  # noqa: BLE001
        data["prices"] = {}
    # 每题的素材是否已生成（T03/T04 的 wav 需先运行 build_materials.py）
    from benchlib.common import task_dirs
    mats = {}
    for tid, d in task_dirs().items():
        md = d / "materials"
        files = sorted(p.relative_to(md).as_posix() for p in md.rglob("*") if p.is_file()) if md.exists() else []
        missing = []
        for m in (spec.load_rubric(tid).get("materials") or []):
            if not (isinstance(m, str) and m.startswith("materials/")):
                continue
            m = m.split("（")[0].split("(")[0].strip()
            if "*" in m:
                if not list(d.glob(m)):
                    missing.append(m)
            elif not (d / m).exists():
                missing.append(m)
        mats[tid] = {"dir": str(d), "files": files, "missing": missing}
    data["materials_state"] = mats
    out(_clean(data))


def _run_record(rd: Path, root: Path, persist: bool = False, preserve_auto: bool = False) -> dict:
    """读取一次运行的完整记录。

    persist=False（默认）时**绝不写盘**：snapshot / rescore 是只读路径，
    以前它们会通过 rescore() 静默重写 score.json，改一次评分器就把全部历史分改一遍。
    已有 score.json 时直接读文件，不重算 —— 历史分是当时那版评分器算出来的。
    """
    from benchlib.common import bench_config, dump_json, load_json
    from benchlib.runs import rescore
    from benchlib.usage import resolve_usage
    meta = load_json(rd / "meta.json") or {}
    graded = (rd / "metrics.json").exists()
    sc = None
    if graded:
        stored = load_json(rd / "score.json")
        if isinstance(stored, dict) and "total" in stored and not persist:
            sc = stored
        else:
            sc = rescore(rd, persist=persist, mode="manual" if preserve_auto else "recompute", preserve_auto=preserve_auto)
    try:
        usage = resolve_usage(meta, bench_config())
    except Exception as e:  # noqa: BLE001
        usage = {"source": "error", "missing": ["wall_min", "cost_usd"], "error": str(e)}
    else:
        # 把解析结果回写 meta.json（原子写，与 review.usage_needed 的做法一致），让用量不再只活在
        # 本次进程的内存里：usage/usage-needed 这类后续步骤可以直接读它，不必为每次快照重算全部运行。
        # 只读路径（persist=False）不回写：snapshot 遍历全部运行时不应该改动任何历史文件。
        if persist and usage != meta.get("usage_resolved"):
            try:
                meta["usage_resolved"] = usage
                dump_json(rd / "meta.json", meta)
            except Exception:  # noqa: BLE001
                pass
    metrics = load_json(rd / "metrics.json", {}) or {}
    arts = {}
    for k, p in (metrics.get("artifacts") or {}).items():
        if isinstance(p, str):
            pp = Path(p)
            try:
                arts[k] = pp.resolve().relative_to(root).as_posix()
            except ValueError:
                arts[k] = str(pp)
    return {
        "run_id": meta.get("run_id", rd.name), "meta": {k: v for k, v in meta.items() if k != "usage_resolved"},
        "score": sc if graded else None, "usage": usage, "manual": load_json(rd / "manual_scores.json", {}) or {},
        "artifacts": arts, "notes": metrics.get("notes", []), "na": metrics.get("na", {}),
        "graded": graded, "dir": rd.resolve().relative_to(root).as_posix() if str(rd.resolve()).startswith(str(root)) else str(rd),
        "has_final_message": (rd / "final_message.md").exists(),
    }


def cmd_snapshot(a):
    from benchlib.runs import alias_map, runs_dir
    data = Path(a.data)
    root = Path(a.root).resolve() if a.root else data.resolve().parent
    rows = []
    rdir = runs_dir(data)
    if rdir.exists():
        for d in sorted(rdir.iterdir()):
            if (d / "meta.json").exists():
                try:
                    rows.append(_run_record(d, root))
                except Exception as e:  # noqa: BLE001
                    rows.append({"run_id": d.name, "error": f"{type(e).__name__}: {e}"})
    aliases = alias_map(data) if rows else {}
    for r in rows:
        r["alias"] = aliases.get(r["run_id"])
    out(_clean({"runs": rows, "at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}))


def cmd_rescore(a):
    data = Path(a.data)
    rd = data / "runs" / a.run
    root = Path(a.root).resolve() if a.root else data.resolve().parent
    out(_clean(_run_record(rd, root)))


def cmd_set_manual(a):
    from benchlib.agent_accept import keep_agent_score
    from benchlib.common import dump_json, load_json, file_lock, load_rubric
    data = Path(a.data)
    rd = data / "runs" / a.run
    if not (rd / "meta.json").exists():
        return out(error=f"运行不存在：{a.run}")
    with file_lock(rd / '.manual-scores.lock'):
        ms = load_json(rd / "manual_scores.json", {}) or {}
        if a.score in (None, ""):
            ms.pop(a.item, None)
        else:
            by = a.by or "human"
            scale = (getattr(a, "scale", None) or "").strip()
            prev = ms.get(a.item) if isinstance(ms.get(a.item), dict) else None
            note = a.note or ""
            at = time.strftime("%Y-%m-%dT%H:%M:%S%z")
            if scale == "human-10":
                meta = load_json(rd / "meta.json") or {}
                rubric = load_rubric(meta.get("task") or "")
                item = next((x for x in rubric.get("items", []) if x.get("id") == a.item), None)
                if by != "human" or not item or item.get("method") != "human":
                    return out(error="0–10 档只用于人工项")
                try:
                    raw = float(a.score)
                except ValueError:
                    return out(error=f"分数无法解析：{a.score}")
                if raw != int(raw) or not (0 <= int(raw) <= 10):
                    return out(error="人工 0–10 档只接受 0 到 10 的整数")
                entry = {"score": float(int(raw)), "note": note, "by": by, "at": at, "scale": "human-10"}
                if prev and prev.get("scale") == "human-10" and prev.get("legacy_score") not in (None, ""):
                    entry["legacy_score"] = prev.get("legacy_score")
                elif prev and prev.get("scale") != "human-10" and prev.get("score") not in (None, ""):
                    entry["legacy_score"] = prev.get("score")
                ms[a.item] = keep_agent_score(prev, entry)
            else:
                try:
                    s = max(0.0, min(3.0, float(a.score)))
                except ValueError:
                    return out(error=f"分数无法解析：{a.score}")
                ms[a.item] = keep_agent_score(prev, {"score": s, "note": note, "by": by, "at": at})
        dump_json(rd / "manual_scores.json", ms)
        root = Path(a.root).resolve() if a.root else data.resolve().parent
        # 人工/Agent 打分要落盘，但自动项沿用已归档的探针分，不因点选整份重算。
        out(_clean(_run_record(rd, root, persist=True, preserve_auto=True)))


def cmd_reset_agent_scores(a):
    """让外部 Agent 复审前，清掉该运行的 agent 项分数（保留人工分与人工覆盖记录）。

    只移除 by == "agent" 的条目；by == "human" 的一律保留，带 agent_score 的历史值也不动。
    旧值整份写进 manual_scores.history.json，可追溯。
    """
    from benchlib.common import dump_json, load_json, file_lock
    data = Path(a.data)
    rd = data / "runs" / a.run
    if not (rd / "meta.json").exists():
        return out(error=f"运行不存在：{a.run}")
    removed, kept = [], []
    with file_lock(rd / '.manual-scores.lock'):
        ms = load_json(rd / "manual_scores.json", {}) or {}
        if ms:
            hist_path = rd / "manual_scores.history.json"
            hist = load_json(hist_path, {}) or {}
            entries = hist.get("entries") or []
            entries.append({"at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "reason": "reset-agent-scores",
                            "scores": {k: v for k, v in ms.items() if (v or {}).get("by") == "agent"}})
            dump_json(hist_path, {"entries": entries})
        for iid, v in list(ms.items()):
            if (v or {}).get("by") == "agent":
                removed.append(iid)
                ms.pop(iid, None)
            else:
                kept.append(iid)
        dump_json(rd / "manual_scores.json", ms)
        root = Path(a.root).resolve() if a.root else data.resolve().parent
        rec = _run_record(rd, root, persist=True)
    out(_clean({"run_id": a.run, "removed": sorted(removed), "kept": sorted(kept),
                "pending": len((rec.get("score") or {}).get("pending") or []),
                "score": rec.get("score")}))


def cmd_score_history(a):
    """列出一个运行的评分历史（scores/index.json），以及当前生效版本。"""
    from benchlib.common import load_json
    data = Path(a.data)
    rd = data / "runs" / a.run
    if not (rd / "meta.json").exists():
        return out(error=f"运行不存在：{a.run}")
    idx = load_json(rd / "scores" / "index.json", {}) or {}
    cur = load_json(rd / "score.json", {}) or {}
    out(_clean({"run_id": a.run, "current": {
        "total": cur.get("total"), "computed_at": cur.get("computed_at"),
        "scorer_version": cur.get("scorer_version"), "mode": cur.get("computed_mode"),
        "capped": cur.get("capped"), "raw_total": cur.get("raw_total"),
    }, "archives": idx.get("entries") or []}))


def cmd_restore_score(a):
    """把 scores/<file> 恢复成当前 score.json（当前版本先归档，保证可反悔）。"""
    import shutil
    from benchlib.common import load_json
    from benchlib.runs import archive_score
    data = Path(a.data)
    rd = data / "runs" / a.run
    src = rd / "scores" / a.file
    if not src.exists():
        return out(error=f"找不到归档：{a.file}")
    archive_score(rd, "before-restore")
    shutil.copyfile(src, rd / "score.json")
    root = Path(a.root).resolve() if a.root else data.resolve().parent
    out(_clean(_run_record(rd, root)))


def cmd_probe_page(a):
    """无头 Chromium 打开页面，收集 console / 页面异常 / 失败请求，并截图。供 CLI 与 Agent 读取“F12 报错”。"""
    try:
        from benchlib.probes.jslib import browser_session
    except Exception as e:  # noqa: BLE001
        return out(error=f"无法加载 playwright：{e}")
    w, h = (int(x) for x in (a.viewport or "1440x900").lower().split("x"))
    logs, failed, errors = [], [], []
    t0 = time.time()
    with browser_session() as b:
        ctx = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=a.dpr or 1,
                            is_mobile=bool(a.mobile), has_touch=bool(a.mobile),
                            user_agent=("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" if a.mobile else None))
        page = ctx.new_page()
        page.on("console", lambda m: logs.append({"level": m.type, "text": m.text, "url": (m.location or {}).get("url"), "line": (m.location or {}).get("lineNumber")}))
        page.on("pageerror", lambda e: errors.append({"level": "error", "text": str(e)}))
        page.on("requestfailed", lambda r: failed.append({"url": r.url, "method": r.method, "error": (r.failure or "")}))
        statuses = []
        page.on("response", lambda r: statuses.append({"url": r.url, "status": r.status}) if r.status >= 400 else None)
        load_ok, load_err = True, None
        try:
            page.goto(a.url, wait_until="load", timeout=int(a.timeout or 45000))
        except Exception as e:  # noqa: BLE001
            load_ok, load_err = False, str(e)[:500]
        page.wait_for_timeout(int(a.wait or 2500))
        title = ""
        try:
            title = page.title()
        except Exception:  # noqa: BLE001
            pass
        shot = None
        if a.shot:
            Path(a.shot).parent.mkdir(parents=True, exist_ok=True)
            try:
                page.screenshot(path=a.shot, full_page=bool(a.full))
                shot = a.shot
            except Exception as e:  # noqa: BLE001
                errors.append({"level": "error", "text": f"截图失败：{e}"})
        ctx.close()
    n_err = sum(1 for l in logs if l["level"] == "error") + len(errors)
    out({"url": a.url, "title": title, "loaded": load_ok, "load_error": load_err, "viewport": [w, h], "mobile": bool(a.mobile),
         "console": logs[-400:], "page_errors": errors, "failed_requests": failed[-200:], "http_errors": statuses[-200:],
         "counts": {"error": n_err, "warning": sum(1 for l in logs if l["level"] == "warning"), "failed_requests": len(failed), "http_errors": len(statuses)},
         "screenshot": shot, "ms": int((time.time() - t0) * 1000)})


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("spec").set_defaults(fn=cmd_spec)
    p = sub.add_parser("snapshot"); p.add_argument("--data", required=True); p.add_argument("--root"); p.set_defaults(fn=cmd_snapshot)
    p = sub.add_parser("rescore"); p.add_argument("--data", required=True); p.add_argument("--root"); p.add_argument("--run", required=True); p.set_defaults(fn=cmd_rescore)
    p = sub.add_parser("set-manual")
    for k in ("--data", "--run", "--item"):
        p.add_argument(k, required=True)
    p.add_argument("--root"); p.add_argument("--score", default=""); p.add_argument("--note", default=""); p.add_argument("--by", default="human"); p.add_argument("--scale", default="")
    p.set_defaults(fn=cmd_set_manual)
    p = sub.add_parser("probe-page")
    p.add_argument("--url", required=True); p.add_argument("--viewport"); p.add_argument("--wait", type=int); p.add_argument("--timeout", type=int)
    p.add_argument("--shot"); p.add_argument("--full", action="store_true"); p.add_argument("--mobile", action="store_true"); p.add_argument("--dpr", type=float)
    p.set_defaults(fn=cmd_probe_page)
    p = sub.add_parser("reset-agent-scores")
    p.add_argument("--data", required=True); p.add_argument("--root"); p.add_argument("--run", required=True)
    p.set_defaults(fn=cmd_reset_agent_scores)
    p = sub.add_parser("score-history")
    p.add_argument("--data", required=True); p.add_argument("--run", required=True)
    p.set_defaults(fn=cmd_score_history)
    p = sub.add_parser("restore-score")
    p.add_argument("--data", required=True); p.add_argument("--root"); p.add_argument("--run", required=True)
    p.add_argument("--file", required=True)
    p.set_defaults(fn=cmd_restore_score)
    a = ap.parse_args()
    try:
        a.fn(a)
    except Exception as e:  # noqa: BLE001
        out(error=f"{type(e).__name__}: {e}\n{traceback.format_exc()[-1500:]}")


if __name__ == "__main__":
    main()
