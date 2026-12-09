from app.services.evidence.evidence import search_evidence
for q in ["creatinine kidney function", "type 2 diabetes HbA1c", "hypertension"]:
    print("\n", q)
    for r in search_evidence(q, top_k=3):
        print("  ", r["title"], "|", r["source"], "|", round(r["score"], 2), r["matched_terms"])