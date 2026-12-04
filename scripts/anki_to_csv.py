#!/usr/bin/env python3
"""Convert an Anki "Notes in Plain Text" export into vocab cards in data/cards/<deck code>.csv.

Export from Anki desktop: File → Export → "Notes in Plain Text (.txt)" with
"Include HTML and media references", "Include deck name" and "Include tags" ticked.

Usage:
  python3 scripts/anki_to_csv.py export.txt            # append new cards to data/cards/<code>.csv
  python3 scripts/anki_to_csv.py export.txt --dry-run  # only print what would be added

Cards already in their deck file (same front) are skipped. Only language decks are handled. New cards get the next
sequential id in their deck (e.g. zh-work-0042) and image path images/<id>.svg —
add a matching row to data/image_specs.csv and run scripts/make_images.py.
"""
import csv, html, io, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANKI_DECK_ALIASES = {"Chinese Other Words": "1. 中文词语", "Chinese Words": "1. 中文词语", "Chinese Slang": "2. 中文俚语", "Chinese Idioms 成语": "3. 成语", "Chinese Phrases 俗语": "4. 俗语", "Chinese Words for Work": "5. 工作词汇", "Chinese Music Terms": "6. 音乐术语", "5. Chinese Words for Work": "5. 工作词汇", "2. Chinese Slang": "2. 中文俚语", "4. Chinese Phrases 俗语": "4. 俗语", "3. Chinese Idioms 成语": "3. 成语", "1. Chinese Words": "1. 中文词语", "6. Chinese Music Terms": "6. 音乐术语"}  # Anki keeps the English deck names
COLS = ["id", "deck", "front", "answer", "reading", "pronunciation", "meaning", "english", "gloss", "chinese",
        "explanation", "my_example", "example", "breakdown", "my_note", "tags", "distractors", "source", "image"]
LABELS = {"释义": "meaning", "意味": "meaning", "meaning": "meaning", "english": "english", "中文": "chinese",
          "你的例句": "my_example", "例句": "example", "例文": "example", "example": "example",
          "你的记法": "my_note", "备注": "my_note"}

def strip(s):
    return html.unescape(re.sub(r"<[^>]+>", "", s)).replace("\xa0", " ").strip()

def lines_of(h):
    h = re.sub(r"<br\s*/?>", "\n", h or "", flags=re.I)
    h = re.sub(r"</?(div|p)[^>]*>", "\n", h, flags=re.I)
    return h.split("\n")

def multi(h):
    return "\n".join(x for x in (strip(l) for l in lines_of(h)) if x)

def parse_back(h):
    out, ls, i = {}, lines_of(h), 0
    while i < len(ls) and not strip(ls[i]): i += 1
    first = strip(ls[i]) if i < len(ls) else ""
    if first and not re.match(r"^[^：:]{1,8}[：:]", first):
        m = re.match(r"^(.*?)[（(]\s*([A-Za-zāēīōūĀĒĪŌŪ' \-]+)\s*[）)]$", first)
        if m and re.search(r"[\u3040-\u30ff]", m.group(1)): out["reading"], out["pronunciation"] = m.group(1).strip(), m.group(2).strip()
        else: out["reading"] = first
        i += 1
    last = None
    for l in ls[i:]:
        t = strip(l)
        if not t: continue
        m = re.match(r"^([^：:]{1,12})[：:]\s*(.*)$", t)
        key = LABELS.get(m.group(1).strip().lower()) if m else None
        if key:
            out[key] = out[key] + "\n" + m.group(2) if key in out else m.group(2); last = key
        elif last: out[last] += "\n" + t
        else: out["meaning"] = (out.get("meaning", "") + "\n" + t).strip()
    return out

def derive_answer(card):
    """Typed answer(s) for the quiz: the front without bracketed notes; ' / ' variants become alternatives.
    Contrast cards ('A vs B') and patterns with …… get no typed answer (the app asks 'which word?')."""
    f = re.sub(r"（[^）]*）|\([^)]*\)", "", card["front"]).strip()
    if re.search(r" vs |……|\.\.\.", f): return ""
    alts = [a.strip() for a in re.split(r"\s+/\s+", f) if a.strip()]
    if card["deck"] == "Japanese Words" and card["reading"]:
        alts.append(card["reading"].replace("〜", "").strip())
    return "|".join(dict.fromkeys(alts))

def derive_gloss(card):
    src = (card["meaning"] if card["deck"].startswith("English") else (card["english"] or card["meaning"])).split("\n")[0].strip()
    if len(src) > 55:
        for sep in [";", "；", ". ", ":", " — ", ", "]:
            if sep in src and 6 <= len(src.split(sep)[0]) <= 55:
                src = src.split(sep)[0]; break
    if len(src) > 70: src = src[:67].rsplit(" ", 1)[0] + "…"
    return src.strip().rstrip(".;；")

def main():
    if len(sys.argv) < 2: sys.exit(__doc__)
    src, dry = sys.argv[1], "--dry-run" in sys.argv
    text = open(src, encoding="utf-8-sig").read()
    meta, body = {}, []
    for l in text.splitlines():
        m = re.match(r"^#([a-z ]+):(.*)$", l, re.I)
        if m and not body: meta[m.group(1).strip().lower()] = m.group(2).strip()
        else: body.append(l)
    sep = {"tab": "\t", "comma": ",", "semicolon": ";"}.get(meta.get("separator", "tab"), "\t")
    col = lambda n: int(meta[f"{n} column"]) - 1 if f"{n} column" in meta else -1
    deck_c, tags_c = col("deck"), col("tags")
    special = {c for c in (deck_c, tags_c, col("guid"), col("notetype")) if c >= 0}

    decks = {r["deck"]: r for r in csv.DictReader(open(f"{ROOT}/data/decks.csv", encoding="utf-8"))}
    existing = []
    for code in {d["code"] for d in decks.values() if d.get("kind", "language") == "language"}:
        p = f"{ROOT}/data/cards/{code}.csv"
        if os.path.exists(p): existing += list(csv.DictReader(open(p, encoding="utf-8")))
    seen = {(r["deck"], r["front"]) for r in existing}
    nxt = {}
    for r in existing:
        code, _, n = r["id"].rpartition("-")
        if n.isdigit(): nxt[code] = max(nxt.get(code, 0), int(n))

    new, skipped = [], 0
    for r in csv.reader(io.StringIO("\n".join(body)), delimiter=sep):
        if not any(x.strip() for x in r): continue
        f = [x for k, x in enumerate(r) if k not in special] + ["", "", "", ""]
        front = strip(f[0])
        deck = r[deck_c].split("::")[-1].strip() if deck_c >= 0 else "Imported"
        deck = ANKI_DECK_ALIASES.get(deck, deck)
        if not front: continue
        if (deck, front) in seen: skipped += 1; continue
        if deck not in decks or decks[deck].get("kind", "language") != "language":
            print(f"! '{deck}' is not a language deck in data/decks.csv — add it first", file=sys.stderr); continue
        card = dict.fromkeys(COLS, "")
        card.update(parse_back(f[1]))
        card.update(front=front, deck=deck, explanation=multi(f[2]), breakdown=multi(f[3]),
                    tags=r[tags_c].strip() if tags_c >= 0 else "")
        lang = decks[deck]["language"]
        if lang in ("ja", "yue") and not card["english"] and card["explanation"] and len(card["explanation"]) < 80:
            card["english"], card["explanation"] = card["explanation"], ""
        if card["explanation"] == card["english"]: card["explanation"] = ""
        code = decks[deck]["code"]
        nxt[code] = nxt.get(code, 0) + 1
        card["id"] = f"{code}-{nxt[code]:04d}"
        card["image"] = f"images/{card['id']}.svg"
        card["answer"], card["gloss"] = derive_answer(card), derive_gloss(card)
        seen.add((deck, front)); new.append(card)

    print(f"new: {len(new)}  skipped (already in the deck): {skipped}")
    if dry:
        for c in new[:20]: print(c["id"], c["front"], "|", c["reading"], "|", c["meaning"][:40])
        return
    by_code = {}
    for c in new: by_code.setdefault(decks[c["deck"]]["code"], []).append(c)
    for code, rows in by_code.items():
        path = f"{ROOT}/data/cards/{code}.csv"
        fresh = not os.path.exists(path)
        with open(path, "a", encoding="utf-8", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=COLS, lineterminator="\n")
            if fresh: w.writeheader()
            w.writerows(rows)
    print(f"appended to data/cards/<code>.csv. Next: add emoji specs for these ids to data/image_specs.csv, run scripts/make_images.py, then review answer/gloss/distractors (see CLAUDE.md) and run scripts/validate.py")

if __name__ == "__main__":
    main()
