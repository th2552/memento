#!/usr/bin/env python3
"""Generate one memory picture (SVG) per card from data/image_specs.csv.

Each spec row: id, emoji, caption. The picture is an emoji "scene" plus a short
caption linking it to the meaning or example sentence. Output: images/<id>.svg.
Only vocab cards (data/cards/*.csv of language decks) are drawn;
existing files are overwritten (pass --missing to only draw new ones).

Usage:  python3 scripts/make_images.py [--missing]
"""
import csv, html, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
only_missing = "--missing" in sys.argv

decks = {r["code"]: r for r in csv.DictReader(open(f"{ROOT}/data/decks.csv", encoding="utf-8"))}
cards = {}
for d in decks.values():
    p = f"{ROOT}/data/cards/{d['code']}.csv"
    if d.get("kind", "language") == "language" and os.path.exists(p):
        cards.update({r["id"]: r for r in csv.DictReader(open(p, encoding="utf-8"))})
specs = list(csv.DictReader(open(f"{ROOT}/data/image_specs.csv", encoding="utf-8")))

def deck_color(card_id):
    code = card_id.rsplit("-", 1)[0]
    return decks.get(code, {}).get("color", "#555555")

def lighten(hex_color, amount):
    hex_color = hex_color.lstrip("#")
    r, g, b = (int(hex_color[i:i + 2], 16) for i in (0, 2, 4))
    mix = lambda c: int(c + (255 - c) * amount)
    return f"#{mix(r):02x}{mix(g):02x}{mix(b):02x}"

TEMPLATE = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 340" width="600" height="340" role="img" aria-label="{label}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="{c1}"/>
      <stop offset="1" stop-color="{c2}"/>
    </linearGradient>
  </defs>
  <rect width="600" height="340" rx="28" fill="url(#bg)"/>
  <circle cx="520" cy="60" r="90" fill="#ffffff" opacity="0.35"/>
  <circle cx="70" cy="300" r="70" fill="#ffffff" opacity="0.3"/>
  <text x="300" y="175" text-anchor="middle" font-size="{size}" font-family="'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif">{emoji}</text>
  <text x="300" y="275" text-anchor="middle" font-size="34" font-weight="600" fill="{ink}" font-family="-apple-system,'PingFang SC','Hiragino Sans','Noto Sans CJK SC','Microsoft YaHei',sans-serif">{caption}</text>
</svg>
"""

os.makedirs(f"{ROOT}/images", exist_ok=True)
made = 0
for s in specs:
    card = cards.get(s["id"])
    if not card:
        print(f"skip {s['id']}: not a vocab card", file=sys.stderr)
        continue
    path = os.path.join(ROOT, card["image"] or f"images/{s['id']}.svg")
    if only_missing and os.path.exists(path):
        continue
    color = deck_color(s["id"])
    n = len(list(s["emoji"]))  # rough length; ZWJ sequences count more, so clamp
    size = 110 if n <= 3 else 92 if n <= 6 else 72
    svg = TEMPLATE.format(
        label=html.escape(f"{card['front']}: {s['caption']}"),
        c1=lighten(color, 0.82), c2=lighten(color, 0.6), ink=color,
        size=size, emoji=html.escape(s["emoji"]), caption=html.escape(s["caption"]),
    )
    with open(path, "w", encoding="utf-8") as f:
        f.write(svg)
    made += 1
print(f"wrote {made} images")
