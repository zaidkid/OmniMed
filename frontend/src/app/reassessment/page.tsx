"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, CheckCircle2, LoaderCircle, ShieldCheck, UploadCloud } from "lucide-react";

import Shell from "../../components/Shell";
import { API, api } from "../../components/Ui";

type Obj = Record<string, unknown>;
type TimelineEvent = { timestamp: string; type: string; name: string; value?: unknown; unit?: string; source?: string };
type PatientState = {
  patient_id: string;
  age: number;
  sex: string;
  conditions: string[];
  medications: string[];
  allergies: string[];
  symptoms: string[];
  vitals: Obj;
  timeline: TimelineEvent[];
  missing_information: string[];
  notes: string[];
  updated_at?: string;
};
type ReassessmentResult = {
  patient_id: string;
  changed_items: Obj[];
  care_plan_impact: string;
  rationale: string[];
  reassessment_questions: string[];
  evidence: Obj[];
  safety_note: string;
};
type Decision = "accepted" | "edit" | "dismissed";
type Busy = "patient" | "upload" | "vision" | "compare" | "decision";
type ErrorScope = "load" | "upload" | "review" | "decision";
type UploadResult = { document_id: string; structured_report?: unknown; extracted_text?: string; text_preview?: string; filename?: string; characters_extracted?: number; vision_available?: boolean; vision_model?: string | null };
type VisionResult = { summary: string; observed_features: string[]; image_quality: string; possible_modality: string; uncertainties: string[]; clinician_review_questions: string[]; model: string };
type ExtractedFacts = { conditions: string[]; medications: string[]; allergies: string[]; symptoms: string[]; vitals: Record<string, string>; labs: { name: string; value: string; unit: string }[]; clinical_notes: string[]; extraction_warning?: string };
type ReviewForm = {
  conditions: string; medications: string; allergies: string; symptoms: string;
  blood_pressure: string; heart_rate: string; spo2: string; temperature: string;
  respiratory_rate: string; labs: string; clinical_note: string;
};

const LIST_FIELDS = ["conditions", "medications", "allergies", "symptoms"] as const;
const VITAL_FIELDS = [
  ["blood_pressure", "Blood pressure", "120/80"],
  ["heart_rate", "Heart rate (bpm)", "72"],
  ["spo2", "SpO₂ (%)", "98"],
  ["temperature", "Temperature", "37.0"],
  ["respiratory_rate", "Respiratory rate", "16"],
] as const;
const ACCEPTED_EXTENSIONS = [".pdf", ".txt", ".md", ".csv", ".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".webp"];

const CSS = `
.rr{max-width:1120px;margin:0 auto;padding:28px 24px 48px;color:#172554}
.rr *{box-sizing:border-box}
.rr p,.rr h1,.rr h2,.rr h3,.rr ul{margin:0}
.rr p{line-height:1.6}
.rr h1{font-size:clamp(25px,3vw,34px);font-weight:800;letter-spacing:-.04em;line-height:1.15}
.rr h2{font-size:16px;font-weight:750;line-height:1.35}
.rr h3{font-size:13px;font-weight:750;color:#1e293b;margin:22px 0 4px}
.rr ul{padding-left:18px;font-size:13px;line-height:1.6;color:#334155}
.rr li+li{margin-top:4px}
.rr code{padding:1px 5px;border-radius:4px;background:#eef2f7;font-size:11px;font-weight:600}

.rr-head{display:flex;justify-content:space-between;gap:16px 20px;align-items:flex-end;flex-wrap:wrap;margin-bottom:22px}
.rr-back{display:inline-flex;align-items:center;gap:7px;color:#64748b;text-decoration:none;font-size:12px;font-weight:650;margin-bottom:14px}
.rr-back:hover{color:#2376f5}
.rr-eyebrow{font-size:10px;letter-spacing:.09em;font-weight:800;color:#6480aa;margin-bottom:6px!important}
.rr-sub{margin-top:6px!important;color:#64748b;font-size:13px}
.rr-badge{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:999px;background:#eff6ff;color:#1d4ed8;font-size:11px;font-weight:700;white-space:nowrap}
.rr-muted{color:#64748b;font-size:12px}
.rr-card{background:#fff;border:1px solid #e1e9f3;border-radius:15px;padding:21px;margin-bottom:15px;box-shadow:0 2px 8px #18376308}
.rr-card>.rr-muted{margin-top:4px}
.rr-row{display:flex;align-items:center;justify-content:space-between;gap:8px 14px;flex-wrap:wrap}

.rr input:not([type=checkbox]),.rr textarea{width:100%;border:1px solid #d7e1ee;border-radius:9px;padding:9px 12px;color:#1e293b;background:#fff;font:inherit;font-size:13px}
.rr textarea{min-height:84px;resize:vertical;line-height:1.5}
.rr input:not([type=checkbox]):focus,.rr textarea:focus{outline:none;border-color:#2376f5;box-shadow:0 0 0 3px #bfdbfe80}
.rr input:disabled,.rr textarea:disabled{background:#f8fafc;color:#94a3b8}
.rr input[type=checkbox]{width:16px;height:16px;margin:2px 0 0;flex:none;accent-color:#2376f5}

.rr button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:38px;padding:9px 14px;border:1px solid #d6e0ee;border-radius:9px;background:#fff;color:#334155;font:inherit;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap}
.rr button:hover:not(:disabled){border-color:#9db8e0;background:#f8fbff}
.rr button.primary{border-color:#2376f5;background:#2376f5;color:#fff}
.rr button.primary:hover:not(:disabled){background:#1765dc}
.rr button:focus-visible{outline:3px solid #bfdbfe;outline-offset:2px}
.rr button:disabled{opacity:.55;cursor:not-allowed}

.rr-form{display:grid;grid-template-columns:minmax(220px,1fr) auto;gap:10px;margin-top:14px}
.rr-ok{margin-top:10px!important;display:flex;align-items:center;gap:6px;color:#166534;font-size:12px;font-weight:600}

.rr-upload{min-height:150px;width:100%;margin-top:14px;padding:22px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;border:1.5px dashed #b9cdec;border-radius:14px;background:#f8fbff;color:#2376f5;text-align:center;cursor:pointer;transition:background .16s,border-color .16s}
.rr-upload:hover,.rr-upload--dragging{border-color:#2376f5;background:#eff6ff}
.rr-upload:focus-visible{outline:3px solid #bfdbfe;outline-offset:2px}
.rr-upload[aria-disabled=true]{cursor:progress;opacity:.7}
.rr-upload strong{font-size:14px}
.rr-upload span{font-size:12px;color:#64748b}
.rr-upload-help{display:flex;flex-wrap:wrap;gap:4px 18px;margin-top:8px;font-size:11px;color:#64748b}
.rr-file-info{display:flex;align-items:center;gap:11px;margin-top:14px;padding:12px 14px;border:1px solid #dbe7f5;border-radius:11px;background:#f8fbff}
.rr-file-info>div{flex:1;min-width:0}
.rr-file-info strong{display:block;overflow-wrap:anywhere;font-size:13px}
.rr-file-info p{margin-top:2px!important;font-size:11px;color:#64748b}

.rr-progress{margin-top:12px!important;color:#2563eb;font-size:12px;display:flex;align-items:center;gap:8px}
.rr-spin{animation:rr-spin 1s linear infinite;flex:none}
@keyframes rr-spin{to{transform:rotate(360deg)}}
.rr-error{display:flex;align-items:flex-start;gap:8px;margin-top:12px!important;padding:10px 12px;background:#fff1f2;color:#b91c1c;border:1px solid #fecaca;border-radius:9px;font-size:12px}
.rr-error svg{flex:none;margin-top:2px}
.rr-note{margin-top:12px!important;padding:10px 12px;background:#fffbeb;color:#92400e;border:1px solid #fde68a;border-radius:9px;font-size:12px}
.rr-info{margin-top:10px!important;font-size:12px;color:#475569}

.rr-panel{margin-top:12px;padding:14px 15px;border:1px solid #bfdbfe;border-radius:11px;background:#eff6ff;font-size:13px}
.rr-panel p{margin-top:6px!important}
.rr-panel h3{margin-top:12px}
.rr-panel small{display:block;margin-top:10px;color:#64748b;font-size:11px}
.rr-details{margin-top:12px}
.rr-details summary{cursor:pointer;color:#2563eb;font-size:12px;font-weight:700}
.rr-report-text{white-space:pre-wrap;max-height:260px;overflow:auto;margin:8px 0 0;padding:12px;border-radius:9px;background:#f8fafc;color:#475569;font:12px/1.6 ui-monospace,monospace}

.rr-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-top:10px}
.rr-vitals{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin-top:10px}
.rr-field{display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:700;color:#475569}
.rr-field.full{margin-top:14px}
.rr-hint{font-weight:500;color:#94a3b8}
.rr-check{display:flex;gap:9px;align-items:flex-start;margin-top:18px;padding:12px 14px;border:1px solid #e1e9f3;border-radius:10px;background:#fbfdff;font-size:12px;line-height:1.5;color:#475569;cursor:pointer}
.rr-actions{display:flex;flex-wrap:wrap;gap:9px;margin-top:14px}

.rr-table{margin-top:14px;border:1px solid #e1e9f3;border-radius:11px;overflow:hidden}
.rr-change{display:grid;grid-template-columns:minmax(120px,.6fr) 1fr 1fr;gap:12px;padding:11px 14px;border-top:1px solid #edf1f7;font-size:12px}
.rr-change:first-child{border-top:0}
.rr-change--head{background:#f8fbff;font-size:10px;font-weight:800;letter-spacing:.07em;color:#6480aa;text-transform:uppercase}
.rr-change span,.rr-change strong{overflow-wrap:anywhere}
.rr-warning{color:#b45309}
.rr-empty{margin-top:14px!important;padding:20px 15px;text-align:center;background:#f8fbff;border-radius:11px;color:#64748b;font-size:13px}

.rr-evidence{padding:12px 13px;border:1px solid #e1e9f3;border-radius:10px;margin-top:8px;background:#fbfdff;font-size:13px}
.rr-evidence p{font-size:12px;color:#64748b;margin-top:6px!important}
.rr-evidence a{color:#2563eb;font-weight:600}
.rr-citation{display:inline-flex;margin-right:7px;padding:2px 6px;border-radius:5px;background:#eaf2ff;color:#1d4ed8;font-size:10px;font-weight:800;vertical-align:1px}
.rr-safety{margin-top:16px!important;padding-top:12px;border-top:1px solid #edf1f7}
.rr-decision-note{margin-top:14px}
.rr-decision{margin-top:12px!important;display:flex;align-items:center;gap:7px;color:#166534;font-size:12px;font-weight:700}

.rr-modal-bg{position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:18px;background:#0f172a70}
.rr-modal{width:min(100%,440px);padding:20px;border-radius:14px;background:#fff;box-shadow:0 24px 80px #0f172a30}
.rr-modal .rr-muted{margin-top:8px!important;font-size:13px}
.rr-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:18px}

@media(max-width:860px){.rr-vitals{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:650px){
  .rr{padding:18px 12px 30px}
  .rr-card{padding:16px}
  .rr-form,.rr-grid{grid-template-columns:1fr}
  .rr-vitals{grid-template-columns:repeat(2,minmax(0,1fr))}
  .rr-upload{min-height:130px;padding:18px 12px}
  .rr-change{grid-template-columns:1fr 1fr;gap:4px 12px}
  .rr-change>:first-child{grid-column:1/-1;font-weight:700}
  .rr-change--head{display:none}
  .rr-change:nth-child(2){border-top:0}
  .rr-change [data-label]::before{content:attr(data-label);display:block;font-size:10px;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:.05em}
  .rr-actions button,.rr-modal-actions button{flex:1}
}
`;

const lines = (value: string): string[] => [...new Set(value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean))];
const formatFileSize = (bytes: number): string => bytes < 1024 * 1024
  ? `${Math.max(1, Math.round(bytes / 1024))} KB`
  : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
const toNumber = (value: string): number | undefined => {
  if (!value.trim()) return undefined;
  const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*(?:%|bpm|mm\s*Hg|°?[CF]|mmol\/L|breaths\/min)?$/i);
  if (!match) return undefined;
  const result = Number(match[1]);
  return Number.isFinite(result) ? result : undefined;
};
const formString = (value: unknown): string => value === null || value === undefined ? "" : String(value);
const titleCase = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll("_", " ");

function sourceCheckedFacts(facts: ExtractedFacts, source: string): ExtractedFacts {
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  const sourceText = normalize(source);
  const metadata = /\b(current|whether|severity|missing|follow up|patient id|related report|known conditions|recorded medication|age sex)\b/i;
  const supported = (value: string, maxLength = 100) => {
    const candidate = value.trim();
    const key = normalize(candidate);
    return !!key && candidate.length <= maxLength && !metadata.test(candidate) && sourceText.includes(key);
  };
  const list = (values: unknown, maxLength = 100) => Array.isArray(values)
    ? [...new Set(values.filter((value): value is string => typeof value === "string" && supported(value, maxLength)).map((value) => value.trim()))]
    : [];
  const vitals: Record<string, string> = {};
  for (const [key, raw] of Object.entries(facts.vitals ?? {})) {
    if (typeof raw !== "string") continue;
    const value = raw.trim();
    const isBloodPressure = key.toLowerCase().replace(/[^a-z]/g, "") === "bloodpressure";
    const valid = isBloodPressure
      ? /^\d{2,3}\s*\/\s*\d{2,3}(?:\s*mm\s*hg)?$/i.test(value)
      : /^\d+(?:\.\d+)?\s*(?:%|bpm|mm\s*hg|°?[cf]|mmol\/l|breaths\/min)?$/i.test(value);
    if (valid && supported(value, 40)) vitals[key] = value;
  }
  const labs = (Array.isArray(facts.labs) ? facts.labs : []).flatMap((item) => {
    if (!item || typeof item.name !== "string" || typeof item.value !== "string") return [];
    const name = item.name.trim();
    const parsed = item.value.trim().match(/^(\d+(?:\.\d+)?)(?:\s+([a-zA-Z%µμ/^.0-9_-]+))?$/);
    if (!supported(name, 80) || !parsed) return [];
    const value = parsed[1];
    const matchingRows = source.split(/\r?\n/).filter((row) => normalize(row).includes(normalize(name)) && row.includes(value));
    if (!matchingRows.some((row) => (row.match(/(?<![A-Za-z])\d+(?:\.\d+)?/g) ?? []).length === 1)) return [];
    return [{ name, value, unit: (item.unit || parsed[2] || "").trim() }];
  });
  return {
    ...facts,
    conditions: list(facts.conditions), medications: list(facts.medications), allergies: list(facts.allergies),
    symptoms: list(facts.symptoms), clinical_notes: list(facts.clinical_notes, 240), vitals, labs,
  };
}

function reviewFormFor(state: PatientState): ReviewForm {
  return {
    conditions: state.conditions.join("\n"), medications: state.medications.join("\n"),
    allergies: state.allergies.join("\n"), symptoms: state.symptoms.join("\n"),
    blood_pressure: formString(state.vitals?.blood_pressure),
    heart_rate: formString(state.vitals?.heart_rate), spo2: formString(state.vitals?.spo2),
    temperature: formString(state.vitals?.temperature), respiratory_rate: formString(state.vitals?.respiratory_rate),
    labs: "", clinical_note: "",
  };
}

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
}

function display(value: unknown): string {
  if (isEmpty(value)) return "No recorded value";
  if (Array.isArray(value)) return value.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join(", ");
  return typeof value === "string" ? value : JSON.stringify(value);
}

function formatDate(value: unknown): string {
  if (typeof value !== "string" || !value) return "an unknown date";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function ErrorMessage({ message }: { message: string }) {
  return <p className="rr-error" role="alert"><AlertTriangle size={14} />{message}</p>;
}

function Progress({ message }: { message: string }) {
  return <p className="rr-progress" role="status" aria-live="polite"><LoaderCircle className="rr-spin" size={16} />{message}</p>;
}

export default function Reassessment() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const [patientId, setPatientId] = useState("");
  const [previous, setPrevious] = useState<PatientState | null>(null);
  const [carePlan, setCarePlan] = useState<Obj | null>(null);
  const [current, setCurrent] = useState<PatientState | null>(null);
  const [report, setReport] = useState<UploadResult | null>(null);
  const [imageReview, setImageReview] = useState<VisionResult | null>(null);
  const [reviewForm, setReviewForm] = useState<ReviewForm | null>(null);
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [extractionMessage, setExtractionMessage] = useState("");
  const [result, setResult] = useState<ReassessmentResult | null>(null);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<{ scope: ErrorScope; message: string } | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [confirmDecision, setConfirmDecision] = useState<Decision | null>(null);
  const [clinicianNote, setClinicianNote] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);
  const loading = busy !== null;

  const fail = (scope: ErrorScope, e: unknown, fallback: string) => setError({ scope, message: e instanceof Error && e.message ? e.message : fallback });
  const errorFor = (scope: ErrorScope) => (error?.scope === scope ? <ErrorMessage message={error.message} /> : null);

  useEffect(() => {
    const queryId = new URLSearchParams(window.location.search).get("patient_id");
    if (queryId) setPatientId(queryId);
  }, []);

  useEffect(() => {
    if (result) resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [result]);

  useEffect(() => {
    if (!confirmDecision) return;
    confirmButtonRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && busy !== "decision") setConfirmDecision(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmDecision, busy]);

  function resetComparison() {
    setResult(null); setCurrent(null); setDecision(null);
  }

  function updateReviewField(field: keyof ReviewForm, value: string) {
    setReviewForm((form) => form ? { ...form, [field]: value } : form);
    setReviewConfirmed(false);
    resetComparison();
  }

  async function loadPatient() {
    const id = patientId.trim();
    if (!id) { setError({ scope: "load", message: "Enter a patient ID." }); return; }
    setBusy("patient"); setError(null); resetComparison();
    setReport(null); setSelectedFile(null); setImageReview(null); setReviewConfirmed(false); setExtractionMessage(""); setClinicianNote("");
    try {
      const [patientRecord, plan] = await Promise.all([
        api<Obj>(`/api/patients/${encodeURIComponent(id)}`),
        api<Obj>(`/api/patients/${encodeURIComponent(id)}/approved-care-plan`),
      ]);
      const state = (patientRecord.state_json && typeof patientRecord.state_json === "object"
        ? patientRecord.state_json
        : patientRecord) as PatientState;
      if (String(plan.status) !== "approved") {
        throw new Error("This patient has no approved care plan yet. Approve a plan before reassessing it.");
      }
      setPrevious(state);
      setCarePlan(plan);
      setReviewForm(reviewFormFor(state));
    } catch (e) {
      setPrevious(null); setCarePlan(null); setReviewForm(null);
      fail("load", e, "Could not load the patient and approved plan.");
    } finally { setBusy(null); }
  }

  async function upload(file: File) {
    if (!previous || !carePlan || loading) return;
    const extension = `.${file.name.split(".").pop()?.toLowerCase() ?? ""}`;
    if (!ACCEPTED_EXTENSIONS.includes(extension)) {
      setError({ scope: "upload", message: "Choose a PDF, TXT, MD, CSV, PNG, JPG, TIFF, BMP, or WEBP file." });
      return;
    }
    if (file.size === 0) { setError({ scope: "upload", message: "This file is empty. Choose a report with content." }); return; }
    if (file.size > 25 * 1024 * 1024) { setError({ scope: "upload", message: "The file is over the 25 MB upload limit. Choose a smaller report." }); return; }

    setBusy("upload"); setError(null); resetComparison();
    setReport(null); setImageReview(null); setReviewConfirmed(false); setExtractionMessage("");
    // A new or replacement report starts from the saved state, so proposals from an earlier file are not carried over.
    const baseForm = reviewFormFor(previous);
    setReviewForm(baseForm);
    try {
      setSelectedFile(file);
      setProgress("Uploading report and extracting readable text…");
      const form = new FormData();
      form.append("file", file);
      form.append("patient_id", previous.patient_id);
      const response = await fetch(`${API}/api/documents/upload`, { method: "POST", body: form });
      if (!response.ok) {
        const body = await response.text();
        let detail = body;
        try { detail = String(JSON.parse(body).detail || body); } catch { /* Keep the server response text. */ }
        throw new Error(detail.slice(0, 240) || `Upload failed (${response.status}).`);
      }
      const uploaded = await response.json() as UploadResult;
      setReport(uploaded);

      if (uploaded.extracted_text?.trim()) {
        setProgress("Preparing source-checked proposals for your review…");
        const extractedFacts = await api<ExtractedFacts>("/api/reassessment/extract", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: uploaded.filename, extracted_text: uploaded.extracted_text.slice(0, 30000) }),
        });
        const facts = sourceCheckedFacts(extractedFacts, uploaded.extracted_text);
        const proposalCount = facts.conditions.length + facts.medications.length + facts.allergies.length + facts.symptoms.length
          + facts.clinical_notes.length + facts.labs.length + Object.keys(facts.vitals).length;
        const proposalMessage = proposalCount
          ? `Drafted ${proposalCount} proposed fact${proposalCount === 1 ? "" : "s"}. Check each against the report before comparing.`
          : "No structured facts were extracted. Enter the relevant changes manually; an empty extraction does not mean there were no changes.";
        setExtractionMessage(facts.extraction_warning ? `${proposalMessage} ${facts.extraction_warning}` : proposalMessage);

        // Skip proposals already in the list, ignoring case and comma grouping
        // ("Hypertension, Type 2 diabetes" vs separate "Hypertension" / "Type 2 diabetes").
        const partsOf = (value: string) => value.split(/[,;]/).map((p) => p.trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean);
        const mergeLines = (oldValue: string, proposed: string[]) => {
          const merged = lines(oldValue);
          const known = new Set(merged.flatMap(partsOf));
          for (const item of proposed.map((x) => x.trim()).filter(Boolean)) {
            const parts = partsOf(item);
            if (parts.length && parts.every((part) => known.has(part))) continue;
            merged.push(item);
            parts.forEach((part) => known.add(part));
          }
          return merged.join("\n");
        };
        const vitalValue = (names: string[]) => {
          const key = Object.keys(facts.vitals).find((item) => names.includes(item.toLowerCase().replace(/[^a-z0-9]/g, "")));
          return key ? facts.vitals[key] : undefined;
        };
        const proposedLabs = facts.labs.filter((item) => item.name && item.value)
          .map((item) => [item.name, item.value, item.unit].filter(Boolean).join(" | "));
        const proposedNotes = facts.clinical_notes.filter(Boolean).join("\n");
        setReviewForm({
          ...baseForm,
          conditions: mergeLines(baseForm.conditions, facts.conditions),
          medications: mergeLines(baseForm.medications, facts.medications),
          allergies: mergeLines(baseForm.allergies, facts.allergies),
          symptoms: mergeLines(baseForm.symptoms, facts.symptoms),
          blood_pressure: vitalValue(["bloodpressure", "bp"]) ?? baseForm.blood_pressure,
          heart_rate: vitalValue(["heartrate", "pulse"]) ?? baseForm.heart_rate,
          spo2: vitalValue(["spo2", "oxygensaturation"]) ?? baseForm.spo2,
          temperature: vitalValue(["temperature"]) ?? baseForm.temperature,
          respiratory_rate: vitalValue(["respiratoryrate", "resprate"]) ?? baseForm.respiratory_rate,
          labs: proposedLabs.join("\n"),
          clinical_note: proposedNotes,
        });
      } else if (!uploaded.vision_available) {
        setExtractionMessage("The file uploaded, but no readable text was extracted. Enter the facts manually after checking the original report.");
      } else {
        setExtractionMessage("No readable text was found in this image. You can run optional AI image observations below; they do not replace clinician review.");
      }
    } catch (e) {
      setSelectedFile(null);
      fail("upload", e, "Report upload failed.");
    } finally { setProgress(""); setBusy(null); }
  }

  async function analyzeUploadedImage() {
    if (!report || !previous) return;
    setBusy("vision"); setError(null);
    try {
      setProgress("Analyzing image with the configured vision model…");
      const observations = await api<VisionResult>("/api/documents/vision-summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ document_id: report.document_id, patient_id: previous.patient_id }),
      });
      setImageReview(observations);
    } catch (e) {
      fail("review", e, "Image analysis failed.");
    } finally { setProgress(""); setBusy(null); }
  }

  function buildCurrentState(): PatientState {
    if (!previous || !reviewForm) throw new Error("Load the patient record before reviewing changes.");
    const labs: TimelineEvent[] = reviewForm.labs.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line, index) => {
      const [name, rawValue, ...unitParts] = line.split("|").map((part) => part.trim());
      if (!name || !rawValue) throw new Error(`Lab row ${index + 1} needs a test name and result: Test | Result | Unit`);
      const numeric = Number(rawValue);
      return {
        timestamp: new Date().toISOString(), type: "lab", name,
        value: Number.isFinite(numeric) ? numeric : rawValue,
        unit: unitParts.filter(Boolean).join(" | ") || undefined,
        source: report?.filename || "Clinician-entered reassessment",
      };
    });
    const note = reviewForm.clinical_note.trim();
    const conditions = lines(reviewForm.conditions);
    const medications = lines(reviewForm.medications);
    const allergies = lines(reviewForm.allergies);
    const symptoms = lines(reviewForm.symptoms);
    const timeline = [...previous.timeline, ...labs];
    const notes = note && !previous.notes.includes(note) ? [...previous.notes, note] : previous.notes;
    const missing = new Set(previous.missing_information);
    const syncMissing = (label: string, hasValue: boolean) => {
      if (hasValue) missing.delete(label);
      else missing.add(label);
    };
    syncMissing("Current medications", medications.length > 0);
    syncMissing("Allergy information", allergies.length > 0);
    syncMissing("Current symptoms", symptoms.length > 0);
    syncMissing("Recent laboratory results", timeline.some((item) => item.type.toLowerCase() === "lab"));
    syncMissing("Clinical notes", notes.length > 0);
    return {
      ...previous,
      conditions, medications, allergies, symptoms,
      vitals: {
        blood_pressure: reviewForm.blood_pressure.trim() || undefined,
        heart_rate: toNumber(reviewForm.heart_rate), spo2: toNumber(reviewForm.spo2),
        temperature: toNumber(reviewForm.temperature), respiratory_rate: toNumber(reviewForm.respiratory_rate),
      },
      timeline, notes, missing_information: [...missing],
    };
  }

  async function compareUpdatedState() {
    if (!previous || !carePlan || !report) return;
    setBusy("compare"); setError(null); resetComparison();
    try {
      setProgress("Comparing clinician-reviewed changes with the saved state and plan…");
      const nextState = buildCurrentState();
      const reassessment = await api<ReassessmentResult>("/api/reassessment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ previous_state: previous, current_state: nextState, care_plan: carePlan }),
      });
      setCurrent(nextState);
      setResult(reassessment);
    } catch (e) {
      fail("review", e, "Reassessment failed.");
    } finally { setProgress(""); setBusy(null); }
  }

  async function recordDecision(choice: Decision) {
    if (!current || !previous || !carePlan || !result) return;
    setBusy("decision"); setError(null);
    try {
      await api("/api/reassessment/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patient_id: current.patient_id,
          decision: choice,
          previous_state: previous,
          current_state: current,
          care_plan: carePlan,
          clinician_note: clinicianNote.trim() || null,
        }),
      });
      setDecision(choice);
      if (choice === "accepted") setPrevious(current);
    } catch (e) {
      fail("decision", e, "Could not record the clinician decision.");
    } finally { setBusy(null); setConfirmDecision(null); }
  }

  const changes = result?.changed_items ?? [];
  const hasText = !!report?.extracted_text?.trim();
  const decisionLabel: Record<Decision, string> = { accepted: "Accepted", edit: "Needs edits", dismissed: "Dismissed" };

  return (
    <Shell>
      <style>{CSS}</style>
      <main className="rr">
        <header className="rr-head">
          <div>
            <Link href="/" className="rr-back"><ArrowLeft size={15} />Clinical workspace</Link>
            <p className="rr-eyebrow">PATIENT MONITORING</p>
            <h1>Reassessment</h1>
            <p className="rr-sub">Compare new information with a saved patient state and approved care plan.</p>
          </div>
          <span className="rr-badge"><ShieldCheck size={14} />Clinician review required</span>
        </header>

        <section className="rr-card">
          <p className="rr-eyebrow">STEP 1 · SELECT PATIENT</p>
          <h2>Load the patient record</h2>
          <form className="rr-form" onSubmit={(event) => { event.preventDefault(); void loadPatient(); }}>
            <input value={patientId} onChange={(event) => setPatientId(event.target.value)} placeholder="Patient ID" aria-label="Patient ID" disabled={loading} />
            <button type="submit" className="primary" disabled={loading}>
              {busy === "patient" ? <><LoaderCircle className="rr-spin" size={15} />Loading…</> : "Load patient and plan"}
            </button>
          </form>
          {previous && carePlan && <p className="rr-ok"><CheckCircle2 size={14} />Loaded patient {previous.patient_id} · approved plan from {formatDate(carePlan.approved_at)}</p>}
          {errorFor("load")}
        </section>

        {previous && carePlan && (
          <section className="rr-card">
            <p className="rr-eyebrow">STEP 2 · ADD UPDATED INFORMATION</p>
            <h2>Upload a new report</h2>
            <p className="rr-muted">The upload is compared with the saved patient state. The approved care plan is never changed automatically.</p>
            <label
              className={`rr-upload${draggingFile ? " rr-upload--dragging" : ""}`}
              tabIndex={loading ? -1 : 0}
              aria-disabled={loading}
              aria-label={report ? "Replace the reassessment report" : "Upload a reassessment report"}
              onKeyDown={(event) => {
                if (!loading && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(event) => { event.preventDefault(); if (!loading) setDraggingFile(true); }}
              onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDraggingFile(false); }}
              onDrop={(event) => {
                event.preventDefault();
                setDraggingFile(false);
                const file = event.dataTransfer.files?.[0];
                if (file) void upload(file);
              }}
            >
              {busy === "upload" ? <LoaderCircle className="rr-spin" size={24} /> : <UploadCloud size={24} />}
              <strong>{busy === "upload" ? "Uploading and reading report…" : report ? "Drop a replacement report or browse" : "Drop report here or browse files"}</strong>
              <span>PDF, TXT, MD, CSV, PNG, JPG, TIFF, BMP, or WEBP · up to 25 MB</span>
              <input ref={fileInputRef} type="file" accept={ACCEPTED_EXTENSIONS.join(",")} hidden disabled={loading} onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void upload(file);
                event.currentTarget.value = "";
              }} />
            </label>
            <div className="rr-upload-help"><span>Text is extracted for your review before anything is compared.</span><span>Medical images can get optional AI observations.</span></div>
            {busy === "upload" && progress && <Progress message={progress} />}
            {errorFor("upload")}
            {report && (
              <div className="rr-file-info">
                <UploadCloud size={19} color="#2376f5" />
                <div>
                  <strong>{report.filename || selectedFile?.name || "Uploaded report"}</strong>
                  <p>{selectedFile ? `${formatFileSize(selectedFile.size)} · ` : ""}{(report.characters_extracted ?? report.extracted_text?.length ?? 0).toLocaleString()} readable characters · {hasText ? "Text available" : "No readable text"}</p>
                </div>
                <button type="button" disabled={loading} onClick={() => fileInputRef.current?.click()}>Replace</button>
              </div>
            )}
          </section>
        )}

        {previous && carePlan && report && reviewForm && (
          <section className="rr-card">
            <p className="rr-eyebrow">STEP 3 · REVIEW EXTRACTED FACTS</p>
            <h2>Confirm current patient facts</h2>
            <p className="rr-muted">Extracted values are unconfirmed proposals. Check each against the original report; ambiguous table values are left for manual entry.</p>
            {extractionMessage && <p className="rr-note" role="status">{extractionMessage}</p>}

            {report.vision_available && (
              <div className="rr-actions">
                <button type="button" disabled={loading} onClick={() => void analyzeUploadedImage()}>
                  {busy === "vision" ? <><LoaderCircle className="rr-spin" size={15} />Analyzing image…</> : `${imageReview ? "Re-analyze" : "Analyze"} image with ${report.vision_model || "vision model"}`}
                </button>
              </div>
            )}
            {imageReview && (
              <div className="rr-panel">
                <strong>AI image observations · not a diagnosis</strong>
                <p>{imageReview.summary}</p>
                <p><strong>Possible modality:</strong> {imageReview.possible_modality} · <strong>Image quality:</strong> {imageReview.image_quality}</p>
                {!!imageReview.observed_features.length && <><h3>Observed features</h3><ul>{imageReview.observed_features.map((item, i) => <li key={i}>{item}</li>)}</ul></>}
                {!!imageReview.uncertainties.length && <><h3>Uncertainties</h3><ul>{imageReview.uncertainties.map((item, i) => <li key={i}>{item}</li>)}</ul></>}
                {!!imageReview.clinician_review_questions.length && <><h3>Clinician review questions</h3><ul>{imageReview.clinician_review_questions.map((item, i) => <li key={i}>{item}</li>)}</ul></>}
                <small>Model: {imageReview.model}. Verify the original image with a qualified clinician or radiologist before recording changes.</small>
              </div>
            )}

            {hasText && (
              <details className="rr-details">
                <summary>Show extracted report text</summary>
                <pre className="rr-report-text">{report.extracted_text!.slice(0, 30000)}{report.extracted_text!.length > 30000 ? "\n… Text preview truncated." : ""}</pre>
              </details>
            )}

            <h3>Patient lists</h3>
            <p className="rr-muted">Each list replaces the saved list. One item per line; leave a list unchanged if the report has no update.</p>
            <div className="rr-grid">
              {LIST_FIELDS.map((field) => (
                <label className="rr-field" key={field}>{titleCase(field)}
                  <textarea value={reviewForm[field]} onChange={(event) => updateReviewField(field, event.target.value)} disabled={loading} />
                </label>
              ))}
            </div>

            <h3>Current vitals</h3>
            <div className="rr-vitals">
              {VITAL_FIELDS.map(([field, label, placeholder]) => (
                <label className="rr-field" key={field}>{label}
                  <input inputMode={field === "blood_pressure" ? "text" : "decimal"} placeholder={placeholder} value={reviewForm[field]} onChange={(event) => updateReviewField(field, event.target.value)} disabled={loading} />
                </label>
              ))}
            </div>

            <label className="rr-field full">
              <span>New lab results <span className="rr-hint">· one per line as <code>Test | Result | Unit</code></span></span>
              <textarea value={reviewForm.labs} onChange={(event) => updateReviewField("labs", event.target.value)} placeholder={"Hemoglobin | 11.2 | g/dL\nGlucose | 105 | mg/dL"} disabled={loading} />
            </label>
            <label className="rr-field full">
              <span>Clinician-confirmed note <span className="rr-hint">· optional, added to the record if accepted</span></span>
              <textarea value={reviewForm.clinical_note} onChange={(event) => updateReviewField("clinical_note", event.target.value)} disabled={loading} />
            </label>

            <label className="rr-check">
              <input type="checkbox" checked={reviewConfirmed} onChange={(event) => setReviewConfirmed(event.target.checked)} disabled={loading} />
              <span>I reviewed the report and confirmed the patient facts above. They are proposals, not verified facts, until I confirm them.</span>
            </label>
            <div className="rr-actions">
              <button type="button" className="primary" disabled={loading || !reviewConfirmed} onClick={() => void compareUpdatedState()}>
                {busy === "compare" ? <><LoaderCircle className="rr-spin" size={15} />Comparing…</> : "Compare reviewed updates"}
              </button>
            </div>
            {(busy === "vision" || busy === "compare") && progress && <Progress message={progress} />}
            {errorFor("review")}
          </section>
        )}

        {result && current && (
          <div ref={resultsRef} style={{ scrollMarginTop: 16 }}>
            <section className="rr-card">
              <p className="rr-eyebrow">STEP 4 · COMPARE STATE</p>
              <div className="rr-row">
                <h2>Detected patient-state changes</h2>
                <span className={changes.length ? "rr-badge rr-warning" : "rr-badge"} style={changes.length ? { background: "#fffbeb" } : undefined}>
                  {changes.length} change{changes.length === 1 ? "" : "s"}
                </span>
              </div>
              <p className="rr-muted">
                Saved state{previous?.updated_at ? ` from ${formatDate(previous.updated_at)}` : ""} compared with the clinician-reviewed report.
              </p>
              {changes.length ? (
                <div className="rr-table">
                  <div className="rr-change rr-change--head"><span>Field</span><span>Previously saved</span><span>Updated</span></div>
                  {changes.map((item, index) => (
                    <div className="rr-change" key={`${String(item.name)}-${index}`}>
                      <span>{display(item.name)}</span>
                      <strong data-label="Previous" className={isEmpty(item.old) ? "rr-hint" : undefined}>
                        {isEmpty(item.old) && String(item.type ?? "").startsWith("new_") ? "Not in saved record" : display(item.old)}
                      </strong>
                      <strong data-label="Updated" className="rr-warning">
                        {isEmpty(item.new) && String(item.type ?? "").startsWith("removed_") ? "Removed" : `${display(item.new)}${isEmpty(item.unit) ? "" : ` ${display(item.unit)}`}`}
                      </strong>
                    </div>
                  ))}
                </div>
              ) : <p className="rr-empty">No changes were found in the clinician-confirmed patient fields.</p>}
            </section>

            <section className="rr-card">
              <p className="rr-eyebrow">STEP 5 · REVIEW IMPACT</p>
              <div className="rr-row">
                <h2>Care-plan review</h2>
                <span className={result.care_plan_impact === "review_required" ? "rr-badge rr-warning" : "rr-badge"} style={result.care_plan_impact === "review_required" ? { background: "#fffbeb" } : undefined}>
                  {titleCase(result.care_plan_impact)}
                </span>
              </div>
              {result.rationale.length > 0 && <><h3>Rationale</h3><ul>{result.rationale.map((line, i) => <li key={i}>{line}</li>)}</ul></>}
              {result.reassessment_questions.length > 0 && <><h3>Questions for clinician review</h3><ul>{result.reassessment_questions.map((line, i) => <li key={i}>{line}</li>)}</ul></>}
              <h3>Retrieved evidence</h3>
              {result.evidence.length ? result.evidence.map((item, index) => (
                <article className="rr-evidence" key={`${String(item.title)}-${index}`}>
                  <strong><span className="rr-citation">[{String(item.citation_id || `E${index + 1}`)}]</span>{display(item.title)}</strong>
                  {!isEmpty(item.source) && <span className="rr-muted"> · {display(item.source)}</span>}
                  {!isEmpty(item.excerpt ?? item.text) && <p>{display(item.excerpt ?? item.text)}</p>}
                  {typeof item.url === "string" && /^https?:\/\//i.test(item.url) && <p><a href={item.url} target="_blank" rel="noreferrer">Open source ↗</a></p>}
                </article>
              )) : <p className="rr-muted">No supporting evidence was retrieved for this reassessment.</p>}
              {result.safety_note && <p className="rr-muted rr-safety">{result.safety_note}</p>}
            </section>

            <section className="rr-card">
              <p className="rr-eyebrow">FINAL STEP · CLINICIAN DECISION</p>
              <h2>Record review decision</h2>
              <p className="rr-muted">Accepting updates the patient state. It does not modify the approved care plan.</p>
              <textarea className="rr-decision-note" value={clinicianNote} onChange={(event) => setClinicianNote(event.target.value)} placeholder="Optional clinician note" aria-label="Clinician note" disabled={loading || !!decision} />
              {decision ? (
                <p className="rr-decision" role="status"><CheckCircle2 size={16} />Decision recorded: {decisionLabel[decision]}. {decision === "accepted" ? "Patient state updated; care plan unchanged." : "Patient state was not changed."}</p>
              ) : (
                <div className="rr-actions">
                  <button type="button" className="primary" disabled={loading} onClick={() => setConfirmDecision("accepted")}>Accept updated state</button>
                  <button type="button" disabled={loading} onClick={() => setConfirmDecision("edit")}>Needs edits</button>
                  <button type="button" disabled={loading} onClick={() => setConfirmDecision("dismissed")}>Dismiss</button>
                </div>
              )}
              {errorFor("decision")}
            </section>
          </div>
        )}

        {confirmDecision && (
          <div className="rr-modal-bg" onClick={() => { if (busy !== "decision") setConfirmDecision(null); }}>
            <section className="rr-modal" role="dialog" aria-modal="true" aria-labelledby="rr-confirm-title" aria-describedby="rr-confirm-body" onClick={(event) => event.stopPropagation()}>
              <h2 id="rr-confirm-title">Confirm: {decisionLabel[confirmDecision]}</h2>
              <p id="rr-confirm-body" className="rr-muted">
                {confirmDecision === "accepted"
                  ? "This updates the saved patient state. The approved care plan stays unchanged."
                  : confirmDecision === "edit"
                    ? "This records that the reassessment needs edits. The patient state stays unchanged."
                    : "This dismisses the reassessment and leaves the patient state unchanged."}
              </p>
              <div className="rr-modal-actions">
                <button type="button" disabled={busy === "decision"} onClick={() => setConfirmDecision(null)}>Cancel</button>
                <button ref={confirmButtonRef} type="button" className="primary" disabled={busy === "decision"} onClick={() => void recordDecision(confirmDecision)}>
                  {busy === "decision" ? <><LoaderCircle className="rr-spin" size={15} />Saving…</> : "Confirm"}
                </button>
              </div>
            </section>
          </div>
        )}
      </main>
    </Shell>
  );
}