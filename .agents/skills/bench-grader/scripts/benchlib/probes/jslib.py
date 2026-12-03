"""注入页面的 JS 片段与浏览器启动工具（browser / timeline 探针共用）。"""
from __future__ import annotations

import io
import os
import re
import shutil
import threading
import time
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

INIT_SCRIPT = r"""
(() => {
  const w = window;
  w.__probe = {ctxCreated: 0, ctxBeforeGesture: 0, nodes: 0, osc: 0, gesture: false, seekMode: false, lastSeekT: null};
  const mark = () => { w.__probe.gesture = true; };
  addEventListener('pointerdown', mark, true);
  addEventListener('mousedown', mark, true);
  addEventListener('keydown', mark, true);
  addEventListener('touchstart', mark, true);
  const methods = ['createOscillator','createGain','createBiquadFilter','createBufferSource','createBuffer',
    'createDelay','createConvolver','createDynamicsCompressor','createStereoPanner','createWaveShaper','createAnalyser'];
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const C = w[name];
    if (!C) continue;
    const Wrapped = function (...a) {
      const c = new C(...a);
      w.__probe.ctxCreated++;
      if (!w.__probe.gesture) w.__probe.ctxBeforeGesture++;
      for (const f of methods) {
        if (typeof c[f] === 'function') {
          const orig = c[f].bind(c);
          c[f] = (...x) => { w.__probe.nodes++; if (f === 'createOscillator') w.__probe.osc++; return orig(...x); };
        }
      }
      return c;
    };
    Wrapped.prototype = C.prototype;
    try { w[name] = Wrapped; } catch (e) {}
  }
  const C2D = w.CanvasRenderingContext2D;
  if (C2D && C2D.prototype && typeof C2D.prototype.fillText === 'function') {
    w.__probe.canvasText = [];
    const offscreenText = new WeakMap();
    w.__probe.resetCanvasText = () => { w.__probe.canvasText.length = 0; };
    const dropCanvas = (cv) => {
      if (!cv) return;
      const arr = w.__probe.canvasText;
      for (let i = arr.length - 1; i >= 0; i--) {
        if (arr[i].canvas === cv) arr.splice(i, 1);
      }
      offscreenText.delete(cv);
    };
    const isOpaqueFill = (ctx) => {
      if (ctx.globalAlpha !== undefined && ctx.globalAlpha < 0.95) return false;
      const fs = ctx.fillStyle;
      if (typeof fs === 'string') {
        const m = fs.match(/rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)/i);
        if (m && parseFloat(m[1]) < 0.92) return false;
        const m2 = fs.match(/hsla\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)/i);
        if (m2 && parseFloat(m2[1]) < 0.92) return false;
        if (/transparent/i.test(fs)) return false;
      }
      return true;
    };
    const coversCanvas = (ctx, x, y, rw, rh, frac) => {
      const cv = ctx.canvas;
      if (!cv || !cv.width || !cv.height) return false;
      const m = ctx.getTransform();
      const sx = Math.hypot(m.a, m.b) || 1;
      const sy = Math.hypot(m.c, m.d) || 1;
      return Math.abs(rw) * sx >= cv.width * frac && Math.abs(rh) * sy >= cv.height * frac;
    };
    const recordText = (ctx, text, x, y) => {
      try {
        const t = String(text ?? '').trim();
        if (!t || (ctx.globalAlpha !== undefined && ctx.globalAlpha < 0.05) || !ctx.canvas) return;
        const cv = ctx.canvas;
        const rect = cv.isConnected ? cv.getBoundingClientRect() : {width: 0, height: 0, left: 0, top: 0};
        const cw = cv.width || rect.width, ch = cv.height || rect.height;
        if (!(cw > 0 && ch > 0)) return;
        const tm = ctx.measureText(t);
        const m = ctx.getTransform();
        const px = m.a * x + m.c * y + m.e;
        const py = m.b * x + m.d * y + m.f;
        const asc = tm.actualBoundingBoxAscent ?? 12;
        const desc = tm.actualBoundingBoxDescent ?? 4;
        const left = tm.actualBoundingBoxLeft ?? 0;
        const right = tm.actualBoundingBoxRight ?? tm.width;
        const scaleX = Math.hypot(m.a, m.b) || 1;
        const scaleY = Math.hypot(m.c, m.d) || 1;
        const x0 = px - left * scaleX, x1 = px + right * scaleX;
        const y0 = py - asc * scaleY, y1 = py + desc * scaleY;
        if (!(x1 - x0 > 1 && y1 - y0 > 1)) return;
        if (rect.width > 0 && rect.height > 0) {
          const sx = rect.width / cw, sy = rect.height / ch;
          const L = rect.left + x0 * sx, R = rect.left + x1 * sx;
          const T = rect.top + y0 * sy, B = rect.top + y1 * sy;
          if (R - L > 1 && B - T > 1) {
            const arr = w.__probe.canvasText;
            arr.push({t, L, T, R, B, ts: performance.now(), canvas: cv});
            if (arr.length > 600) arr.shift();
          }
        } else {
          let list = offscreenText.get(cv);
          if (!list) { list = []; offscreenText.set(cv, list); }
          list.push({t, x0, y0, x1, y1, ts: performance.now()});
          if (list.length > 200) list.shift();
        }
      } catch (e) {}
    };
    const origFillText = C2D.prototype.fillText;
    C2D.prototype.fillText = function (text, x, y, maxWidth) {
      recordText(this, text, x, y);
      return maxWidth !== undefined ? origFillText.call(this, text, x, y, maxWidth) : origFillText.call(this, text, x, y);
    };
    if (typeof C2D.prototype.strokeText === 'function') {
      const origStrokeText = C2D.prototype.strokeText;
      C2D.prototype.strokeText = function (text, x, y, maxWidth) {
        recordText(this, text, x, y);
        return maxWidth !== undefined ? origStrokeText.call(this, text, x, y, maxWidth) : origStrokeText.call(this, text, x, y);
      };
    }
    if (typeof C2D.prototype.clearRect === 'function') {
      const origClearRect = C2D.prototype.clearRect;
      C2D.prototype.clearRect = function (x, y, rw, rh) {
        try { if (coversCanvas(this, x, y, rw, rh, 0.75)) dropCanvas(this.canvas); } catch (e) {}
        return origClearRect.call(this, x, y, rw, rh);
      };
    }
    if (typeof C2D.prototype.fillRect === 'function') {
      const origFillRect = C2D.prototype.fillRect;
      C2D.prototype.fillRect = function (x, y, rw, rh) {
        try { if (isOpaqueFill(this) && coversCanvas(this, x, y, rw, rh, 0.85)) dropCanvas(this.canvas); } catch (e) {}
        return origFillRect.call(this, x, y, rw, rh);
      };
    }
    if (typeof C2D.prototype.drawImage === 'function') {
      const origDrawImage = C2D.prototype.drawImage;
      C2D.prototype.drawImage = function (img, ...rest) {
        try {
          if (img && offscreenText.has(img) && this.canvas && this.canvas.isConnected && (this.globalAlpha === undefined || this.globalAlpha >= 0.05)) {
            const rect = this.canvas.getBoundingClientRect();
            const cw = this.canvas.width || rect.width, ch = this.canvas.height || rect.height;
            if (rect.width > 0 && rect.height > 0 && cw > 0 && ch > 0) {
              const iw = img.width || 1, ih = img.height || 1;
              let sx = 0, sy = 0, sw = iw, sh = ih, dx = 0, dy = 0, dw = iw, dh = ih;
              if (rest.length === 2) { [dx, dy] = rest; }
              else if (rest.length === 4) { [dx, dy, dw, dh] = rest; }
              else if (rest.length >= 8) { [sx, sy, sw, sh, dx, dy, dw, dh] = rest; }
              if (sw > 0 && sh > 0 && dw > 0 && dh > 0) {
                const m = this.getTransform();
                const scx = rect.width / cw, scy = rect.height / ch;
                const arr = w.__probe.canvasText;
                const now = performance.now();
                for (const o of offscreenText.get(img) || []) {
                  if (o.x1 < sx || o.x0 > sx + sw || o.y1 < sy || o.y0 > sy + sh) continue;
                  const rx0 = dx + ((o.x0 - sx) / sw) * dw, ry0 = dy + ((o.y0 - sy) / sh) * dh;
                  const rx1 = dx + ((o.x1 - sx) / sw) * dw, ry1 = dy + ((o.y1 - sy) / sh) * dh;
                  const pts = [[rx0, ry0], [rx1, ry0], [rx0, ry1], [rx1, ry1]].map(([px, py]) => [
                    rect.left + (m.a * px + m.c * py + m.e) * scx,
                    rect.top + (m.b * px + m.d * py + m.f) * scy,
                  ]);
                  const L = Math.min(...pts.map(p => p[0])), R = Math.max(...pts.map(p => p[0]));
                  const T = Math.min(...pts.map(p => p[1])), B = Math.max(...pts.map(p => p[1]));
                  if (R - L > 1 && B - T > 1) {
                    arr.push({t: o.t, L, T, R, B, ts: now, canvas: this.canvas});
                    if (arr.length > 600) arr.shift();
                  }
                }
              }
            }
          }
        } catch (e) {}
        return origDrawImage.call(this, img, ...rest);
      };
    }
  }
})();
"""

TEXT_LAYOUT_JS = r"""
() => {
  const vw = innerWidth, vh = innerHeight;
  const byEl = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const visibleOpacity = (el) => {
    let a = el, op = 1;
    while (a && a.nodeType === 1) {
      const s = getComputedStyle(a);
      if (s.display === 'none' || s.visibility === 'hidden') return 0;
      op *= parseFloat(s.opacity || '1');
      a = a.parentElement;
    }
    return op;
  };
  const isVisuallyHidden = (el) => {
    let a = el;
    while (a && a.nodeType === 1) {
      const s = getComputedStyle(a);
      const cp = s.clipPath || '';
      if (cp && cp !== 'none') {
        if (/inset\(\s*(?:50|100)%/i.test(cp) || /circle\(\s*0(?:px|%)?\b/i.test(cp) || /polygon\(\s*0(?:px|%)?\s+0(?:px|%)?\s*(?:,\s*0(?:px|%)?\s+0(?:px|%)?\s*)*\)/i.test(cp)) {
          return true;
        }
      }
      const cl = s.clip || '';
      if (cl && cl !== 'auto') {
        const m = cl.match(/rect\(\s*([-\d.]+)(?:px)?[\s,]+([-\d.]+)(?:px)?[\s,]+([-\d.]+)(?:px)?[\s,]+([-\d.]+)(?:px)?\s*\)/i);
        if (m) {
          const top = parseFloat(m[1]), right = parseFloat(m[2]), bottom = parseFloat(m[3]), left = parseFloat(m[4]);
          if (top >= bottom || left >= right) return true;
        }
      }
      const ovHidden = s.overflow === 'hidden' || s.overflow === 'clip' || (s.overflowX === 'hidden' && s.overflowY === 'hidden');
      if (ovHidden) {
        const r = a.getBoundingClientRect();
        if ((r.width <= 1.5 && r.height <= 1.5) || r.width === 0 || r.height === 0) return true;
      }
      a = a.parentElement;
    }
    return false;
  };
  while (walker.nextNode()) {
    const n = walker.currentNode;
    const t = n.textContent.trim();
    if (!t) continue;
    const el = n.parentElement;
    if (!el || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TITLE'].includes(el.tagName)) continue;
    if (visibleOpacity(el) < 0.05) continue;
    if (isVisuallyHidden(el)) continue;
    const r = document.createRange();
    r.selectNodeContents(n);
    const rects = [...r.getClientRects()].filter(x => x.width > 1 && x.height > 1);
    if (!rects.length) continue;
    const e = byEl.get(el) || {rects: [], text: ''};
    e.rects.push(...rects); e.text += t; byEl.set(el, e);
  }
  const boxes = [];
  let offscreen = 0, multiline = 0, visible = 0;
  for (const [el, e] of byEl) {
    const xs = e.rects;
    const L = Math.min(...xs.map(r => r.left)), T = Math.min(...xs.map(r => r.top));
    const R = Math.max(...xs.map(r => r.right)), B = Math.max(...xs.map(r => r.bottom));
    if (R < 0 || B < 0 || L > vw || T > vh) continue;
    visible++;
    if (L < -1 || T < -1 || R > vw + 1 || B > vh + 1) offscreen++;
    const tops = new Set(xs.map(r => Math.round(r.top / 6)));
    if (/[一-鿿]/.test(e.text) && tops.size > 1 && e.text.length <= 40) multiline++;
    boxes.push({el, t: e.text, L, T, R, B, a: Math.max((R - L) * (B - T), 1)});
  }
  const now = performance.now();
  const seekMode = !!(window.__probe && window.__probe.seekMode);
  const keptC2d = [];
  for (const c of (window.__probe && window.__probe.canvasText) || []) {
    if (!seekMode && now - c.ts > 500) continue;
    if (c.R < 0 || c.B < 0 || c.L > vw || c.T > vh) continue;
    // Deduplicate double-pass drop-shadow / glow / stroke+fill passes of identical text within <= 10px offset.
    const dup = keptC2d.some(prev =>
      prev.t === c.t &&
      Math.abs(prev.L - c.L) <= 10 && Math.abs(prev.T - c.T) <= 10 &&
      Math.abs(prev.R - c.R) <= 12 && Math.abs(prev.B - c.B) <= 12
    );
    if (dup) continue;
    keptC2d.push(c);
    visible++;
    if (c.L < -1 || c.T < -1 || c.R > vw + 1 || c.B > vh + 1) offscreen++;
    boxes.push({el: null, t: c.t, L: c.L, T: c.T, R: c.R, B: c.B, a: Math.max((c.R - c.L) * (c.B - c.T), 1)});
  }
  let overlaps = 0;
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const p = boxes[i], q = boxes[j];
    if (p.el && q.el && (p.el.contains(q.el) || q.el.contains(p.el))) continue;
    const w = Math.min(p.R, q.R) - Math.max(p.L, q.L), h = Math.min(p.B, q.B) - Math.max(p.T, q.T);
    if (w > 2 && h > 2 && w * h > 0.15 * Math.min(p.a, q.a)) overlaps++;
  }
  return {overlaps, offscreen, multiline, visible};
}
"""

SCENE_JS = r"""
(args) => {
  const get = (path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), window);
  const sc = get(args.scene); const r = args.renderer ? get(args.renderer) : null;
  if (!sc || typeof sc.traverse !== 'function') return null;
  let meshes = 0, tris = 0, pbr = 0, matCount = 0, casters = 0, receivers = 0, lights = 0, shadowLights = 0, tex = 0, procTex = 0, instanced = 0;
  const named = {}; const seen = new Set(); const prefixes = args.prefixes || [];
  sc.traverse(o => {
    if (o.isLight) { lights++; if (o.castShadow) shadowLights++; }
    for (const p of prefixes) if (o.name && o.name.startsWith(p)) named[p] = (named[p] || 0) + 1;
    if (!(o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.isPoints)) return;
    meshes++;
    if (o.isInstancedMesh) instanced++;
    const g = o.geometry;
    if (g && g.attributes && g.attributes.position) {
      const n = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
      tris += n * (o.isInstancedMesh ? o.count : 1);
    }
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      matCount++;
      if (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial) pbr++;
      for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'bumpMap', 'alphaMap']) {
        const t = m[k];
        if (t && !seen.has(t.uuid)) {
          seen.add(t.uuid); tex++;
          const img = t.image;
          if (t.isCanvasTexture || t.isDataTexture || (img && (img instanceof HTMLCanvasElement || img.data))) procTex++;
        }
      }
    }
    if (o.castShadow) casters++;
    if (o.receiveShadow) receivers++;
  });
  const out = {meshes, triangles: Math.round(tris), materials: matCount, pbr_ratio: matCount ? pbr / matCount : 0,
    shadow_casters: casters, shadow_receivers: receivers, lights, shadow_lights: shadowLights, textures: tex,
    procedural_textures: procTex, instanced, named};
  if (r) {
    out.shadowmap = !!(r.shadowMap && r.shadowMap.enabled);
    out.tonemapping = r.toneMapping ? 1 : 0;
    out.draw_calls = r.info && r.info.render ? r.info.render.calls : null;
    out.programs = r.info && r.info.programs ? r.info.programs.length : null;
  }
  return out;
}
"""

FPS_JS = r"""
async (ms) => {
  let n = 0, worst = 0, last = performance.now();
  const t0 = last;
  await new Promise(res => {
    const tick = (t) => { n++; worst = Math.max(worst, t - last); last = t; if (t - t0 < ms) requestAnimationFrame(tick); else res(); };
    requestAnimationFrame(tick);
  });
  return {fps: n * 1000 / (performance.now() - t0), worst_frame_ms: worst};
}
"""


def wrap_async(code: str) -> str:
    """把 rubric 中写的 JS（函数体或箭头函数）包装成可 evaluate 的异步函数。"""
    c = code.strip()
    if c.startswith("async") or c.startswith("(") or c.startswith("function"):
        return c
    return "async () => { const sleep = (ms) => new Promise(r => setTimeout(r, ms));\n" + c + "\n}"


RENDERER_JS = """() => { const c = document.createElement('canvas'); const g = c.getContext('webgl2') || c.getContext('webgl');
  if (!g) return 'no-webgl'; const e = g.getExtension('WEBGL_debug_renderer_info');
  return String(e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER)); }"""

_COMMON_ARGS = ["--ignore-gpu-blocklist", "--autoplay-policy=user-gesture-required"]
_SOFTWARE_ARGS = ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"]


def launch_args(gl: str = "gpu") -> list[str]:
    """gpu：用本机显卡（Windows 走 D3D11）；swiftshader：纯 CPU 软件渲染。

    旧版固定用 SwiftShader：WebGL 和合成全部压在 CPU 上，实测一个 Three.js 页面持续吃满约 14 个逻辑核，
    整机卡顿，帧率也只有 GPU 下的 1/3~1/5（2.5D 19 fps / 3D 12 fps，对比 GPU 60/60），
    rubric 的帧率阈值（good=55）在软件渲染下根本够不到。所以默认改为 GPU，找不到可用显卡才退回软件渲染。
    """
    if gl == "swiftshader":
        return _SOFTWARE_ARGS + _COMMON_ARGS
    if os.name == "nt":
        return ["--use-gl=angle", "--use-angle=d3d11"] + _COMMON_ARGS
    return _COMMON_ARGS


def lower_priority() -> None:
    """把评分进程降为“低于正常”优先级；Playwright 的 node 驱动和 Chromium 子进程会继承，
    这样评分再重也只用空闲 CPU，不会把桌面、浏览器和正在跑的 Agent 卡住。"""
    try:
        if os.name == "nt":
            import ctypes
            k = ctypes.windll.kernel32
            k.SetPriorityClass(k.GetCurrentProcess(), 0x00004000)  # BELOW_NORMAL_PRIORITY_CLASS
        else:
            os.nice(5)
    except Exception:  # noqa: BLE001
        pass


def _limit_cores_for_software() -> None:
    """软件渲染兜底时再把进程限制在一半逻辑核上（子进程继承亲和性），给前台留出余量。"""
    try:
        n = os.cpu_count() or 4
        keep = max(2, n // 2)
        if os.name == "nt":
            import ctypes
            k = ctypes.windll.kernel32
            k.SetProcessAffinityMask(k.GetCurrentProcess(), ctypes.c_size_t((1 << keep) - 1))
        elif hasattr(os, "sched_setaffinity"):
            os.sched_setaffinity(0, set(range(keep)))
    except Exception:  # noqa: BLE001
        pass


def _renderer(b) -> str:
    try:
        pg = b.new_page()
        pg.set_content("<body></body>")
        r = pg.evaluate(RENDERER_JS)
        pg.close()
        return r
    except Exception as e:  # noqa: BLE001
        return f"unknown ({str(e)[:80]})"


def gl_mode() -> str:
    """BENCH_GL 或 config/benchmark.yaml 的 browser.gl：auto（默认）/ gpu / swiftshader。"""
    v = os.environ.get("BENCH_GL")
    if not v:
        try:
            from ..common import bench_config
            v = ((bench_config().get("browser") or {}).get("gl"))
        except Exception:  # noqa: BLE001
            v = None
    v = str(v or "auto").lower()
    return v if v in ("auto", "gpu", "swiftshader") else "auto"


# 最近一次启动实际用到的渲染器，探针写进指标（browser.gl_renderer）便于核对评测环境
LAST_RENDERER = {"gl": None, "renderer": None}


# ------------------------------------------------------------------ 本地静态服务
#
# 历史问题：探针原先用 Path.as_uri() 生成 file:// URL 直接打开被测页面。
# 只要产物是 <script type="module"> / ES module / fetch() 取同目录资源，
# Chromium 就会按同源策略拒绝：
#   Access to script at 'file:///.../app.js' from origin 'null' has been
#   blocked by CORS policy: Cross origin requests are only supported for
#   protocol schemes: chrome, chrome-untrusted, data, http, https.
# 结果是 app.js 根本没执行，依赖它的一切指标（部件、视角、遥测、性能）
# 全部记成 missing → 按评分规则算 0 分并计入分母，把能跑的产物判成低分。
# 实测：同一份产物用 file:// 打开缺 13 项，用 http://127.0.0.1 打开全通过。
#
# 现在统一改为起一个只读本地 HTTP 服务再打开页面，与人工复核方式一致。


class _StaticHandler(SimpleHTTPRequestHandler):
    """只读静态服务：忽略目录列表、不落日志、补齐常见 MIME。"""

    def __init__(self, *a, directory=None, **kw):
        super().__init__(*a, directory=directory, **kw)

    def log_message(self, fmt, *args):  # noqa: A003
        pass

    def list_directory(self, path):
        self.send_error(404, "not found")
        return None

    def end_headers(self):
        # 探针经常被重复打开同一页面，禁掉缓存以免读到上一轮的字节
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


# 每个项目根对应一个常驻服务，进程退出时随之销毁（daemon 线程）。
# 不按页面开关，因为一次探针里 capture / timeline / browser 会反复访问同一目录。
_SERVERS: dict[str, str] = {}


def ensure_served(root) -> str | None:
    """确保 root 上有一个只读 HTTP 服务在跑，返回 base URL；失败返回 None。"""
    root = Path(root)
    if not root.is_dir():
        return None
    key = str(root.resolve())
    hit = _SERVERS.get(key)
    if hit:
        return hit
    handler = partial(_StaticHandler, directory=key)
    try:
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    except OSError:
        return None
    port = int(httpd.server_address[1])
    th = threading.Thread(target=httpd.serve_forever, daemon=True)
    th.start()
    base = "http://127.0.0.1:%d" % port
    _SERVERS[key] = base
    _HTTPD.append(httpd)
    return base


_HTTPD: list = []


def shutdown_servers() -> None:
    """显式关掉所有静态服务（探针收尾或测试用）。"""
    while _HTTPD:
        h = _HTTPD.pop()
        try:
            h.shutdown()
        except Exception:  # noqa: BLE001
            pass
        try:
            h.server_close()
        except Exception:  # noqa: BLE001
            pass
    _SERVERS.clear()


def page_url(root, entry, query: str = "") -> tuple[str, str]:
    """把 (项目根, 入口文件) 变成浏览器能正确加载的 URL。

    优先走本地 HTTP 服务（这样 <script type="module">、fetch、Worker 都可用）；
    只有服务起不来时才退回 file://。返回 (url, mode)，mode ∈ {"http","file"}。
    """
    entry = Path(entry).resolve()
    base = ensure_served(root)
    if base:
        try:
            rel = entry.relative_to(Path(root).resolve())
            return base + "/" + rel.as_posix() + query, "http"
        except ValueError:
            pass
    return entry.as_uri() + query, "file"



class BrowserUnavailableError(RuntimeError):
    """Raised when the evaluator host cannot launch Chromium (missing binary / sandbox cache)."""


_MISSING_BROWSER_RE = re.compile(
    r"Executable doesn't exist|playwright install|Please run the following command to download new browsers|"
    r"Failed to launch|Cannot find (?:chrome|chromium)|ENOENT",
    re.I,
)
TRANSIENT_CDN_ERROR_RE = re.compile(
    r"ERR_CONNECTION_CLOSED|ERR_CONNECTION_RESET|ERR_TIMED_OUT|ERR_HTTP2_PROTOCOL_ERROR|"
    r"ERR_NETWORK_CHANGED|ERR_SOCKET_NOT_CONNECTED",
    re.I,
)


def _is_missing_browser_error(exc: Exception) -> bool:
    return bool(_MISSING_BROWSER_RE.search(str(exc)))


def _discover_fallback_chromium() -> str | None:
    """Locate an installed Chromium/Chrome/Edge executable when Playwright's default cache is empty."""
    cands: list[Path] = []
    if os.name == "nt":
        local = Path(os.environ.get("LOCALAPPDATA") or "")
        ms_pw = local / "ms-playwright"
        if ms_pw.is_dir():
            for pat in ("chromium-*/chrome-win64/chrome.exe", "chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe"):
                cands.extend(sorted(ms_pw.glob(pat), reverse=True))
        for base in (os.environ.get("ProgramFiles"), os.environ.get("ProgramFiles(x86)"), os.environ.get("LOCALAPPDATA")):
            if not base:
                continue
            bp = Path(base)
            cands.append(bp / "Google/Chrome/Application/chrome.exe")
            cands.append(bp / "Microsoft/Edge/Application/msedge.exe")
    else:
        for name in ("chromium", "chromium-browser", "google-chrome", "google-chrome-stable"):
            found = shutil.which(name)
            if found:
                cands.append(Path(found))
    for p in cands:
        if p.is_file():
            return str(p)
    return None


def goto_with_cdn_retry(page, url: str, allowed_hosts: list[str] | None = None, *,
                        wait_until: str = "load", timeout: int = 60000, retries: int = 2,
                        on_retry=None) -> list[tuple[str, str]]:
    """Load `url` and retry up to `retries` times ONLY on transient network disconnects from allowed CDN hosts.

    Deterministic candidate errors (e.g. `net::ERR_BLOCKED_BY_ORB`, 404, bad URL) are never retried.
    """
    allowed = [h.lower() for h in (allowed_hosts or [])]
    transient: list[tuple[str, str]] = []

    def on_req_failed(req):
        u = req.url or ""
        if not u.startswith(("http://", "https://")):
            return
        host = u.split("//", 1)[-1].split("/")[0].lower()
        if allowed and not any(host.endswith(h) for h in allowed):
            return
        err = str(getattr(req, "failure", "") or "")
        if TRANSIENT_CDN_ERROR_RE.search(err):
            transient.append((u, err))

    page.on("requestfailed", on_req_failed)
    try:
        for attempt in range(retries + 1):
            transient.clear()
            page.goto(url, wait_until=wait_until, timeout=timeout)
            if not transient or attempt >= retries:
                return list(transient)
            if on_retry:
                on_retry(attempt + 1, list(transient))
            time.sleep(1.0 * (attempt + 1))
    finally:
        if hasattr(page, "remove_listener"):
            try:
                page.remove_listener("requestfailed", on_req_failed)
            except Exception:  # noqa: BLE001
                pass
    return list(transient)


@contextmanager
def browser_session(headless: bool = True):
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:
        raise BrowserUnavailableError(f"未安装 playwright: {exc}") from exc
    lower_priority()
    exe = os.environ.get("BENCH_CHROMIUM")
    mode = gl_mode()
    with sync_playwright() as p:
        def launch(gl: str, override_exe: str | None = None):
            kw = {"headless": headless, "args": launch_args(gl)}
            chosen = override_exe or exe
            if chosen:
                kw["executable_path"] = chosen
            try:
                return p.chromium.launch(**kw)
            except Exception as exc:  # noqa: BLE001
                if not chosen and _is_missing_browser_error(exc):
                    fallback = _discover_fallback_chromium()
                    if fallback:
                        kw["executable_path"] = fallback
                        try:
                            return p.chromium.launch(**kw)
                        except Exception as exc2:  # noqa: BLE001
                            if _is_missing_browser_error(exc2):
                                raise BrowserUnavailableError(str(exc2).splitlines()[0]) from exc2
                            raise
                    raise BrowserUnavailableError(str(exc).splitlines()[0]) from exc
                if _is_missing_browser_error(exc):
                    raise BrowserUnavailableError(str(exc).splitlines()[0]) from exc
                raise

        b = None
        if mode in ("auto", "gpu"):
            try:
                b = launch("gpu")
                r = _renderer(b)
                if mode == "auto" and ("SwiftShader" in r or r == "no-webgl" or r.startswith("unknown")):
                    b.close()
                    b = None
                else:
                    LAST_RENDERER.update(gl="gpu", renderer=r)
            except BrowserUnavailableError:
                raise
            except Exception:  # noqa: BLE001
                if mode == "gpu":
                    raise
                b = None
        if b is None:
            _limit_cores_for_software()
            b = launch("swiftshader")
            LAST_RENDERER.update(gl="swiftshader", renderer=_renderer(b))
        try:
            yield b
        finally:
            b.close()


def thumb(png_bytes: bytes, size=(96, 54)):
    from PIL import Image
    import numpy as np
    im = Image.open(io.BytesIO(png_bytes)).convert("L").resize(size)
    return np.asarray(im, dtype="float32")


def distinct_count(thumbs, thr=6.0) -> int:
    import numpy as np
    reps = []
    for t in thumbs:
        if all(float(np.mean(np.abs(t - r))) > thr for r in reps):
            reps.append(t)
    return len(reps)
