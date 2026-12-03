"""综合加固回归测试：覆盖 P-08, P-09, P-10, P-11, P-13, P-15, P-18, P-20, P-23。"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from benchlib.common import Metrics, RunContext, dump_json, load_json  # noqa: E402
from benchlib.probes import browser, capture, jslib, static, timeline, video  # noqa: E402
from benchlib.runs import _clear_probe_notes, grade_run  # noqa: E402

try:
    with jslib.browser_session(True):
        pass
    HAVE_BROWSER = True
except Exception:  # noqa: BLE001
    HAVE_BROWSER = False


# ------------------------------------------------------------------ P-09: --only 清理自身旧 notes
def test_p09_clear_probe_notes_removes_own_tagged_and_legacy_only():
    m = Metrics(notes=[
        "[browser] dwell: error",
        "dwell: legacy browser note",
        "browser: old note",
        "[claims] 声称的文件不存在: foo.py",
        "timeline: old timeline note",
        "[api] api probe skipped: env",
    ])
    _clear_probe_notes(m, "browser")
    assert m.notes == [
        "[claims] 声称的文件不存在: foo.py",
        "timeline: old timeline note",
        "[api] api probe skipped: env",
    ]


def test_p09_grade_run_only_replaces_only_target_probe_notes(tmp_path, monkeypatch):
    import benchlib.runs as runs_mod
    run_dir = tmp_path / "run"
    (run_dir / "output").mkdir(parents=True)
    (run_dir / "output" / "app.py").write_text("print('ok')\n", encoding="utf-8")
    (run_dir / "final_message.md").write_text("交付 app.py。\n", encoding="utf-8")
    dump_json(run_dir / "meta.json", {"run_id": "T-test", "task": "V01", "model": "M"})
    dump_json(run_dir / "metrics.json", {
        "values": {"claims.missing_paths": 1, "browser.load_ok": True},
        "na": {},
        "notes": [
            "[claims] stale claim error",
            "声称的文件不存在: old_missing.py",
            "[browser] keep me",
        ],
    })
    rubric = {
        "id": "V01",
        "suite": "v2",
        "deliverable_dir": "",
        "dims": {"agent": 1.0},
        "probes": [
            {"type": "claims"},
            {"type": "files", "required": ["app.py"]},
        ],
        "items": [],
        "_dir": str(tmp_path),
    }
    monkeypatch.setattr(runs_mod, "load_rubric", lambda _task: rubric)
    monkeypatch.setattr(runs_mod, "bench_config", lambda: {})
    grade_run(run_dir, only=["claims"])
    saved = load_json(run_dir / "metrics.json")
    assert saved["values"]["claims.honest"] is True
    assert saved["values"]["browser.load_ok"] is True
    assert saved["notes"] == ["[browser] keep me"]


# ------------------------------------------------------------------ P-15: mcproject audio 兼容与防御
def test_p15_mc_probe_accepts_str_list_dict_audio_and_malformed_json(tmp_path):
    run_dir = tmp_path / "run"
    proj = run_dir / "output" / "proj"
    proj.mkdir(parents=True)
    dump_json(proj / "project.json", {
        "title": "Demo",
        "story": {"central_emotion": "wonder", "protagonist": "Steve"},
        "cameras": [{"id": "c1"}],
        "lighting": {"sun": 1},
    })
    dump_json(proj / "shot-list.json", {
        "shots": [
            {"id": "S01", "audio": "ambient wind"},
            {"id": "S02", "audio": ["footsteps", "door creak"]},
            {"id": "S03", "audio": {"sfx": "whoosh", "bgm": ""}},
            {"id": "S04", "audio": "   "},
        ]
    })
    dump_json(proj / "delivery-manifest.json", {
        "deliverables": [
            {"path": "project.json", "verified": True},
            {"path": "shot-list.json", "verified": True},
        ]
    })
    ctx = RunContext(run_dir=run_dir, meta={}, rubric={"deliverable_dir": "proj"}, cfg={}, metrics=Metrics())
    static.mc_probe(ctx, {})
    assert ctx.metrics.values["mc.shot_audio_filled_ratio"] == 0.75
    assert ctx.metrics.values["mc.manifest_truthful_ratio"] == 1.0

    # 异常结构（非 dict project.json / 非 list shots）不崩溃
    dump_json(proj / "project.json", ["unexpected-list"])
    dump_json(proj / "shot-list.json", "not-a-dict")
    static.mc_probe(ctx, {})
    assert ctx.metrics.values["mc.story_filled_ratio"] == 0.0
    assert ctx.metrics.values["mc.shots"] == 0


# ------------------------------------------------------------------ P-11 & P-20: video 字幕双语与旁白提取
@pytest.mark.parametrize("lines,expected", [
    (["你好世界", "Hello world"], True),
    (["你好世界 / Hello world"], True),
    (["你好世界 | Hello world"], True),
    (["你好世界 ｜ Hello world"], True),
    (["你好世界 · Hello world"], True),
    (["你好世界 — Hello world"], True),
    (["你好世界\tHello world"], True),
    # 反例：中文正文夹带英文专有名词（如 V08-b6597ae6 的 "它叫 Aether-9"）绝不判双语！
    (["它叫 Aether-9"], False),
    (["我们用 Python 3.11 构建了核心服务"], False),
    (["纯中文字幕没有英文"], False),
    (["English only subtitle"], False),
])
def test_p11_bilingual_cue_detection(lines, expected):
    assert video._is_bilingual_cue(lines) is expected


def test_p11_pick_fallback_mp4_is_deterministic(tmp_path):
    (tmp_path / "z_extra.mp4").write_bytes(b"0" * 100)
    (tmp_path / "a_main.mp4").write_bytes(b"0" * 5000)
    (tmp_path / "preview_clip.mp4").write_bytes(b"0" * 10000)
    picked = video._pick_fallback_mp4(tmp_path)
    assert picked is not None and picked.name == "a_main.mp4"


def test_p20_extract_spoken_script_handles_tables_bullets_quotes_and_plain():
    table_md = """# 旁白分镜表

| 镜头 | 时间 | 画面描述 | 旁白配音 |
|---|---|---|---|
| S01 | 00:00-00:05 | 城市航拍缓推 | 凌晨五点，城市还在沉睡。 |
| S02 | 00:05-00:10 | 咖啡机蒸汽特写 | 一杯热气腾腾的咖啡唤醒清晨。 |
"""
    got = video._extract_spoken_script(table_md)
    assert "凌晨五点，城市还在沉睡。" in got
    assert "一杯热气腾腾的咖啡唤醒清晨。" in got
    assert "城市航拍缓推" not in got
    assert "00:00-00:05" not in got

    bullet_md = """# 脚本
## 镜头 1 (00:00-00:06)
- **画面**：蓝色光束扫过芯片
- **旁白**：“每一颗芯片背后，都是精密的协作。”
- **字幕**：每一颗芯片背后 / Precision behind every chip
"""
    got2 = video._extract_spoken_script(bullet_md)
    assert "每一颗芯片背后，都是精密的协作。" in got2
    assert "蓝色光束扫过芯片" not in got2

    plain = "大家好，欢迎来到今天的实验现场。\n我们即将测试这套全新的流水线。\n"
    got3 = video._extract_spoken_script(plain)
    assert "欢迎来到今天的实验现场" in got3 and "全新的流水线" in got3


# ------------------------------------------------------------------ P-13: 浏览器不可用优雅降级 N/A
def test_p13_browser_unavailable_marks_na_for_all_browser_probes(tmp_path, monkeypatch):
    (tmp_path / "output").mkdir()
    (tmp_path / "output" / "index.html").write_text("<!doctype html><body>hi</body>", encoding="utf-8")

    def boom(*args, **kwargs):
        raise jslib.BrowserUnavailableError("Executable doesn't exist at chromium")

    monkeypatch.setattr(jslib, "browser_session", boom)
    monkeypatch.setattr(browser, "browser_session", boom)
    monkeypatch.setattr(capture, "browser_session", boom)
    monkeypatch.setattr(timeline, "browser_session", boom)

    for probe_fn, key in (
        (browser.browser_probe, "browser.load_ok"),
        (capture.capture_probe, "capture.default_nonblank"),
        (capture.scene_audit_probe, "rig.floating_ratio"),
        (capture.voxel_audit_probe, "voxel.available"),
        (timeline.timeline_probe, "tl.deterministic"),
    ):
        ctx = RunContext(
            run_dir=tmp_path,
            meta={},
            rubric={"deliverable_dir": "", "_dir": str(tmp_path)},
            cfg={"browser": {"headless": True}},
            metrics=Metrics(),
        )
        probe_fn(ctx, {"entry": "index.html", "duration": 2})
        assert ctx.metrics.is_na(key), f"{probe_fn.__name__} did not mark {key} as N/A"
        assert key not in ctx.metrics.values


# ------------------------------------------------------------------ P-23: 仅重试允许 CDN 上的瞬态断连，绝不重试 ORB
def test_p23_goto_with_cdn_retry_retries_transient_but_never_orb(monkeypatch):
    monkeypatch.setattr(jslib.time, "sleep", lambda *_: None)

    class FakeReq:
        def __init__(self, url, failure):
            self.url = url
            self.failure = failure

    class FakePage:
        def __init__(self, fail_plan):
            self.fail_plan = list(fail_plan)
            self.listeners = []
            self.gotos = 0

        def on(self, ev, fn):
            if ev == "requestfailed":
                self.listeners.append(fn)

        def remove_listener(self, ev, fn):
            if fn in self.listeners:
                self.listeners.remove(fn)

        def goto(self, url, **kw):
            self.gotos += 1
            for req in self.fail_plan.pop(0):
                for fn in list(self.listeners):
                    fn(req)

    # 1) 允许域名上的瞬态 ERR_CONNECTION_CLOSED -> 自动重试并在第 2 次成功
    p1 = FakePage([
        [FakeReq("https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.min.js", "net::ERR_CONNECTION_CLOSED")],
        [],
    ])
    retries = []
    rem = jslib.goto_with_cdn_retry(p1, "http://127.0.0.1:9999/", ["cdn.jsdelivr.net"],
                                    retries=2, on_retry=lambda n, tr: retries.append((n, len(tr))))
    assert p1.gotos == 2 and len(retries) == 1 and rem == []

    # 2) 反例：确定性 ERR_BLOCKED_BY_ORB -> 绝不重试
    p2 = FakePage([
        [FakeReq("https://cdn.jsdelivr.net/npm/three@0.170.0/broken", "net::ERR_BLOCKED_BY_ORB")],
    ])
    rem2 = jslib.goto_with_cdn_retry(p2, "http://127.0.0.1:9999/", ["cdn.jsdelivr.net"], retries=2)
    assert p2.gotos == 1 and rem2 == []


# ------------------------------------------------------------------ P-08, P-10, P-18: 真实 Chromium 文字/时间轴验证
@pytest.mark.skipif(not HAVE_BROWSER, reason="需要 playwright + Chromium")
def test_p08_and_p18_canvas_text_dedup_sr_only_and_negative_controls(tmp_path):
    html_ok = """<!doctype html><meta charset=utf-8><style>
      .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
      .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
    </style><body style="margin:0">
      <div class="sr-only" style="left:-9999px">Hidden Screen Reader Label</div>
      <div class="vh" style="left:10px;top:10px">Another SR Label</div>
      <canvas id="c" width="800" height="450" style="width:800px;height:450px;display:block"></canvas>
      <script>
        const cv = document.getElementById('c');
        const g = cv.getContext('2d');
        g.font = 'bold 36px sans-serif';
        // 双遍阴影 + 正文 + 描边（同一文案 <= 10px 偏移 -> 应去重为 1 个文本框）
        g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillText('AETHER', 120, 122);
        g.fillStyle = '#fff'; g.fillText('AETHER', 120, 120);
        g.strokeStyle = '#0ff'; g.strokeText('AETHER', 120, 120);
        // 离屏 canvas drawImage 投影到主画布
        const off = document.createElement('canvas'); off.width = 240; off.height = 60;
        const og = off.getContext('2d'); og.font = '24px sans-serif'; og.fillStyle = '#fff';
        og.fillText('SUBTITLE', 10, 40);
        g.drawImage(off, 120, 260);
      </script>
    </body>"""
    html_bad = """<!doctype html><meta charset=utf-8><body style="margin:0">
      <div style="position:fixed;left:1220px;top:20px;width:200px;font-size:24px">VISIBLE OFFSCREEN</div>
      <canvas id="c" width="800" height="450" style="width:800px;height:450px;display:block"></canvas>
      <script>
        const g = document.getElementById('c').getContext('2d');
        g.font = 'bold 36px sans-serif';
        g.fillStyle = '#fff'; g.fillText('TITLE ONE', 100, 120);
        g.fillStyle = '#f00'; g.fillText('COLLIDING', 110, 122);
      </script>
    </body>"""
    (tmp_path / "ok.html").write_text(html_ok, encoding="utf-8")
    (tmp_path / "bad.html").write_text(html_bad, encoding="utf-8")

    with jslib.browser_session(True) as b:
        pg = b.new_page(viewport={"width": 1280, "height": 720})
        pg.add_init_script(jslib.INIT_SCRIPT)
        url_ok, _ = jslib.page_url(tmp_path, tmp_path / "ok.html")
        pg.goto(url_ok, wait_until="load")
        pg.wait_for_timeout(150)
        res_ok = pg.evaluate(jslib.TEXT_LAYOUT_JS)
        assert res_ok["visible"] == 2
        assert res_ok["overlaps"] == 0
        assert res_ok["offscreen"] == 0

        url_bad, _ = jslib.page_url(tmp_path, tmp_path / "bad.html")
        pg.goto(url_bad, wait_until="load")
        pg.wait_for_timeout(150)
        res_bad = pg.evaluate(jslib.TEXT_LAYOUT_JS)
        assert res_bad["overlaps"] >= 1, "different overlapping Canvas 2D texts must still be caught"
        assert res_bad["offscreen"] >= 1, "visible offscreen DOM text must still be caught"
        pg.close()


@pytest.mark.skipif(not HAVE_BROWSER, reason="需要 playwright + Chromium")
def test_p10_and_p08_timeline_seek_pauses_raf_and_isolates_canvas_text(tmp_path):
    (tmp_path / "output").mkdir()
    (tmp_path / "output" / "index.html").write_text(
        """<!doctype html><meta charset=utf-8><body style="margin:0;background:#111">
        <canvas id="c" width="1280" height="720" style="width:100vw;height:100vh;display:block"></canvas>
        <script>
          const cv = document.getElementById('c'), g = cv.getContext('2d');
          let curT = 0, playing = true;
          function render(t){
            g.fillStyle = `hsl(${Math.round(t * 90) % 360}, 45%, 18%)`;
            g.fillRect(0, 0, 1280, 720);
            g.font = 'bold 48px sans-serif';
            g.fillStyle = '#000'; g.fillText('SCENE ' + Math.floor(t), 120, 204);
            g.fillStyle = '#fff'; g.fillText('SCENE ' + Math.floor(t), 120, 200);
          }
          function loop(){ if (playing){ curT += 0.15; render(curT); } requestAnimationFrame(loop); }
          requestAnimationFrame(loop);
          window.__hf = {
            duration: 3,
            pause(){ playing = false; },
            seek(t){ curT = t; render(t); }
          };
        </script></body>""",
        encoding="utf-8",
    )
    ctx = RunContext(
        run_dir=tmp_path,
        meta={},
        rubric={"deliverable_dir": "", "_dir": str(tmp_path)},
        cfg={"browser": {"headless": True}},
        metrics=Metrics(),
    )
    timeline.timeline_probe(ctx, {
        "entry": "index.html",
        "global": "__hf",
        "sample_fps": 2,
        "text": True,
        "text_every": 1,
        "determinism_samples": 4,
    })
    v = ctx.metrics.values
    assert v["tl.hook_ok"] is True
    assert v["tl.determinism_ratio"] == 1.0
    assert v["tl.text_frames"] >= 4
    assert v["tl.text_overlap_ratio"] == 0.0
    assert v["tl.text_offscreen_ratio"] == 0.0
