"""Run once from the backend root:  python seed_evidence.py
Indexes short reference notes so troponin / MI / kidney queries have evidence.
These are brief paraphrased notes for testing; replace with MedlinePlus text for real use."""
from app.services.evidence.evidence import index_text_evidence

DOCS = [
    ("Troponin Test", "OmniMed seed notes",
     "A troponin test measures the level of troponin proteins in the blood. Troponin is released into the blood "
     "when heart muscle is damaged. High sensitivity troponin tests detect small amounts of cardiac troponin. "
     "Elevated troponin suggests myocardial injury. A rise or fall across serial troponin tests over several hours "
     "supports acute myocardial injury, and results are interpreted together with symptoms and ECG findings."),
    ("Heart Attack (Myocardial Infarction)", "OmniMed seed notes",
     "A heart attack, or myocardial infarction, happens when blood flow to part of the heart muscle is blocked, "
     "damaging cardiac muscle. Chest discomfort is a common symptom. Evaluation usually includes an ECG and serial "
     "troponin blood tests. Elevated troponin can also occur with other causes of myocardial injury, so diagnosis "
     "depends on clinical assessment."),
    ("Acute Coronary Syndrome", "OmniMed seed notes",
     "Acute coronary syndrome describes conditions with sudden reduced blood flow to the heart, including unstable "
     "angina and myocardial infarction. Chest pain or discomfort, ECG changes and a rising troponin level are key "
     "findings that clinicians review. Hypertension and diabetes are risk factors."),
    ("Acute Kidney Injury and Creatinine", "OmniMed seed notes",
     "Creatinine is a waste product filtered by the kidneys. A rise in serum creatinine over hours to days can "
     "indicate reduced kidney function or acute kidney injury. The estimated glomerular filtration rate, eGFR, is "
     "calculated from creatinine, age and sex. Kidney function affects medication choices such as metformin."),
]

for title, source, text in DOCS:
    print(index_text_evidence(title, source, text, {"document_type": "clinical_reference"}))