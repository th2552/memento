#!/usr/bin/env python3
"""Check every deck's data against the rules in CLAUDE.md. Exit code 1 if any error.

Usage: python3 scripts/validate.py

  data/decks.csv              deck index (kind = language | knowledge | leetcode)
  data/folders.csv            display names for hierarchical deck tags
  data/cards/<code>.csv       vocab cards (language), knowledge points (knowledge) or problems (leetcode)
  data/questions/<code>.csv   quiz questions for knowledge decks
"""
import csv, glob, os, re, sys, unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VOCAB_COLS = ["id", "deck", "front", "answer", "reading", "pronunciation", "meaning", "english", "gloss", "chinese",
              "explanation", "my_example", "example", "breakdown", "my_note", "tags", "distractors", "source", "image"]
POINT_COLS = ["id", "deck", "title_en", "title_zh", "path_en", "path_zh", "keywords_en", "keywords_zh", "points_en", "points_zh",
              "explanation_en", "explanation_zh", "source", "tags", "image"]
QUESTION_COLS = ["id", "card_id", "qtype", "prompt_en", "prompt_zh", "answer", "answer_zh", "choices_en", "choices_zh",
                 "hint_en", "hint_zh", "quote", "quote_zh"]
LC_COLS = ["id", "deck", "number", "title_en", "title_zh", "difficulty", "url", "alt_url", "keywords_en", "keywords_zh",
           "points_en", "points_zh", "explanation_en", "explanation_zh", "code_lang", "code", "source", "tags", "image"]
DECK_COLS = ["code", "deck", "kind", "language", "tts_lang", "reading_type", "color", "tags", "description",
             "source_title", "source_url", "source_date"]
QTYPES = {"fill_blank", "mcq", "true_false", "short_answer", "flashcard", "code_fill"}
VOCAB_REQUIRED = {
    "zh": ["reading", "meaning", "english", "explanation", "example"],
    "en": ["meaning", "example"],
    "ja": ["reading", "pronunciation", "meaning", "english", "chinese", "example"],
    "yue": ["reading", "meaning", "english", "example"],
}
errors, warnings = [], []


def read(path, cols):
    with open(path, encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        if reader.fieldnames != cols:
            errors.append(f"{os.path.relpath(path, ROOT)}: header mismatch\n  got  {reader.fieldnames}\n  want {cols}")
            return []
        return list(reader)


DIAGRAM_TYPES = ("flowchart", "graph", "sequenceDiagram", "stateDiagram", "stateDiagram-v2", "classDiagram", "erDiagram",
                 "timeline", "mindmap", "xychart-beta", "quadrantChart", "journey", "gantt", "pie", "block-beta")

def check_diagram(where, img):
    """Knowledge-card diagrams: image = diagrams/<name>.mmd (Mermaid). Bilingual labels "English¦中文" inside double quotes."""
    path = os.path.join(ROOT, img)
    if not os.path.exists(path): errors.append(f"{where}: diagram/image file missing: {img}"); return
    if not img.endswith(".mmd"): return
    if not img.startswith("diagrams/"): errors.append(f"{where}: diagrams live in diagrams/<name>.mmd")
    src = open(path, encoding="utf-8").read()
    body = [l.strip() for l in src.splitlines() if l.strip() and not l.strip().startswith("%%")]
    if body and body[0] == "---":  # front-matter config block
        body = body[body.index("---", 1) + 1:] if "---" in body[1:] else []
    if not body or not body[0].split()[0] in DIAGRAM_TYPES: errors.append(f"{img}: first line must be a Mermaid diagram type, e.g. flowchart TD")
    for i, line in enumerate(src.splitlines(), 1):
        if line.strip().startswith("%%"): continue
        if line.count('"') % 2: errors.append(f"{img} line {i}: unbalanced double quotes")
        outside = re.sub(r'"[^"]*"', "", line)
        if "¦" in outside: errors.append(f"{img} line {i}: put \"English¦中文\" labels inside double quotes")

def norm(s):
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    return re.sub(r"[\s\-–—_'’\".,，。、!！?？:：;；()（）\[\]【】「」《》~～·…/]", "", s)


def word_len(kw):
    """English: words; Chinese: characters (CJK chars count, ignoring spaces)."""
    cjk = len(re.findall(r"[一-鿿]", kw))
    return cjk if cjk else len(kw.split())


decks = read(f"{ROOT}/data/decks.csv", DECK_COLS)
folders = {r["tag"] for r in csv.DictReader(open(f"{ROOT}/data/folders.csv", encoding="utf-8"))}
specs = {r["id"] for r in csv.DictReader(open(f"{ROOT}/data/image_specs.csv", encoding="utf-8"))}
codes = set()
total_cards = total_q = 0

for d in decks:
    code, kind = d["code"], d["kind"]
    if code in codes: errors.append(f"decks.csv: duplicate code {code}")
    codes.add(code)
    if kind not in ("language", "knowledge", "leetcode"): errors.append(f"decks.csv {code}: kind must be language, knowledge or leetcode")
    htags = [t for t in d["tags"].split() if "::" in t]
    if not htags: errors.append(f"decks.csv {code}: needs at least one folder tag like language::chinese or tech::system-design")
    for t in htags:
        parts = t.split("::")
        for i in range(1, len(parts) + 1):
            if "::".join(parts[:i]) not in folders:
                errors.append(f"decks.csv {code}: folder tag '{'::'.join(parts[:i])}' has no row in folders.csv")
    path = f"{ROOT}/data/cards/{code}.csv"
    if not os.path.exists(path): errors.append(f"missing data/cards/{code}.csv"); continue

    if kind == "language":
        rows = read(path, VOCAB_COLS); total_cards += len(rows)
        ids, fronts = set(), set()
        for n, r in enumerate(rows, start=2):
            where = f"cards/{code}.csv line {n} ({r['id']} {r['front']})"
            if r["deck"] != d["deck"]: errors.append(f"{where}: deck should be '{d['deck']}'")
            if not re.fullmatch(rf"{re.escape(code)}-(\d{{4}}|u[0-9a-z]+)", r["id"]): errors.append(f"{where}: id should look like {code}-0001")
            if r["id"] in ids: errors.append(f"{where}: duplicate id")
            if r["front"] in fronts: errors.append(f"{where}: duplicate card")
            ids.add(r["id"]); fronts.add(r["front"])
            for f in VOCAB_REQUIRED.get(d["language"], []):
                if not r[f].strip(): errors.append(f"{where}: missing {f}")
            if not r["gloss"].strip(): errors.append(f"{where}: missing gloss")
            elif len(r["gloss"]) > 80: warnings.append(f"{where}: gloss is long ({len(r['gloss'])} chars)")
            if not r["answer"].strip() and not re.search(r" vs | / |……|XX|\.\.\.|dump", r["front"]):
                errors.append(f"{where}: missing answer")
            for a in filter(None, r["answer"].split("|")):
                if re.search(r"[（(]", a): warnings.append(f"{where}: answer '{a}' still has brackets")
            if code == "en-word" and not (r["reading"].startswith("/") and r["pronunciation"]):
                errors.append(f"{where}: English words need /IPA/ in reading and a respelling in pronunciation")
            if code in ("zh-phrase", "zh-chengyu") and not r["breakdown"].strip(): errors.append(f"{where}: 成语/俗语 cards need a breakdown")
            if d["reading_type"] == "jyutping" and r["reading"] and not re.fullmatch(r"[a-z]+[1-6]( [a-z]+[1-6])*(（.*）)?", r["reading"]):
                warnings.append(f"{where}: jyutping looks unusual: {r['reading']}")
            if "topic::" not in r["tags"]: warnings.append(f"{where}: no topic:: tag")
            if r["image"]:
                if not os.path.exists(os.path.join(ROOT, r["image"])): warnings.append(f"{where}: image file missing: {r['image']}")
                if r["id"] not in specs and r["image"].endswith(f"{r['id']}.svg"): warnings.append(f"{where}: no row in image_specs.csv")
        continue

    # ---- knowledge / leetcode deck ----
    lc = kind == "leetcode"
    if not d["source_title"] and not d["source_url"] and not lc: warnings.append(f"decks.csv {code}: knowledge deck without a source")
    points = read(path, LC_COLS if lc else POINT_COLS); total_cards += len(points)
    qpath = f"{ROOT}/data/questions/{code}.csv"
    questions = read(qpath, QUESTION_COLS) if os.path.exists(qpath) else []
    if not questions and (points or not lc): errors.append(f"missing or empty data/questions/{code}.csv")
    total_q += len(questions)
    by_card = {}
    for q in questions: by_card.setdefault(q["card_id"], []).append(q)
    pids = set()
    if lc:
        for n, p in enumerate(points, start=2):
            where = f"cards/{code}.csv line {n} ({p['id']} {p['title_en']})"
            if p["deck"] != d["deck"]: errors.append(f"{where}: deck should be '{d['deck']}'")
            if not re.fullmatch(rf"{re.escape(code)}-\d{{4}}", p["id"]): errors.append(f"{where}: id should look like {code}-0001")
            if p["id"] in pids: errors.append(f"{where}: duplicate id")
            pids.add(p["id"])
            for f in ["number", "title_en", "title_zh", "difficulty", "url", "points_en", "points_zh", "code"]:
                if not p[f].strip(): errors.append(f"{where}: missing {f}")
            if p["difficulty"] not in ("Easy", "Medium", "Hard"): errors.append(f"{where}: difficulty must be Easy, Medium or Hard")
            if len(p["points_en"].split("|")) != len(p["points_zh"].split("|")): errors.append(f"{where}: points_en and points_zh need the same number of items")
            if p["code"].count("⟦") != p["code"].count("⟧") or "⟦" not in p["code"]: errors.append(f"{where}: code needs balanced ⟦…⟧ blanks (at least one)")
            if bool(p["explanation_en"].strip()) != bool(p["explanation_zh"].strip()): errors.append(f"{where}: explanation must be in both languages")
            qs = by_card.get(p["id"], [])
            if not 1 <= len(qs) <= 3: errors.append(f"{where}: needs 1–3 questions (has {len(qs)})")
    for n, p in enumerate([] if lc else points, start=2):
        where = f"cards/{code}.csv line {n} ({p['id']} {p['title_en']})"
        if p["deck"] != d["deck"]: errors.append(f"{where}: deck should be '{d['deck']}'")
        if not re.fullmatch(rf"{re.escape(code)}-\d{{4}}", p["id"]): errors.append(f"{where}: id should look like {code}-0001")
        if p["id"] in pids: errors.append(f"{where}: duplicate id")
        pids.add(p["id"])
        for f in ["title_en", "title_zh", "path_en", "path_zh", "keywords_en", "keywords_zh", "points_en", "points_zh"]:
            if not p[f].strip(): errors.append(f"{where}: missing {f}")
        ke, kz = p["keywords_en"].split("|"), p["keywords_zh"].split("|")
        pe, pz = p["points_en"].split("|"), p["points_zh"].split("|")
        if len(ke) != len(kz): errors.append(f"{where}: keywords_en and keywords_zh need the same number of items")
        if len(pe) != len(pz): errors.append(f"{where}: points_en and points_zh need the same number of items")
        if not 2 <= len(ke) <= 5: warnings.append(f"{where}: use 2–5 keywords (has {len(ke)})")
        for k in ke:
            if word_len(k) > 3: errors.append(f"{where}: keyword '{k}' is over 3 words")
        for k in kz:
            if word_len(k) > 8: errors.append(f"{where}: keyword '{k}' is over 8 characters")
        if bool(p["explanation_en"].strip()) != bool(p["explanation_zh"].strip()):
            errors.append(f"{where}: explanation must be in both languages")
        if "topic::" not in p["tags"]: warnings.append(f"{where}: no topic:: tag")
        for img in filter(None, (x.strip() for x in p["image"].split("|"))):
            check_diagram(where, img)
        qs = by_card.get(p["id"], [])
        if not 1 <= len(qs) <= 3: errors.append(f"{where}: needs 1–3 questions (has {len(qs)})")
        # keywords must not give away an answer
        kw_text = norm(" ".join(ke + kz))
        for q in qs:
            if q["qtype"] in ("fill_blank", "mcq"):
                for a in filter(None, (q["answer"] + "|" + q["answer_zh"]).split("|")):
                    if len(norm(a)) >= 3 and norm(a) in kw_text:
                        errors.append(f"{where}: keyword reveals the answer '{a}' of {q['id']}")
    qids = set()
    for n, q in enumerate(questions, start=2):
        where = f"questions/{code}.csv line {n} ({q['id']})"
        if q["id"] in qids: errors.append(f"{where}: duplicate id")
        qids.add(q["id"])
        if q["card_id"] not in pids: errors.append(f"{where}: card_id {q['card_id']} not in cards/{code}.csv")
        t = q["qtype"]
        if t not in QTYPES: errors.append(f"{where}: qtype must be one of {sorted(QTYPES)}"); continue
        if not q["prompt_en"].strip() or not q["prompt_zh"].strip(): errors.append(f"{where}: prompt needs English and Chinese")
        if t == "code_fill":
            if not lc: errors.append(f"{where}: code_fill questions belong to leetcode decks")
            continue
        if lc: continue
        if not q["quote"].strip(): errors.append(f"{where}: missing quote (verbatim text, or a § section locator for copyrighted sources)")
        if not q["quote_zh"].strip(): warnings.append(f"{where}: missing quote_zh (translation, or the Chinese § locator)")
        elif q["quote"].strip().startswith("§") != q["quote_zh"].strip().startswith("§"):
            errors.append(f"{where}: quote and quote_zh must both be § locators or both be text")
        if t == "fill_blank":
            if "___" not in q["prompt_en"] or "___" not in q["prompt_zh"]: errors.append(f"{where}: fill_blank prompts need ___ in both languages")
            if not q["answer"].strip() or not q["answer_zh"].strip(): errors.append(f"{where}: fill_blank needs English AND Chinese accepted answers")
        elif t == "mcq":
            ce, cz = q["choices_en"].split("|"), q["choices_zh"].split("|")
            if len(ce) < 3 or len(ce) != len(cz): errors.append(f"{where}: mcq needs ≥3 choices, same count in both languages")
            if q["answer"] not in ce: errors.append(f"{where}: mcq answer must be one of choices_en")
            elif cz[ce.index(q["answer"])] != q["answer_zh"]: errors.append(f"{where}: answer_zh must be the matching choices_zh item")
        elif t == "true_false":
            if q["answer"] not in ("true", "false"): errors.append(f"{where}: true_false answer must be true or false")
        else:
            if not q["answer"].strip() or not q["answer_zh"].strip(): errors.append(f"{where}: model answer needs English and Chinese")

# data/daily.json — per-deck daily new-card quota
dpath = os.path.join(ROOT, "data", "daily.json")
if not os.path.exists(dpath):
    warnings.append("data/daily.json missing — every deck uses 20 new cards/day")
else:
    try:
        import json
        daily = json.load(open(dpath, encoding="utf-8"))
        isint = lambda v: isinstance(v, int) and not isinstance(v, bool) and v >= 0
        if not isint(daily.get("default")): errors.append("daily.json: default must be a whole number ≥ 0")
        if "decks" in daily: errors.append("daily.json: per-deck 'decks' was replaced by per-folder 'folders'")
        dd = daily.get("folders", {})
        used = set()
        listed = dd if isinstance(dd, dict) else {}
        for d in decks:
            ft = [t for t in d["tags"].split() if "::" in t]
            if not ft: continue
            parts = ft[0].split("::")
            pref = ["::".join(parts[:i]) for i in range(len(parts), 0, -1)]
            used.add(next((x for x in pref if x in listed), "::".join(parts[:2])))
        if not isinstance(dd, dict): errors.append("daily.json: folders must be an object {folder tag: number}")
        else:
            for k, v in dd.items():
                if k not in folders: errors.append(f"daily.json: folder '{k}' has no row in folders.csv")
                elif k not in used: warnings.append(f"daily.json: no deck is in folder '{k}'")
                if not isint(v): errors.append(f"daily.json: {k} must be a whole number ≥ 0")
            for k in sorted(used - set(dd)): warnings.append(f"daily.json: folder '{k}' not listed — uses default")
    except ValueError as e:
        errors.append(f"daily.json: invalid JSON ({e})")

# data/moved_ids.csv — cards moved to another deck (old id → new id; the app migrates progress)
mpath = os.path.join(ROOT, "data", "moved_ids.csv")
if os.path.exists(mpath):
    all_ids = set()
    for f in glob.glob(os.path.join(ROOT, "data", "cards", "*.csv")):
        all_ids |= {r["id"] for r in csv.DictReader(open(f, encoding="utf-8"))}
    for r in csv.DictReader(open(mpath, encoding="utf-8")):
        if r["old_id"] in all_ids: errors.append(f"moved_ids.csv: old id {r['old_id']} is still (or again) used by a card — never reuse ids")
        if r["new_id"] not in all_ids: errors.append(f"moved_ids.csv: new id {r['new_id']} has no card")

for w in warnings: print("warn:", w)
for e in errors: print("ERROR:", e)
print(f"{len(decks)} decks · {total_cards} cards · {total_q} questions · {len(errors)} errors · {len(warnings)} warnings")
sys.exit(1 if errors else 0)
