"""Bulk-import MedlinePlus health topics into OmniMed's evidence index.

1. Download the "MedlinePlus Health Topic XML" (or the compressed .zip) from
   https://medlineplus.gov/xml.html
2. STOP the backend (local Qdrant allows one process at a time).
3. From the backend root:
     python import_medlineplus.py path/to/mplus_topics_YYYY-MM-DD.xml
     python import_medlineplus.py path/to/file.xml --only troponin,kidney,heart attack --limit 50
"""
import argparse, hashlib, html, re, sys, zipfile
import xml.etree.ElementTree as ET

BATCH_TOPICS = 40  # batch by topic so each topic's chunks stay together (categories live in chunk 0)


def html_to_text(raw: str) -> str:
    s = html.unescape(raw or "")
    s = re.sub(r"(?i)<\s*li[^>]*>", "\n- ", s)
    s = re.sub(r"(?i)</\s*(p|ul|ol|div|h\d)\s*>|<\s*br\s*/?>", "\n\n", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = re.sub(r"[ \t]+", " ", s)
    return re.sub(r"\n{3,}", "\n\n", s).strip()


def load_xml(path: str) -> ET.Element:
    if path.lower().endswith(".zip"):
        with zipfile.ZipFile(path) as z:
            name = next(n for n in z.namelist() if n.lower().endswith(".xml"))
            return ET.fromstring(z.read(name))
    return ET.parse(path).getroot()


def parse_topics(root: ET.Element):
    """Yield dicts in the 'Medical topic / Alternative names / Categories / Summary' format
    that vector_store.clean_body / parse_categories already understand."""
    for t in root.iter("health-topic"):
        if (t.get("language") or "English").lower() != "english":
            continue
        title, url = (t.get("title") or "").strip(), (t.get("url") or "").strip()
        body = html_to_text(t.findtext("full-summary") or "")
        if not title or not body:
            continue
        also = ", ".join(a.text.strip() for a in t.findall("also-called") if a.text and a.text.strip())
        groups = ", ".join(g.text.strip() for g in t.findall("group") if g.text and g.text.strip())
        topic_id = t.get("id") or hashlib.sha1((url or title).encode()).hexdigest()[:12]
        text = (f"Medical topic: {title}\nAlternative names: {also or 'Not provided'}\n"
                f"Categories: {groups or 'Not provided'}\nSummary: {body}")
        yield {"id": topic_id, "title": title, "url": url, "text": text}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("xml_path")
    ap.add_argument("--only", default="", help="comma-separated keywords; keep topics whose title/text match")
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()
    keys = [k.strip().lower() for k in args.only.split(",") if k.strip()]

    topics = [t for t in parse_topics(load_xml(args.xml_path))
              if not keys or any(k in (t["title"] + " " + t["text"]).lower() for k in keys)]
    if args.limit:
        topics = topics[: args.limit]
    print(f"{len(topics)} topics selected.")
    if not topics:
        sys.exit(0)

    # heavy imports only after parsing succeeds (loads the embedding model)
    from app.services.evidence.chunker import build_chunks
    from app.services.evidence.vector_store import initialize_collection, index_chunks
    initialize_collection()

    total = 0
    for i in range(0, len(topics), BATCH_TOPICS):
        chunks = []
        for t in topics[i : i + BATCH_TOPICS]:
            chunks += build_chunks(
                text=t["text"], document_id=f"medlineplus-{t['id']}", title=t["title"],
                source="MedlinePlus",
                metadata={"document_type": "clinical_reference", "source_type": "medlineplus",
                          "url": t["url"]},
            )
        total += index_chunks(chunks)
        print(f"  {min(i + BATCH_TOPICS, len(topics))}/{len(topics)} topics, {total} chunks indexed")
    print("Done. Data is from MedlinePlus.gov.")


if __name__ == "__main__":
    main()