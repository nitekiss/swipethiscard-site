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
6. Structured data (JSON-LD) says nothing the page does not. The site's
   questions live on one page, faq.html (D-242): it alone carries a FAQPage
   block, with the same questions and answers, word for word and in order.
   Any other page may show some of those questions, word for word, without
   markup, and links to /faq. The app block's description is the meta
   description and every featureList item is printed on the page; rules 2
   and 4 apply.
7. llms.txt keeps to the same rules: the condition line beside every
   days-to-pay claim, no banned words, the Apple Watch wording, links only
   to allowed hosts, a link to every page, the FAQ's questions in the FAQ's
   order, and every price, "more than N" count and "planned for" date it
   states is printed on the home page (counts may be on faq.html instead;
   faq.html's prices and dates must be on the home page too).
8. The one list of pages (api/_lib/site-pages.json, D-242) names every page,
   sitemap.xml is drawn from it exactly, and each page's date moves when its
   words move: a fingerprint of each page's words (title, description and
   body, not the nav or footer) is pinned beside its date. Changed words with
   a pinned fingerprint fail until --stamp moves the date. The IndexNow job
   (api/indexnow.js) tells search engines about pages whose date is recent.

Exit status 1 on any failure.

To print the FAQPage mainEntity faq.html should carry (after editing it):
    python3 scripts/check-copy.py --faq faq.html
After any change to a page's words, move its date and redraw the sitemap:
    python3 scripts/check-copy.py --stamp
"""
import datetime
import hashlib
import html
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PAGES = sorted(ROOT.glob("*.html"))
MASTER = (ROOT / "copy" / "condition-line.txt").read_text(encoding="utf-8").strip()
FAQ_PAGE = ROOT / "faq.html"
SITE_PAGES = ROOT / "api" / "_lib" / "site-pages.json"
SITEMAP = ROOT / "sitemap.xml"

BANNED = ["free loan", "free money", "guaranteed", "float engine", "calculator", "what is float"]
LINK_HOSTS = {"www.swipethiscard.com", "swipethiscard.com", "swipethiscard.app", "reportaproblem.apple.com", "www.apple.com"}
NEAR = 1200  # characters: how far "next to" reaches, in the raw HTML

failures = []


def fail(page, msg):
    failures.append(f"{page.name}: {msg}")


def visible_text(raw):
    raw = re.sub(r"<!--.*?-->", " ", raw, flags=re.S)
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


# ---------- 6. structured data ----------

def words(s):
    s = html.unescape(s).lower().replace("\u2019", "'")
    return re.findall(r"[a-z0-9]+", s)


def contains_run(hay, needle):
    return (" " + " ".join(needle) + " ") in (" " + " ".join(hay) + " ")


FAQ_ITEM = re.compile(
    r'<details\b[^>]*>\s*<summary>(.*?)</summary>\s*<div class="ans">(.*?)</div>\s*</details>'
    r'|<article class="qa"[^>]*>\s*<h3>(.*?)</h3>\s*<div class="ans">(.*?)</div>\s*</article>',
    re.S,
)


def faq_items(raw):
    """The questions a page shows: folded (<details>) or open (<article class="qa">)."""
    raw = re.sub(r"<!--.*?-->", " ", raw, flags=re.S)
    items = []
    for m in FAQ_ITEM.finditer(raw):
        q_raw, a_raw = (m.group(1), m.group(2)) if m.group(1) is not None else (m.group(3), m.group(4))
        q = norm(re.sub(r"<svg\b.*?</svg>", "", q_raw, flags=re.S))
        a = re.sub(r"<svg\b.*?</svg>", "", a_raw, flags=re.S)
        a = re.sub(r"</b>\s*<p>", ": ", a)
        a = re.sub(r"</(p|li|div)>", " ", a)
        items.append((q, norm(a)))
    return items


def jsonld_nodes(page, raw):
    nodes = []
    for block in re.findall(r'<script type="application/ld\+json">(.*?)</script>', raw, re.S):
        try:
            data = json.loads(block)
        except ValueError as e:
            fail(page, f"JSON-LD does not parse: {e}")
            continue
        nodes.extend(data.get("@graph", [data]))
    return nodes


def strings(node):
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for v in node.values():
            yield from strings(v)
    elif isinstance(node, list):
        for v in node:
            yield from strings(v)


if len(sys.argv) == 3 and sys.argv[1] == "--faq":
    raw = (ROOT / sys.argv[2]).read_text(encoding="utf-8")
    print(json.dumps([
        {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}}
        for q, a in faq_items(raw)
    ], ensure_ascii=False, indent=2))
    sys.exit(0)

MASTER_FAQ = faq_items(FAQ_PAGE.read_text(encoding="utf-8")) if FAQ_PAGE.exists() else []
if not MASTER_FAQ:
    fail(FAQ_PAGE, "missing, or shows no questions")

for page in PAGES:
    raw = page.read_text(encoding="utf-8")
    page_words = words(visible_text(raw))
    nodes = jsonld_nodes(page, raw)
    for node in nodes:
        for value in strings(node):
            low = value.lower()
            for word in BANNED:
                if word in low:
                    fail(page, f"banned wording in JSON-LD: {word!r}")
            for m in re.finditer(r"Apple Watch", value):
                if not value[m.start():].startswith("Apple Watch: coming in a free update"):
                    fail(page, "JSON-LD Apple Watch claim not in the ruled wording")
    items = faq_items(raw)
    faqs = [n for n in nodes if n.get("@type") == "FAQPage"]
    if page != FAQ_PAGE:
        if faqs:
            fail(page, "FAQPage markup belongs on faq.html only (D-242)")
        for q, a in items:
            match = [fa for fq, fa in MASTER_FAQ if words(fq) == words(q)]
            if not match:
                fail(page, f"question not on faq.html, the one list: {q!r}")
            elif words(match[0]) != words(a):
                fail(page, f"answer differs from faq.html (question {q!r})")
        if items and 'href="/faq"' not in raw:
            fail(page, "shows questions but does not link to /faq")
        faqs = []
    elif len(faqs) != 1:
        fail(page, f"{len(items)} FAQs on the page but {len(faqs)} FAQPage blocks (want 1)")
    if faqs:
        entities = faqs[0].get("mainEntity", [])
        if len(entities) != len(items):
            fail(page, f"FAQPage has {len(entities)} questions, the page shows {len(items)}")
        for i, (ent, (q, a)) in enumerate(zip(entities, items), 1):
            if words(ent.get("name", "")) != words(q):
                fail(page, f"FAQPage question {i} differs from the page: {q!r}")
            if words(ent.get("acceptedAnswer", {}).get("text", "")) != words(a):
                fail(page, f"FAQPage answer {i} differs from the page (question {q!r})")
    meta = re.search(r'<meta name="description" content="([^"]*)"', raw)
    for app in (n for n in nodes if n.get("@type") in ("MobileApplication", "SoftwareApplication")):
        if not meta or app.get("description") != html.unescape(meta.group(1)):
            fail(page, "app JSON-LD description is not the meta description")
        for feature in app.get("featureList", []):
            if not contains_run(page_words, words(feature)):
                fail(page, f"featureList item not printed on the page: {feature!r}")

# ---------- 7. llms.txt ----------

LLMS = ROOT / "llms.txt"
if not LLMS.exists():
    fail(LLMS, "missing")
else:
    text = LLMS.read_text(encoding="utf-8")
    low = text.lower()
    home_text = visible_text((ROOT / "index.html").read_text(encoding="utf-8"))
    home_low = re.sub(r"\s+", " ", home_text.lower())
    # counts may be printed on the home page or on faq.html (the one list of answers)
    site_low = home_low + " " + re.sub(r"\s+", " ", visible_text(FAQ_PAGE.read_text(encoding="utf-8")).lower())
    if MASTER not in text:
        fail(LLMS, "condition line missing (copy it from copy/condition-line.txt)")
    cond_spans = [(m.start(), m.end()) for m in re.finditer(re.escape(MASTER), text)]
    for m in re.finditer(r"(days|time) to pay|interest[- ]free", low):
        if not any(abs(m.start() - s) < NEAR or abs(m.start() - e) < NEAR for s, e in cond_spans):
            fail(LLMS, f"timing claim without the condition line beside it (offset {m.start()})")
    for word in BANNED:
        if word in low:
            fail(LLMS, f"banned wording: {word!r}")
    for m in re.finditer(r"Apple Watch", text):
        if not text[m.start():].startswith("Apple Watch: coming in a free update"):
            fail(LLMS, "Apple Watch claim not in the ruled wording")
    for m in re.finditer(r"https?://([^/\s)>]+)", text):
        if m.group(1).lower() not in LINK_HOSTS:
            fail(LLMS, f"link to outside host: {m.group(1)}")
    for price in sorted(set(re.findall(r"\$\d+(?:\.\d\d)?", text))):
        if price not in home_text:
            fail(LLMS, f"price {price} is not printed on the home page")
    for phrase in sorted(set(re.findall(r"more than \d[\d,]*", low) + re.findall(r"planned for [a-z]+ \d{4}", low))):
        if phrase not in (home_low if phrase.startswith("planned") else site_low):
            fail(LLMS, f"{phrase!r} is not printed on the home page" + ("" if phrase.startswith("planned") else " or faq.html"))
    listed = re.search(r"^## Common questions\n\n((?:- .*\n?)+)", text, re.M)
    if not listed:
        fail(LLMS, "no '## Common questions' list (the questions on faq.html, in order)")
    elif [l[2:].strip() for l in listed.group(1).strip().splitlines()] != [q for q, _ in MASTER_FAQ]:
        fail(LLMS, "'## Common questions' differs from faq.html's questions (same words, same order)")
    # faq.html is held to the home page's numbers too
    faq_text = re.sub(r"\s+", " ", visible_text(FAQ_PAGE.read_text(encoding="utf-8")))
    for price in sorted(set(re.findall(r"\$\d+(?:\.\d\d)?", faq_text))):
        if price not in home_text:
            fail(FAQ_PAGE, f"price {price} is not printed on the home page")
    for phrase in sorted(set(re.findall(r"planned for [a-z]+ \d{4}", faq_text.lower()))):
        if phrase not in home_low:
            fail(FAQ_PAGE, f"{phrase!r} is not printed on the home page")

# ---------- 8. the one list of pages, the sitemap, and honest dates ----------

def page_fingerprint(raw):
    """The words a reader or a search engine sees: title, description, body (no nav, no footer)."""
    title = re.search(r"<title>(.*?)</title>", raw, re.S)
    desc = re.search(r'<meta name="description" content="([^"]*)"', raw)
    body = raw[raw.find("<body"):]
    body = re.sub(r"<(nav|footer)\b.*?</\1>", " ", body, flags=re.S | re.I)
    text = " ".join([title.group(1) if title else "", desc.group(1) if desc else "", visible_text(body)])
    text = re.sub(r"\s+", " ", html.unescape(text)).strip()
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def render_sitemap(site):
    out = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for p in site["pages"]:
        out += ["  <url>", f"    <loc>{site['site']}{p['path']}</loc>", f"    <lastmod>{p['lastmod']}</lastmod>",
                f"    <changefreq>{p['changefreq']}</changefreq>", f"    <priority>{p['priority']}</priority>", "  </url>"]
    return "\n".join(out + ["</urlset>", ""])


site = json.loads(SITE_PAGES.read_text(encoding="utf-8"))
listed_files = [p["file"] for p in site["pages"]]
for page in PAGES:
    if page.name not in listed_files:
        fail(page, "not in api/_lib/site-pages.json, the one list of pages")
for name in listed_files:
    if not (ROOT / name).exists():
        fail(SITE_PAGES, f"lists {name}, which does not exist")

if len(sys.argv) == 2 and sys.argv[1] == "--stamp":
    today = datetime.date.today().isoformat()
    for p in site["pages"]:
        fp = page_fingerprint((ROOT / p["file"]).read_text(encoding="utf-8"))
        if p.get("words") != fp:
            print(f"stamp: {p['path']} words changed, date {p['lastmod']} -> {today}")
            p["words"], p["lastmod"] = fp, today
    SITE_PAGES.write_text(json.dumps(site, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    SITEMAP.write_text(render_sitemap(site), encoding="utf-8")
    print("stamp: api/_lib/site-pages.json and sitemap.xml written; now run the check again")
    sys.exit(0)

for p in site["pages"]:
    f = ROOT / p["file"]
    if f.exists() and p.get("words") != page_fingerprint(f.read_text(encoding="utf-8")):
        fail(f, f"its words changed but its date ({p['lastmod']}) did not: run --stamp")
if SITEMAP.read_text(encoding="utf-8") != render_sitemap(site):
    fail(SITEMAP, "not drawn from api/_lib/site-pages.json: run --stamp")
if LLMS.exists():
    for p in site["pages"]:
        if f"]({site['site']}{p['path']})" not in LLMS.read_text(encoding="utf-8"):
            fail(LLMS, f"no link to {site['site']}{p['path']}")

if failures:
    print("check-copy: FAIL")
    for f in failures:
        print("  -", f)
    sys.exit(1)
print(f"check-copy: OK ({len(PAGES)} pages + llms.txt, {len(MASTER_FAQ)} questions on /faq, JSON-LD and dates in step, condition line: {MASTER[:40]}...)")
