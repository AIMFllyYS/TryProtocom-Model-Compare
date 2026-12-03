"""浏览器探针：加载、报错、网络请求、帧率、响应式、无障碍、3D 场景、音频、自定义 JS 指标。"""
from __future__ import annotations

import json
import time
from pathlib import Path

from ..common import RunContext
from .jslib import (BrowserUnavailableError, FPS_JS, INIT_SCRIPT, LAST_RENDERER, SCENE_JS, TEXT_LAYOUT_JS,
                    browser_session, distinct_count, goto_with_cdn_retry, page_url, thumb, wrap_async)


_BROWSER_PREFIXES = ("browser.", "scene.", "js.", "seq.", "shots.", "audio.", "mobile.", "a11y.")


def _mark_browser_na(m, reason: str) -> None:
    for pref in _BROWSER_PREFIXES:
        m.mark_na(pref + "*", reason)


def _flatten(prefix: str, val, out: dict) -> None:
    if isinstance(val, dict):
        for k, v in val.items():
            _flatten(f"{prefix}.{k}", v, out)
    elif isinstance(val, (list, tuple)):
        out[prefix] = list(val)
        out[prefix + ".len"] = len(val)
    else:
        out[prefix] = val


def _eval(page, code: str, arg=None, timeout_s=45):
    page.set_default_timeout(timeout_s * 1000)
    fn = wrap_async(code)
    return page.evaluate(fn, arg) if arg is not None else page.evaluate(fn)


def _open(ctxb, url: str, errors: list, requests: list, allowed_hosts: list[str], local_host: str = ""):
    page = ctxb.new_page()
    page.on("console", lambda msg: errors.append(("console", msg.text)) if msg.type == "error" else None)
    page.on("pageerror", lambda exc: errors.append(("pageerror", str(exc))))

    def on_req(req):
        u = req.url
        if u.startswith(("file:", "data:", "blob:", "about:")):
            return
        host = u.split("//", 1)[-1].split("/")[0]
        # 探针自己起的本地静态服务不是“外部请求”，否则会把每个同目录脚本
        # 都记成外链，browser.external_requests 直接失真。
        if local_host and host == local_host:
            return
        requests.append((u, any(host.endswith(h) for h in allowed_hosts)))

    page.on("request", on_req)

    def _reset_attempt(_attempt, _failed):
        errors.clear()
        requests.clear()

    goto_with_cdn_retry(page, url, allowed_hosts, wait_until="load", timeout=60000, retries=2, on_retry=_reset_attempt)
    return page


def browser_probe(ctx: RunContext, opts: dict) -> None:
    m = ctx.metrics
    m.clear_prefixes(_BROWSER_PREFIXES)
    try:
        import playwright  # noqa: F401
    except ImportError:
        _mark_browser_na(m, "未安装 playwright")
        return
    entry = ctx.project_root() / opts.get("entry", "index.html")
    if not entry.exists():
        cands = sorted(ctx.project_root().rglob(Path(opts.get("entry", "index.html")).name))
        cands = [c for c in cands if "node_modules" not in c.parts]
        if not cands:
            m.set("browser.loaded", False)
            return
        entry = cands[0]
    url, url_mode = page_url(ctx.project_root(), entry, opts.get("query", ""))
    local_host = url.split("//", 1)[-1].split("/")[0] if url_mode == "http" else ""
    m.set("browser.url_mode", url_mode)
    allowed = opts.get("allowed_hosts", [])
    art = ctx.work_dir / "screens"
    art.mkdir(exist_ok=True)
    errors, reqs = [], []
    vw, vh = opts.get("viewport", [1920, 1080])
    headless = (ctx.cfg.get("browser") or {}).get("headless", True)
    try:
        with browser_session(headless) as browser:
            _run_browser_session(ctx, opts, m, browser, url, allowed, local_host, art, errors, reqs, vw, vh)
    except BrowserUnavailableError as exc:
        m.clear_prefixes(_BROWSER_PREFIXES)
        reason = f"评测机缺少可用 Chromium 浏览器：{exc}"
        _mark_browser_na(m, reason)
        m.notes.append(reason)
        return
    if "browser.loaded" not in m.values or m.values.get("browser.loaded") is False:
        return
    m.set("browser.console_errors", m.values.get("browser.console_errors", sum(1 for k, _ in errors if k == "console")))
    m.set("browser.page_errors", m.values.get("browser.page_errors", sum(1 for k, _ in errors if k == "pageerror")))
    m.set("browser.errors_total", len(errors))
    m.set("browser.external_requests", sum(1 for _, ok in reqs if not ok))
    m.set("browser.requests_total", len(reqs))
    (ctx.work_dir / "browser_errors.json").write_text(json.dumps(errors[:200], ensure_ascii=False, indent=1), encoding="utf-8")
    (ctx.work_dir / "browser_requests.json").write_text(json.dumps(reqs[:200], ensure_ascii=False, indent=1), encoding="utf-8")


def _run_browser_session(ctx: RunContext, opts: dict, m, browser, url: str, allowed: list[str],
                         local_host: str, art: Path, errors: list, reqs: list, vw: int, vh: int) -> None:
    if True:
        m.set("browser.gl", LAST_RENDERER.get("gl"))
        m.set("browser.gl_renderer", LAST_RENDERER.get("renderer"))
        c = browser.new_context(viewport={"width": vw, "height": vh})
        c.add_init_script(INIT_SCRIPT)
        t_load = time.time()
        try:
            page = _open(c, url, errors, reqs, allowed, local_host)
        except Exception as e:  # noqa: BLE001
            m.set("browser.loaded", False)
            m.notes.append(f"load failed: {e}")
            return
        m.set("browser.loaded", True)
        m.set("browser.load_s", round(time.time() - t_load, 2))

        if opts.get("first_frame"):
            m.set("browser.first_canvas_ms", _first_canvas(page, t_load))
        page.wait_for_timeout(opts.get("wait_ms", 2500))

        hooks = opts.get("hooks", [])
        present = {}
        for h in hooks:
            present[h] = bool(page.evaluate("(p) => { const v = p.split('.').reduce((o,k)=>o==null?undefined:o[k], window); return v !== undefined && v !== null; }", h))
            m.set(f"browser.hook.{h}", present[h])
        if hooks:
            m.set("browser.hooks_ratio", sum(present.values()) / len(hooks))

        for setup in opts.get("before", []):
            try:
                _eval(page, setup)
                page.wait_for_timeout(800)
            except Exception as e:  # noqa: BLE001
                m.notes.append(f"before step failed: {e}")

        if opts.get("fps", True):
            r = page.evaluate(FPS_JS, int(opts.get("fps_ms", 3000)))
            m.set("browser.fps", round(r["fps"], 1))
            m.set("browser.worst_frame_ms", round(r["worst_frame_ms"], 1))
        png = page.screenshot()
        (art / "desktop.png").write_bytes(png)
        m.artifacts["desktop"] = str(art / "desktop.png")
        lay = page.evaluate(TEXT_LAYOUT_JS)
        m.set("browser.text_overlaps", lay["overlaps"])
        m.set("browser.text_offscreen", lay["offscreen"])

        if opts.get("scene"):
            sc = opts["scene"]
            for s in sc.get("setup", []):
                try:
                    _eval(page, s)
                    page.wait_for_timeout(1200)
                except Exception as e:  # noqa: BLE001
                    m.notes.append(f"scene setup failed: {e}")
            # 3D 库常在切到 3D 时才从 CDN 动态加载并建场景：固定等 1.2 秒会在加载稍慢时误判“没有场景”，
            # 所以轮询到场景出现为止（默认最多 15 秒），并记录实际就绪耗时。
            path_js = "(p) => { const v = p.split('.').reduce((o,k)=>o==null?undefined:o[k], window); return !!(v && typeof v.traverse === 'function'); }"
            t_sc, limit = time.time(), float(sc.get("wait_s", 15))
            ready = False
            while time.time() - t_sc < limit:
                try:
                    if page.evaluate(path_js, sc.get("path", "__scene")):
                        ready = True
                        break
                except Exception:  # noqa: BLE001
                    pass
                page.wait_for_timeout(200)
            if ready:
                m.set("scene.ready_s", round(time.time() - t_sc, 2))
                page.wait_for_timeout(600)  # 让首帧渲染完、renderer.info 有数据
            info = page.evaluate(SCENE_JS, {"scene": sc.get("path", "__scene"), "renderer": sc.get("renderer", "__renderer"), "prefixes": sc.get("prefixes", [])})
            if info is None:
                m.set("scene.available", False)
            else:
                m.set("scene.available", True)
                flat = {}
                _flatten("scene", info, flat)
                for k, v in flat.items():
                    m.set(k, v)
                for p in sc.get("prefixes", []):
                    m.values.setdefault(f"scene.named.{p}", 0)
                if sc.get("fps_label"):
                    r = page.evaluate(FPS_JS, 2500)
                    m.set(f"browser.fps_{sc['fps_label']}", round(r["fps"], 1))

        for name, code in (opts.get("js_metrics") or {}).items():
            try:
                val = _eval(page, code)
                flat = {}
                _flatten(f"js.{name}", val, flat)
                for k, v in flat.items():
                    m.set(k, v)
            except Exception as e:  # noqa: BLE001
                m.notes.append(f"js metric {name} failed: {str(e)[:300]}")

        # 主采样也在页面里驻留：很多缺陷只在“2.5D 处于激活状态时跑到某个内部时刻”才出现，
        # 短暂停留抓不到。注意必须**保持 2.5D 激活不变**——实测每 1.5s 切换一次反而 0/4，
        # 因为跨过崩溃窗口的那一帧恰好在 3D 模式下；而持续停 16s 能到 3/4。
        # 契约本来就要求“两种模式都能看”，驻留在 2.5D 是正常评测动作，不是特判。
        dwell_main = int(opts.get("dwell_ms", 0))
        if dwell_main > 0:
            try:
                _eval(page, "() => { if (window.__bench && typeof window.__bench.setMode === 'function') window.__bench.setMode('2.5d'); }")
            except Exception as e:  # noqa: BLE001
                m.notes.append(f"dwell: 切到 2.5D 失败 {str(e)[:120]}")
            page.wait_for_timeout(800)
            stayed = 0
            while stayed < dwell_main and not any(k == "pageerror" for k, _ in errors):
                page.wait_for_timeout(1000)
                stayed += 1000
            m.set("browser.dwell_ms", dwell_main)

        for name, spec in (opts.get("shot_sets") or {}).items():
            thumbs = []
            for i, step in enumerate(spec.get("steps", [])):
                try:
                    _eval(page, step)
                except Exception as e:  # noqa: BLE001
                    m.notes.append(f"shot_set {name} step {i} failed: {str(e)[:200]}")
                    continue
                page.wait_for_timeout(spec.get("wait_ms", 1500))
                b = page.screenshot()
                (art / f"{name}_{i}.png").write_bytes(b)
                thumbs.append(thumb(b))
            m.set(f"shots.{name}.distinct", distinct_count(thumbs) if thumbs else 0)
            m.artifacts[f"shots_{name}"] = str(art / f"{name}_*.png")

        if opts.get("audio", False):
            before = page.evaluate("() => window.__probe")
            m.set("audio.ctx_before_gesture", before["ctxBeforeGesture"])
            sel = opts.get("audio_click")
            try:
                if sel:
                    page.click(sel, timeout=5000)
                else:
                    page.mouse.click(vw * 0.5, vh * 0.5)
            except Exception as e:  # noqa: BLE001
                m.notes.append(f"audio click failed: {e}")
            page.wait_for_timeout(2500)
            after = page.evaluate("() => window.__probe")
            m.set("audio.ctx_created", after["ctxCreated"])
            m.set("audio.nodes", after["nodes"])
            m.set("audio.oscillators", after["osc"])

        for name, steps in (opts.get("sequences") or {}).items():
            val = None
            try:
                for st in steps:
                    if st.get("reload"):
                        page.reload(wait_until="load")
                        page.wait_for_timeout(1500)
                    if st.get("js"):
                        val = _eval(page, st["js"])
                    if st.get("wait"):
                        page.wait_for_timeout(st["wait"])
                flat = {}
                _flatten(f"seq.{name}", val, flat)
                for k, v in flat.items():
                    m.set(k, v)
            except Exception as e:  # noqa: BLE001
                m.notes.append(f"sequence {name} failed: {str(e)[:300]}")

        axe_path = (ctx.cfg.get("external") or {}).get("axe_core_js")
        if opts.get("axe"):
            if axe_path and Path(axe_path).expanduser().exists():
                page.add_script_tag(path=str(Path(axe_path).expanduser()))
                res = page.evaluate("async () => { const r = await axe.run(document, {resultTypes: ['violations']}); return r.violations.map(v => ({id: v.id, impact: v.impact, n: v.nodes.length})); }")
                serious = sum(v["n"] for v in res if v["impact"] in ("serious", "critical"))
                m.set("a11y.serious_nodes", serious)
                m.set("a11y.rules_violated", len(res))
                (ctx.work_dir / "axe.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
            else:
                m.mark_na("a11y.*", "未配置 external.axe_core_js")
        c.close()

        if opts.get("mobile"):
            mc = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
            mc.add_init_script(INIT_SCRIPT)
            merr, mreq = [], []
            try:
                mp = _open(mc, url, merr, mreq, allowed, local_host)
                mp.wait_for_timeout(opts.get("wait_ms", 2500))
                for setup in opts.get("before", []):
                    try:
                        _eval(mp, setup)
                        mp.wait_for_timeout(600)
                    except Exception:  # noqa: BLE001
                        pass
                ov = mp.evaluate("() => Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0) - innerWidth")
                m.set("mobile.overflow_px", max(0, int(ov)))
                lay = mp.evaluate(TEXT_LAYOUT_JS)
                m.set("mobile.text_offscreen", lay["offscreen"])
                m.set("mobile.text_overlaps", lay["overlaps"])
                b = mp.screenshot()
                (art / "mobile.png").write_bytes(b)
                m.artifacts["mobile"] = str(art / "mobile.png")
                errors.extend(merr)
                reqs.extend(mreq)
            except Exception as e:  # noqa: BLE001
                m.notes.append(f"mobile load failed: {e}")
                m.set("mobile.overflow_px", 9999)
            mc.close()

        # ---- 运行期驻留：抓“跑一会儿才炸”的缺陷 ----
        # 实测同一份 V01 产物重评 4 次得 40 / 92.88 / 92.88 / 40，看似随机的 50%。
        # 深挖后确认真实机制**不是概率**：崩溃点是 paper.js 在 2.5D 下每帧投影路灯头，
        # 当页面内部时钟恰好跨过某个窄窗口时投影为 null → 未捕获异常 → rAF 循环停摆。
        # 旧探针在 js_metrics 里只在 2.5D 停留 ~900ms，是否覆盖该窗口全看进入时刻，
        # 于是同一份产物“有时 40、有时 92”。
        #
        # 正确做法不是把同一段短探测重复几遍（那样只是把同一枚硬币多抛几次），
        # 而是**在每个采样里都让页面持续渲染足够久**，把存在缺陷的窗口跨过去。
        # 契约本来就要求“来回看两种画面”，驻留与反复切换正是评测该做的事。
        samples = max(1, int(opts.get("samples", 1)))
        dwell_ms = int(opts.get("dwell_ms", 0))
        if dwell_ms > 0 or samples > 1:
            main_pe = sum(1 for k, _ in errors if k == "pageerror")
            main_ce = sum(1 for k, _ in errors if k == "console")
            extra = _sample_runs(browser, url, allowed, opts, samples, vw, vh, m, local_host) if samples > 1 else []
            all_pe = [main_pe] + [x["page_errors"] for x in extra]
            all_ce = [main_ce] + [x["console_errors"] for x in extra]
            worst_pe, worst_ce = max(all_pe), max(all_ce)
            crashed = sum(1 for x in all_pe if x > 0)
            m.set("browser.samples", samples)
            m.set("browser.sample_detail", [{"viewport": [vw, vh], "page_errors": main_pe,
                                             "console_errors": main_ce}] + extra)
            m.set("browser.page_errors_max", worst_pe)
            m.set("browser.console_errors_max", worst_ce)
            m.set("browser.page_error_samples", f"{crashed}/{samples}")
            m.set("browser.page_error_hit_rate", round(crashed / samples, 3))
            (ctx.work_dir / "browser_samples.json").write_text(
                json.dumps({"main": {"page_errors": main_pe, "console_errors": main_ce},
                            "extra": extra}, ensure_ascii=False, indent=1), encoding="utf-8")
            # 额外采样只贡献 page_errors（按最差值），其余指标维持主采样
            m.set("browser.console_errors", main_ce)
            m.set("browser.page_errors", worst_pe)


def _sample_runs(browser, url, allowed, opts, samples, vw, vh, m, local_host="") -> list[dict]:
    """额外跑 samples-1 次，每次切到 2.5D 后**持续停留** dwell_ms。

    必须在 browser_session 的 with 块内调用（浏览器已关闭时 Playwright 会抛
    “Event loop is closed”）。

    为什么是“持续停留”而不是“反复切换”：实测同一份 V01 产物
      持续 2.5D 停 6s → 1/4；停 10s → 1/4；停 16s → 3/4（S.t 涨到 17.5）
      每 1.5s 切模式停 16s → 0/4；每 4s 切 → 0/4
    崩溃点是“2.5D 渲染下方某个内部时刻投影为 null”，切换会把那一帧挪到 3D 模式下从而错过。
    """
    viewports = opts.get("sample_viewports") or []
    dwell = int(opts.get("dwell_ms", 16000))
    out: list[dict] = []
    for i in range(samples - 1):
        # 主采样用默认视口；额外采样轮流覆盖其他分辨率（崩溃常与分辨率相关）
        vp = viewports[(i + 1) % len(viewports)] if viewports else [vw, vh]
        serr: list = []
        try:
            sc_ctx = browser.new_context(viewport={"width": vp[0], "height": vp[1]})
            sc_ctx.add_init_script(INIT_SCRIPT)
            sp = _open(sc_ctx, url, serr, [], allowed, local_host)
            sp.wait_for_timeout(opts.get("wait_ms", 2500))
            for setup in opts.get("before", []):
                try:
                    _eval(sp, setup)
                    sp.wait_for_timeout(600)
                except Exception:  # noqa: BLE001
                    pass
            if opts.get("scene"):
                for s in (opts["scene"].get("setup") or []):
                    try:
                        _eval(sp, s)
                    except Exception:  # noqa: BLE001
                        pass
                sp.wait_for_timeout(1000)
            # 切到 2.5D 并保持不动，把“只在 2.5D 下才出现”的缺陷暴露出来
            try:
                _eval(sp, "() => { if (window.__bench && typeof window.__bench.setMode === 'function') window.__bench.setMode('2.5d'); }")
            except Exception:  # noqa: BLE001
                pass
            sp.wait_for_timeout(800)
            stayed = 0
            while stayed < dwell and not serr:
                sp.wait_for_timeout(1000)
                stayed += 1000
            sc_ctx.close()
        except Exception as e:  # noqa: BLE001
            m.notes.append(f"browser sample {i + 2} failed: {str(e)[:200]}")
        out.append({
            "viewport": list(vp),
            "dwell_ms": dwell,
            "page_errors": sum(1 for k, _ in serr if k == "pageerror"),
            "console_errors": sum(1 for k, _ in serr if k == "console"),
            "messages": [f"{k}: {t[:160]}" for k, t in serr[:5]],
        })
    return out


def _first_canvas(page, t0: float, timeout_s: float = 10.0):
    """首个非空 canvas 画面出现的时间（毫秒，从开始加载算）。"""
    import numpy as np
    end = time.time() + timeout_s
    while time.time() < end:
        try:
            el = page.query_selector("canvas")
            if el:
                b = el.screenshot(timeout=3000)
                if float(np.std(thumb(b))) > 4:
                    return int((time.time() - t0) * 1000)
        except Exception:  # noqa: BLE001
            pass
        page.wait_for_timeout(200)
    return None
