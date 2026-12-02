#!/usr/bin/env python3
"""Check data/cards.csv against the rules in CLAUDE.md. Exit code 1 if any error.

Usage: python3 scripts/validate.py
"""
import csv, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COLS = ["id", "deck", "front", "answer", "reading", "pronunciation", "meaning", "english", "gloss", "chinese",
        "explanation", "my_example", "example", "breakdown", "my_note", "tags", "distractors", "image"]
# required fields per deck language (see CLAUDE.md)
REQUIRED = {
    "zh": ["reading", "meaning", "english", "explanation", "example"],
    "en": ["meaning", "example"],
    "ja": ["reading", "pronunciation", "meaning", "english", "chinese", "example"],
    "yue": ["reading", "meaning", "english", "example"],
}
decks = {r["deck"]: r for r in csv.DictReader(open(f"{ROOT}/data/decks.csv", encoding="utf-8"))}
with open(f"{ROOT}/data/cards.csv", encoding="utf-8") as fh:
    reader = csv.DictReader(fh)
    if reader.fieldnames != COLS:
        sys.exit(f"header mismatch:\n  got  {reader.fieldnames}\n  want {COLS}")
    rows = list(reader)
specs = {r["id"] for r in csv.DictReader(open(f"{ROOT}/data/image_specs.csv", encoding="utf-8"))}

errors, warnings, ids, keys = [], [], set(), set()
for n, r in enumerate(rows, start=2):
    where = f"line {n} ({r['id']} {r['front']})"
    d = decks.get(r["deck"])
    if not d: errors.append(f"{where}: unknown deck '{r['deck']}'"); continue
    if not re.fullmatch(rf"{re.escape(d['code'])}-(\d{{4}}|u[0-9a-z]+)", r["id"]): errors.append(f"{where}: id should look like {d['code']}-0001")
    if r["id"] in ids: errors.append(f"{where}: duplicate id")
    if (r["deck"], r["front"]) in keys: errors.append(f"{where}: duplicate card in deck")
    ids.add(r["id"]); keys.add((r["deck"], r["front"]))
    for f in REQUIRED.get(d["language"], []):
        if not r[f].strip(): errors.append(f"{where}: missing {f}")
    if not r["gloss"].strip(): errors.append(f"{where}: missing gloss (short answer used for multiple choice)")
    elif len(r["gloss"]) > 80: warnings.append(f"{where}: gloss is long ({len(r['gloss'])} chars) — keep it under ~60")
    if not r["answer"].strip() and not re.search(r" vs | / |……|XX|\.\.\.|dump", r["front"]):
        errors.append(f"{where}: missing answer (what to type in the reverse test)")
    for a in filter(None, r["answer"].split("|")):
        if re.search(r"[（(]", a): warnings.append(f"{where}: answer '{a}' still has brackets")
    for dword in filter(None, r["distractors"].split("|")):
        if dword.strip() == r["front"]: errors.append(f"{where}: distractor equals the answer")
    if d["code"] == "en-word" and not (r["reading"].startswith("/") and r["pronunciation"]):
        errors.append(f"{where}: English words need /IPA/ in reading and a respelling in pronunciation")
    if d["code"] == "zh-phrase" and not r["breakdown"].strip():
        errors.append(f"{where}: 俗语 cards need a character-by-character breakdown")
    if d["reading_type"] == "jyutping" and r["reading"] and not re.fullmatch(r"[a-z]+[1-6]( [a-z]+[1-6])*(（.*）)?", r["reading"]):
        warnings.append(f"{where}: jyutping looks unusual: {r['reading']}")
    if "<" in r["meaning"] + r["example"]: warnings.append(f"{where}: contains HTML — keep fields plain text")
    if not r["tags"].strip() or "topic::" not in r["tags"]: warnings.append(f"{where}: no topic:: tag")
    if r["image"]:
        if not os.path.exists(os.path.join(ROOT, r["image"])): warnings.append(f"{where}: image file missing: {r['image']}")
        if r["id"] not in specs and r["image"].endswith(f"{r['id']}.svg"): warnings.append(f"{where}: no row in image_specs.csv")

for w in warnings: print("warn:", w)
for e in errors: print("ERROR:", e)
print(f"{len(rows)} cards · {len(errors)} errors · {len(warnings)} warnings")
sys.exit(1 if errors else 0)
