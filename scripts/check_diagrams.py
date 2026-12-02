#!/usr/bin/env python3
"""Render every diagrams/*.mmd with the vendored Mermaid in headless Chromium, in EN / 中 / 双语.

Reports syntax errors and diagrams that are too wide to read on a phone, and can save PNG previews
at phone width. Optional tool (the app needs nothing from it):
    pip install playwright && playwright install chromium
Usage:
    python3 scripts/check_diagrams.py [--shots DIR] [names…]
"""
import functools, glob, http.server, json, os, sys, threading
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PHONE = 340          # usable card width on a phone, px
MAX_SHRINK = 0.55    # warn when a diagram has to shrink below this to fit the card

args = sys.argv[1:]
shots = None
if "--shots" in args:
    i = args.index("--shots"); shots = args[i + 1]; del args[i:i + 2]
    os.makedirs(shots, exist_ok=True)
files = sorted(glob.glob(f"{ROOT}/diagrams/*.mmd"))
if args: files = [f for f in files if os.path.basename(f)[:-4] in args]

handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
handler.log_message = lambda *a: None
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{srv.server_port}"

problems = 0
with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 390, "height": 800}, device_scale_factor=2)
    page.goto(f"{base}/index.html?diagram-check")  # same origin, so module imports resolve
    page.evaluate("""async () => {
      window._mm = (await import('/vendor/mermaid/mermaid.esm.min.mjs')).default;
      window._d = await import('/js/diagram.js');
      _mm.initialize(_d.mermaidConfig(false));
      document.body.innerHTML = '<div id="box" style="width:340px;padding:8px;background:#fff"></div>';
    }""")
    for f in files:
        name = os.path.basename(f)[:-4]
        src = open(f, encoding="utf-8").read()
        for lang in ("en", "zh", "both"):
            r = page.evaluate("""async ([src, lang, id]) => {
              try {
                const { svg } = await _mm.render(id, _d.localize(src, lang));
                const box = document.getElementById('box'); box.innerHTML = svg;
                const el = box.querySelector('svg');
                const vb = el.viewBox.baseVal;
                return { ok: true, w: vb ? vb.width : el.getBoundingClientRect().width, h: vb ? vb.height : 0 };
              } catch (e) { return { ok: false, err: String(e.message || e).slice(0, 300) }; }
            }""", [src, lang, f"chk-{name}-{lang}"])
            if not r["ok"]:
                problems += 1; print(f"ERROR {name} [{lang}]: {r['err']}"); continue
            shrink = min(1, PHONE / r["w"]) if r["w"] else 1
            flag = "  ← too wide for a phone, consider flowchart TD / shorter labels" if shrink < MAX_SHRINK else ""
            if flag: problems += 1
            print(f"{'WARN ' if flag else 'ok   '}{name} [{lang}] {r['w']:.0f}×{r['h']:.0f}px, shown at {shrink:.0%}{flag}")
            if shots and lang == "both":
                page.locator("#box").screenshot(path=f"{shots}/{name}.png")
    b.close()
srv.shutdown()
print(f"{len(files)} diagrams · {problems} problems")
sys.exit(1 if problems else 0)
