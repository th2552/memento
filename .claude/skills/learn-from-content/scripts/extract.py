#!/usr/bin/env python3
"""Extract clean plain text from a file or URL for learn-from-content.

Usage:
    python3 extract.py <source> [--out PATH]

<source> is a local file path (.pdf, .docx, .pptx, .html/.htm, or plain
text/markdown) or an http(s):// URL. Writes clean plain text to --out
(default: <source-stem>.extracted.txt next to the source, or a slugged
name in the current directory for a URL) and prints a one-line summary.
"""
import argparse
import importlib
import re
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlparse


def _ensure(pip_name, import_name=None):
    import_name = import_name or pip_name
    try:
        return importlib.import_module(import_name)
    except ImportError:
        subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", pip_name])
        return importlib.import_module(import_name)


def _clean_whitespace(text):
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def extract_pdf(path):
    pypdf = _ensure("pypdf")
    reader = pypdf.PdfReader(str(path))
    pages = [page.extract_text() or "" for page in reader.pages]
    return _clean_whitespace("\n\n".join(pages))


def extract_docx(path):
    docx = _ensure("python-docx", "docx")
    doc = docx.Document(str(path))
    parts = [p.text for p in doc.paragraphs if p.text.strip()]
    for table in doc.tables:
        for row in table.rows:
            cells = [c.text.strip() for c in row.cells if c.text.strip()]
            if cells:
                parts.append(" | ".join(cells))
    return _clean_whitespace("\n\n".join(parts))


def extract_pptx(path):
    pptx = _ensure("python-pptx", "pptx")
    prs = pptx.Presentation(str(path))
    parts = []
    for i, slide in enumerate(prs.slides, 1):
        slide_lines = []
        for shape in slide.shapes:
            if shape.has_text_frame and shape.text_frame.text.strip():
                slide_lines.append(shape.text_frame.text.strip())
            if shape.has_table:
                for row in shape.table.rows:
                    cells = [c.text.strip() for c in row.cells if c.text.strip()]
                    if cells:
                        slide_lines.append(" | ".join(cells))
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame.text.strip():
            slide_lines.append("Notes: " + slide.notes_slide.notes_text_frame.text.strip())
        if slide_lines:
            parts.append(f"--- Slide {i} ---\n" + "\n".join(slide_lines))
    return _clean_whitespace("\n\n".join(parts))


_BOILERPLATE_TAGS = ("script", "style", "nav", "header", "footer", "aside", "noscript", "form", "svg")
_BLOCK_TAGS = ("p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "td", "th", "figcaption")


def _html_to_text(bs4, html):
    soup = bs4.BeautifulSoup(html, "html.parser")
    for tag in soup.find_all(_BOILERPLATE_TAGS):
        tag.decompose()
    main = soup.find("main") or soup.find("article") or soup.find(attrs={"role": "main"}) or soup.body or soup
    blocks = []
    for tag in main.find_all(_BLOCK_TAGS):
        text = tag.get_text(" ", strip=True)
        if text:
            blocks.append(text)
    if not blocks:
        text = main.get_text(" ", strip=True)
        if text:
            blocks.append(text)
    return _clean_whitespace("\n\n".join(blocks)), (soup.title.string.strip() if soup.title and soup.title.string else "")


_SENTENCE_FRAGMENT = re.compile(r"[A-Z][^{}<>]{25,400}[.!?]")


def _fallback_fragment_scrape(html):
    """For client-rendered pages: strip tags crudely and keep sentence-shaped runs."""
    text = re.sub(r"<script[^>]*>.*?</script>", " ", html, flags=re.S | re.I)
    text = re.sub(r"<style[^>]*>.*?</style>", " ", text, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"&nbsp;|&amp;|&lt;|&gt;|&quot;|&#39;", " ", text)
    text = re.sub(r"\s+", " ", text)
    fragments = _SENTENCE_FRAGMENT.findall(text)
    # De-dupe while preserving order; drop obvious code/junk (no spaces in a long run)
    seen, kept = set(), []
    for frag in fragments:
        frag = frag.strip()
        if frag in seen:
            continue
        if frag.count(" ") < 3:
            continue
        seen.add(frag)
        kept.append(frag)
    return _clean_whitespace("\n\n".join(kept))


_MIN_WORDS_BEFORE_FALLBACK = 150


def extract_url(url):
    requests = _ensure("requests")
    bs4 = _ensure("beautifulsoup4", "bs4")
    resp = requests.get(
        url,
        headers={"User-Agent": "Mozilla/5.0 (compatible; learn-from-content/1.0)"},
        timeout=20,
    )
    resp.raise_for_status()
    text, title = _html_to_text(bs4, resp.text)
    if len(text.split()) < _MIN_WORDS_BEFORE_FALLBACK:
        fallback = _fallback_fragment_scrape(resp.text)
        if len(fallback.split()) > len(text.split()):
            text = fallback
    return text, title


def extract_html_file(path):
    bs4 = _ensure("beautifulsoup4", "bs4")
    html = path.read_text(encoding="utf-8", errors="replace")
    text, _title = _html_to_text(bs4, html)
    if len(text.split()) < _MIN_WORDS_BEFORE_FALLBACK:
        fallback = _fallback_fragment_scrape(html)
        if len(fallback.split()) > len(text.split()):
            text = fallback
    return text


def _slugify(text, fallback="page"):
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower()
    return slug[:60] or fallback


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source")
    parser.add_argument("--out", default=None)
    args = parser.parse_args()

    source = args.source
    parsed = urlparse(source)
    is_url = parsed.scheme in ("http", "https")

    if is_url:
        text, title = extract_url(source)
        source_type = "url"
        source_link = source
        default_name = _slugify(title or parsed.netloc + parsed.path) + ".extracted.txt"
        out_path = Path(args.out) if args.out else Path.cwd() / default_name
    else:
        path = Path(source).expanduser().resolve()
        if not path.exists():
            print(f"ERROR: source not found: {path}", file=sys.stderr)
            sys.exit(1)
        source_link = path.as_uri()
        suffix = path.suffix.lower()
        if suffix == ".pdf":
            text, source_type = extract_pdf(path), "pdf"
        elif suffix == ".docx":
            text, source_type = extract_docx(path), "docx"
        elif suffix == ".pptx":
            text, source_type = extract_pptx(path), "pptx"
        elif suffix in (".html", ".htm"):
            text, source_type = extract_html_file(path), "html"
        else:
            text, source_type = _clean_whitespace(path.read_text(encoding="utf-8", errors="replace")), "text"
        out_path = Path(args.out) if args.out else path.with_suffix("").with_suffix(".extracted.txt")

    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(text, encoding="utf-8")

    word_count = len(text.split())
    print(f"Extracted {word_count} words from {source_type} source -> {out_path}")
    print(f"Source link: {source_link}")
    if word_count < 50:
        print("WARNING: extraction looks very thin - check the source and output before writing questions.", file=sys.stderr)


if __name__ == "__main__":
    main()
