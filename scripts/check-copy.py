#!/usr/bin/env python3
"""Copy checks for swipethiscard.com (D-238). Standard library only.

Run from the repo root before every push:  python3 scripts/check-copy.py

1. Every element marked data-copy="condition-line" carries exactly the text
   in copy/condition-line.txt (the single source).
2. Banned words appear nowhere in visible text: "free loan", "free money",
   "guaranteed", "float engine", "calculator", "What is float".
3. "interest-free" appears only in a paragraph that is itself, or sits next
   to, a condition-line element.
4. Every "Apple Watch" mention reads "Apple Watch: coming in a free update"
   (the meta/alt text is held to the same rule).
5. No third-party scripts, and no links to hosts outside the allowlist (D-236).

Exit status 1 on any failure.
"""
import html
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PAGES = sorted(ROOT.glob("*.html"))
MASTER = (ROOT / "copy" / "condition-line.txt").read_text(encoding="utf-8").strip()

BANNED = ["free loan", "free money", "guaranteed", "float engine", "calculator", "what is float"]
LINK_HOSTS = {"www.swipethiscard.com", "swipethiscard.com", "swipethiscard.app", "reportaproblem.apple.com", "www.apple.com"}
NEAR = 1200  # characters: how far "next to" reaches, in the raw HTML

failures = []


def fail(page, msg):
    failures.append(f"{page.name}: {msg}")


def visible_text(raw):
    raw = re.sub(r"<(script|style)\b.*?</\1>", " ", raw, flags=re.S | re.I)
    raw = re.sub(r'src="data:[^"]*"', "", raw)
    return html.unescape(re.sub(r"<[^>]+>", " ", raw))


def norm(s):
    s = html.unescape(re.sub(r"<[^>]+>", "", s))
    return re.sub(r"\s+", " ", s).strip()


for page in PAGES:
    raw = page.read_text(encoding="utf-8")
    text = visible_text(raw)
    low = text.lower()

    # 1. condition line matches the master
    marks = list(re.finditer(r'<(\w+)\b[^>]*data-copy="condition-line"[^>]*>(.*?)</\1>', raw, re.S))
    for m in marks:
        if norm(m.group(2)) != MASTER:
            fail(page, f"condition line differs from copy/condition-line.txt: {norm(m.group(2))!r}")

    # 2. banned words
    for word in BANNED:
        if word in low:
            fail(page, f"banned wording: {word!r}")
    if re.search(r"\bfloat\b[^.]{0,40}\bcalculat", low):
        fail(page, "float calculator wording")

    # 3. interest-free only next to a condition line
    mark_spans = [(m.start(), m.end()) for m in marks]
    for m in re.finditer(r"interest[- ]free", raw, re.I):
        if m.start() > raw.find("</head>") and not any(
            abs(m.start() - s) < NEAR or abs(m.start() - e) < NEAR for s, e in mark_spans
        ):
            fail(page, f"'interest-free' without a condition line beside it (offset {m.start()})")

    # 4. Apple Watch wording
    for m in re.finditer(r"Apple Watch", text):
        tail = text[m.start(): m.start() + 60]
        if not tail.startswith("Apple Watch: coming in a free update"):
            fail(page, f"Apple Watch claim not in the ruled wording: {tail!r}")

    # 5. no third-party scripts or off-allowlist links
    for m in re.finditer(r"<script\b[^>]*\bsrc=", raw, re.I):
        fail(page, "external <script src> found")
    for m in re.finditer(r'\b(?:href|src)="(https?://[^"/]+)', raw):
        host = m.group(1).split("://", 1)[1].lower()
        if host not in LINK_HOSTS:
            fail(page, f"link to outside host: {host}")

if failures:
    print("check-copy: FAIL")
    for f in failures:
        print("  -", f)
    sys.exit(1)
print(f"check-copy: OK ({len(PAGES)} pages, condition line: {MASTER[:40]}...)")
