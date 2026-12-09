"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Bell,
  CheckCircle2,
  ChevronRight,
  ChevronDown,
  UserRound,
  Settings,
  LogOut,
  FileText,
  LoaderCircle,
  Network,
  Search,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  X,
} from "lucide-react";

import { API } from "../components/Ui";
import Sidebar from "../components/omnimed/Sidebar";
import StatusSidebar from "../components/omnimed/StatusSidebar";
import KnowledgeGraphPanel from "../components/omnimed/KnowledgeGraphPanel";
import StructuredReport from "../components/omnimed/StructuredReport";
import GenerationWorkspace from "../components/omnimed/GenerationWorkspace";
import BriefResult from "../components/omnimed/BriefResult";
import {
  readResponse,
  useBriefStream,
  type Obj,
} from "../components/omnimed/useBriefStream";

type UploadedDoc = {
  localId: string;
  document_id?: string;
  patient_id?: string;
  filename: string;
  characters_extracted?: number;
  text_preview?: string;
  extracted_text?: string;
  structured_report?: unknown;
  structuredReport?: unknown;
  status: "extracting" | "structuring" | "ready" | "failed";
  error?: string;
  fileUrl?: string;
  mimeType?: string;
  vision_available?: boolean;
  vision_model?: string | null;
  vision_summary?: VisionSummary;
  vision_error?: string;
};

type VisionSummary = {
  summary: string;
  observed_features: string[];
  image_quality: string;
  possible_modality: string;
  uncertainties: string[];
  clinician_review_questions: string[];
  model: string;
};

type BackendHealth = "checking" | "online" | "offline";

// Fixed question: the workspace offers a single "Generate brief" action.
const BRIEF_QUESTION =
  "Summarize the important findings, identify uncertainties, and list what a clinician should review.";
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".webp"]);
const isImageFile = (name: string) => IMAGE_EXTENSIONS.has(name.slice(name.lastIndexOf(".")).toLowerCase());

// Placeholder until notifications are wired to real data. Set to 0 to hide the badge.
const NOTIFICATION_COUNT = 3;

function greetingForHour(hour: number): string {
  if (hour < 12) return "Good Morning";
  if (hour < 17) return "Good Afternoon";
  return "Good Evening";
}

function extractId(text: string): string {
  const patterns = [
    /(?:^|\n)\s*Patient\s*(?:ID|Identifier)\s*:?\s*([A-Za-z0-9_-]+)/i,
    /(?:^|\n)\s*MRN\s*:?\s*([A-Za-z0-9_-]+)/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);

    if (match?.[1]) {
      return match[1].trim();
    }
  }

  return "";
}

function extractDemographics(text: string) {
  // Accept both "Age / Gender: 62 / Male" and "Age / Gender: 28 years / Male".
  // Extracted text may contain multiple spaces or tabs from PDF layout.
  const ageSex = text.match(
    /Age\s*\/\s*Sex\s*:?\s*(\d{1,3})(?:\s*(?:years?|yrs?))?\s*\/\s*(Male|Female|Other|Unknown)\b/i
  );

  // Also accept standalone age fields such as "Age: 28 years".
  const ageMatch = text.match(
    /(?:Patient\s+)?Age\s*:?\s*(\d{1,3})(?:\s*(?:years?|yrs?))?\b/i
  );

  const sexMatch = text.match(
    /(?:Patient\s+)?(?:Sex|Gender)\s*:?\s*(Male|Female|Other|Unknown)\b/i
  );

  return {
    age: ageSex?.[1] ?? ageMatch?.[1] ?? "",
    sex: ageSex?.[2] ?? sexMatch?.[1] ?? "",
  };
}

function extractedValue(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object") return "";
  const field = value as Record<string, unknown>;
  if (field.needs_review === true) return "";
  if (typeof field.value === "string" && (field.verified === true || field.source_text)) {
    return field.value.trim();
  }
  return "";
}

function extractedList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(extractedValue).filter(Boolean))];
}

// Symptoms are read from the report text itself (never inferred); negated mentions are skipped.
const SYMPTOM_TERMS = [
  "chest pain", "chest discomfort", "shortness of breath", "dyspnea", "palpitations",
  "dizziness", "syncope", "nausea", "vomiting", "fever", "cough", "headache", "fatigue", "abdominal pain",
];
const NEGATION = /\b(?:no|denies|without|negative for)\s+(?:\w+\s+){0,2}$/;

function symptomsFromText(text: string): string[] {
  const lower = text.toLowerCase();
  return SYMPTOM_TERMS.filter((term) =>
    [...lower.matchAll(new RegExp(term, "g"))].some(
      (m) => !NEGATION.test(lower.slice(Math.max(0, (m.index ?? 0) - 25), m.index ?? 0)),
    ),
  );
}

// Gaps the report itself states (e.g. "onset time not documented"), quoted as missing information.
const REPORTED_GAPS: [RegExp, string][] = [
  [/onset time (?:is |was )?not documented/i, "Exact symptom onset time is not documented."],
  [/interpretation pending/i, "Formal ECG interpretation is pending clinician review."],
  [/prior ecg not available/i, "Prior ECG is not available for comparison."],
  [/egfr not yet calculated/i, "eGFR has not yet been calculated."],
];

function patientContextFromReport(report: unknown, rawText: string, sourceTitle: string) {
  const source = report && typeof report === "object"
    ? report as Record<string, unknown>
    : {};
  const conditions = extractedList(source.conditions);
  const medications = extractedList(source.medications);
  const allergies = extractedList(source.allergies);
  const symptoms = symptomsFromText(rawText);
  const labs = Array.isArray(source.labs) ? source.labs : [];
  const timeline = labs.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const lab = item as Record<string, unknown>;
    const name = extractedValue(lab.test);
    const value = extractedValue(lab.result);
    if (!name || !value) return [];
    return [{
      timestamp: extractedValue(lab.timestamp) || "Unknown",
      type: "lab",
      name,
      value,
      unit: extractedValue(lab.unit) || undefined,
      source: extractedValue(lab.flag) || undefined,
    }];
  });

  const rawVitals = source.vitals && typeof source.vitals === "object"
    ? source.vitals as Record<string, unknown>
    : {};
  // Vitals may carry a time suffix, e.g. "Blood pressure (10:00)"; use the latest reading.
  const norm = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const vital = (key: string, aliases: string[] = []) => {
    const wanted = [key, ...aliases].map(norm);
    const matches = Object.entries(rawVitals).filter(([name]) => wanted.some((w) => norm(name).startsWith(w)));
    const latest = matches[matches.length - 1];
    return latest ? extractedValue(latest[1]) || undefined : undefined;
  };
  const numericVital = (key: string, aliases: string[] = []) => {
    const value = vital(key, aliases);
    if (!value) return undefined;
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const vitals = {
    blood_pressure: vital("blood_pressure", ["blood pressure", "bp"]),
    heart_rate: numericVital("heart_rate", ["heart rate", "pulse"]),
    spo2: numericVital("spo2", ["oxygen saturation", "oxygen saturation spo2"]),
    temperature: numericVital("temperature", ["body temperature"]),
    respiratory_rate: numericVital("respiratory_rate", ["respiratory rate", "resp rate"]),
  };

  return {
    source_title: sourceTitle,
    conditions,
    medications,
    allergies,
    symptoms,
    timeline,
    vitals,
    notes: [rawText],
    missing_information: [
      ...(!conditions.length ? ["Confirm relevant diagnoses and conditions."] : []),
      ...(!symptoms.length ? ["Confirm current symptoms and clinical history."] : []),
      ...(!timeline.length ? ["Verify recent laboratory results."] : []),
      ...REPORTED_GAPS.filter(([pattern]) => pattern.test(rawText)).map(([, message]) => message),
    ],
  };
}

// Header pill styles for non-online states.
const HEALTH_PILL: Record<
  Exclude<BackendHealth, "online">,
  {
    label: string;
    color: string;
    background: string;
    border: string;
    dot: string;
  }
> = {
  checking: {
    label: "Checking...",
    color: "#92400e",
    background: "#fffbeb",
    border: "#fde68a",
    dot: "#d97706",
  },
  offline: {
    label: "Backend offline",
    color: "#b91c1c",
    background: "#fef2f2",
    border: "#fecaca",
    dot: "#dc2626",
  },
};

export default function HomePage() {
  const fileRef = useRef<HTMLInputElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  const { gen, run, cancel, reset } = useBriefStream();

  const [profileOpen, setProfileOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [patientId, setPatientId] = useState("");
  const [uploadedDocs, setUploadedDocs] = useState<UploadedDoc[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [visionBusyId, setVisionBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [brief, setBrief] = useState<Obj | null>(null);
  const [requestJson, setRequestJson] = useState<unknown>(null);
  const [search, setSearch] = useState("");
  const [health, setHealth] = useState<BackendHealth>("checking");
  const [greeting, setGreeting] = useState("Welcome");
  const [avatarOk, setAvatarOk] = useState(false);

  const uploaded =
    uploadedDocs.find((doc) => doc.localId === selectedId) ?? null;

  const generating = gen.running;
  const text = uploaded?.extracted_text || uploaded?.text_preview || "";
  const characters = uploaded?.characters_extracted ?? text.length;
  const demographics = extractDemographics(text);
  const extractedPatientId =
    extractId(text) || uploaded?.patient_id || patientId;
  const graphPatientId = uploaded
    ? extractedPatientId || "OMNI-DEMO-001"
    : "";
  const graphPatientState = useMemo(
    () => {
      if (!uploaded) return null;
      const state = patientContextFromReport(uploaded.structured_report, text, uploaded.filename);
      if (!uploaded.vision_summary) return state;
      const visionNotes = [
        "AI image observations (not a diagnosis): " + uploaded.vision_summary.summary,
        ...(uploaded.vision_summary.observed_features ?? []),
        ...(uploaded.vision_summary.uncertainties ?? []).map((item) => "Image-analysis uncertainty: " + item),
        ...(uploaded.vision_summary.clinician_review_questions ?? []).map((item) => "Clinician review question: " + item),
      ].filter(Boolean);
      return {
        ...state,
        source_title: uploaded.filename + " (OCR and AI image observations)",
        vision_summary: uploaded.vision_summary,
        notes: [...state.notes, ...visionNotes],
      };
    },
    [uploaded?.localId, uploaded?.structured_report, uploaded?.vision_summary, text],
  );

  // Set the greeting on the client so server and browser time zones cannot mismatch.
  useEffect(() => {
    setGreeting(greetingForHour(new Date().getHours()));
  }, []);

  // Use /public/avatar.jpg only if it actually exists; otherwise keep the initials.
  useEffect(() => {
    const probe = new window.Image();
    probe.onload = () => setAvatarOk(true);
    probe.onerror = () => setAvatarOk(false);
    probe.src = "/avatar.jpg";
  }, []);

  // Close the profile dropdown when clicking outside or pressing Escape.
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        profileRef.current &&
        !profileRef.current.contains(event.target as Node)
      ) {
        setProfileOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setProfileOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  // Check backend health using the actual /health endpoint.
  useEffect(() => {
    let cancelled = false;

    async function check() {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);

      try {
        const response = await fetch(`${API}/health`, {
          cache: "no-store",
          signal: controller.signal,
        });

        if (!cancelled) {
          setHealth(response.ok ? "online" : "offline");
        }
      } catch {
        if (!cancelled) {
          setHealth("offline");
        }
      } finally {
        clearTimeout(timer);
      }
    }

    void check();

    const interval = setInterval(() => void check(), 15000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  function openFilePicker() {
    if (uploading || generating) return;
    fileRef.current?.click();
  }

  async function analyzeUploadedImage(doc: UploadedDoc) {
    if (!doc.document_id) {
      setUploadedDocs((previous) => previous.map((item) => item.localId === doc.localId
        ? { ...item, vision_error: "The uploaded image has no document ID. Upload it again before analysis." }
        : item));
      return;
    }

    setVisionBusyId(doc.localId);
    setUploadedDocs((previous) => previous.map((item) => item.localId === doc.localId
      ? { ...item, vision_error: undefined }
      : item));
    try {
      const response = await fetch(API + "/api/documents/vision-summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          document_id: doc.document_id,
          patient_id: doc.patient_id || patientId.trim() || "OMNI-DEMO-001",
        }),
      });
      const vision = (await readResponse(response)) as VisionSummary;
      setUploadedDocs((previous) => previous.map((item) => item.localId === doc.localId
        ? { ...item, vision_summary: vision, vision_error: undefined, vision_available: true, vision_model: vision.model }
        : item));
    } catch (visionErr) {
      const message = visionErr instanceof Error ? visionErr.message : "Image analysis failed.";
      setUploadedDocs((previous) => previous.map((item) => item.localId === doc.localId
        ? { ...item, vision_error: message }
        : item));
    } finally {
      setVisionBusyId((current) => current === doc.localId ? null : current);
    }
  }

  async function uploadReport() {
    if (!file) {
      setError("Please choose a medical report first.");
      fileRef.current?.click();
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setError("The file exceeds the 10 MB upload limit.");
      return;
    }

    setUploading(true);
    setError("");
    setNotice("");
    setBrief(null);
    setRequestJson(null);
    reset();

    try {
      const form = new FormData();

      form.append("file", file);
      form.append("patient_id", patientId.trim() || "OMNI-DEMO-001");

      const response = await fetch(`${API}/api/documents/upload`, {
        method: "POST",
        body: form,
      });

      const data = (await readResponse(response)) as UploadedDoc;
      const extractedText = data.extracted_text || data.text_preview || "";
      const id = extractId(extractedText) || data.patient_id || "";

      const responseData = data as UploadedDoc & {
        structured?: unknown;
        file_url?: string;
        original_file_url?: string;
        mime_type?: string;
      };

      const structured =
        responseData.structured_report ??
        responseData.structuredReport ??
        responseData.structured ??
        null;

      const localId = data.document_id || crypto.randomUUID();

      const newDoc: UploadedDoc = {
        ...data,
        localId,
        document_id: data.document_id,
        filename: data.filename || file.name,
        text_preview: data.text_preview || extractedText,
        extracted_text: data.extracted_text || extractedText,
        structured_report: structured,
        status: structured ? "ready" : "failed",
        error: structured
          ? undefined
          : "The upload endpoint did not return structured report data. The raw text remains available.",
        fileUrl: URL.createObjectURL(file),
        mimeType: responseData.mime_type || file.type || undefined,
      };

      setUploadedDocs((previous) => [...previous, newDoc]);
      setSelectedId(newDoc.localId);

      if (isImageFile(newDoc.filename)) {
        if (newDoc.vision_available && newDoc.document_id) {
          await analyzeUploadedImage(newDoc);
        } else {
          setUploadedDocs((previous) => previous.map((doc) => doc.localId === newDoc.localId
            ? { ...doc, vision_error: "Image analysis is not configured. Set OLLAMA_VISION_MODEL to an installed Ollama vision model and restart the backend." }
            : doc));
        }
      }

      if (id) {
        setPatientId(id);
        setNotice(`Report uploaded. Patient ID extracted: ${id}`);
      } else {
        setNotice(
          "Report uploaded. Patient ID was not detected; verify the report before generating a brief."
        );
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Report upload failed.";

      setError(
        /failed to fetch|networkerror|load failed/i.test(message)
          ? "Cannot reach the backend. Start the FastAPI server, then try again."
          : message
      );
    } finally {
      setUploading(false);
    }
  }

  async function generateBrief() {
    if (!uploaded) {
      setError("Upload a report before generating a clinical brief.");
      return;
    }

    const id = extractId(text) || uploaded.patient_id || patientId.trim();

    if (!id) {
      setError(
        "Patient ID could not be extracted from the report. Verify the report before continuing."
      );
      return;
    }

    const age = Number(demographics.age);
    const sex = demographics.sex.trim();

    if (
      !demographics.age ||
      !Number.isInteger(age) ||
      age < 0 ||
      age > 130 ||
      !sex
    ) {
      setError(
        "Age or gender could not be extracted reliably. Check the report and confirm the patient details before generating the brief."
      );
      return;
    }

    const patientContext = patientContextFromReport(uploaded.structured_report, text, uploaded.filename);
    const request = {
      patient_state: {
        patient_id: id,
        age,
        sex,
        ...patientContext,
        notes: [`Uploaded report: ${uploaded.filename}`, ...patientContext.notes],
      },
      clinical_question: BRIEF_QUESTION,
    };

    setError("");
    setNotice("");
    setBrief(null);
    setRequestJson(request);

    try {
      const output = await run(request);

      if (!output) {
        setNotice("Generation stopped. No clinical brief was produced.");
        return;
      }

      const { result, usedFallback } = output;
      setBrief(result);

      const prefix = usedFallback
        ? "The live stream did not return a final event, so the standard endpoint was used. "
        : "";

      if (result.generation_status === "fallback") {
        setNotice(
          prefix +
            "AI generation failed. The returned content is a fallback based on recorded information, not an AI-generated clinical interpretation."
        );
      } else if (result.generation_status === "success") {
        setNotice(
          prefix +
            "Clinical brief generated. Verify the findings against the original report and supporting evidence."
        );
      } else {
        setNotice(
          prefix +
            "Response received. Review its status and content carefully before use."
        );
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Clinical brief generation failed."
      );
    }
  }

  function removeReport() {
    if (!uploaded) return;

    const removedId = uploaded.localId;
    const remaining = uploadedDocs.filter(
      (doc) => doc.localId !== removedId
    );

    setUploadedDocs(remaining);
    setSelectedId((current) =>
      current === removedId ? remaining[0]?.localId ?? null : current
    );

    setBrief(null);
    setRequestJson(null);
    setError("");
    setNotice("");
    reset();
  }

  return (
    <div className="omni-app">
      <Sidebar />

      <div className="omni-app-main">
        <header className="omni-topbar">
          <div className="omni-top-search">
            <Search size={15} />

            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search patients, reports, or ask a clinical question..."
              aria-label="Search workspace"
            />

            <span className="omni-shortcut">⌘ K</span>
          </div>

          <div className="omni-top-right">
            {patientId && (
              <span className="omni-top-patient">
                <Activity size={15} />
                {patientId}
              </span>
            )}

            {/* Only surface backend health when something is wrong. */}
            {health === "offline" && (
              <span
                className="omni-top-online"
                role="status"
                style={{
                  color: HEALTH_PILL[health].color,
                  background: HEALTH_PILL[health].background,
                  borderColor: HEALTH_PILL[health].border,
                }}
              >
                <span
                  className="omni-status-dot"
                  style={{ background: HEALTH_PILL[health].dot }}
                />
                {HEALTH_PILL[health].label}
              </span>
            )}

            <button
              type="button"
              className="omni-bell"
              aria-label={
                NOTIFICATION_COUNT > 0
                  ? `Notifications, ${NOTIFICATION_COUNT} unread`
                  : "Notifications"
              }
              onClick={() => setNotice("Notifications are not connected yet.")}
            >
              <Bell size={19} />
              {NOTIFICATION_COUNT > 0 && (
                <span className="omni-bell-badge" aria-hidden="true">
                  {NOTIFICATION_COUNT}
                </span>
              )}
            </button>

            <span className="omni-top-divider" aria-hidden="true" />

            {/* Profile dropdown */}
            <div className="omni-profile-wrapper" ref={profileRef}>
              <button
                type="button"
                className={`omni-profile-trigger ${
                  profileOpen ? "is-open" : ""
                }`}
                onClick={() => setProfileOpen((open) => !open)}
                aria-label="Open user profile menu"
                aria-haspopup="menu"
                aria-expanded={profileOpen}
                title="User profile"
              >
                {avatarOk ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    className="omni-profile-avatar"
                    src="/avatar.jpg"
                    alt=""
                  />
                ) : (
                  <span className="omni-profile-avatar" aria-hidden="true">
                    ZK
                  </span>
                )}

                <span className="omni-profile-meta">
                  <strong>Dr. Zaid Kidwai</strong>
                  <span>Clinician</span>
                </span>

                <ChevronDown
                  size={15}
                  className={`omni-profile-chevron ${
                    profileOpen ? "rotated" : ""
                  }`}
                />
              </button>

              {profileOpen && (
                <div className="omni-profile-menu" role="menu">
                  <div className="omni-profile-menu-header">
                    <div className="omni-profile-large-icon">
                      <UserRound size={24} />
                    </div>

                    <div className="omni-profile-details">
                      <strong>Zaid Kidwai</strong>
                      <span>Clinical Administrator</span>
                    </div>
                  </div>

                  <div className="omni-profile-divider" />

                  <Link
                    href="/settings?section=profile"
                    className="omni-profile-menu-item"
                    role="menuitem"
                    onClick={() => setProfileOpen(false)}
                  >
                    <UserRound size={17} />
                    <span>My Profile</span>
                  </Link>

                  <Link
                    href="/settings"
                    className="omni-profile-menu-item"
                    role="menuitem"
                    onClick={() => setProfileOpen(false)}
                  >
                    <Settings size={17} />
                    <span>Account Settings</span>
                  </Link>

                  <Link
                    href="/settings?section=security"
                    className="omni-profile-menu-item"
                    role="menuitem"
                    onClick={() => setProfileOpen(false)}
                  >
                    <ShieldCheck size={17} />
                    <span>Security</span>
                  </Link>

                  <div className="omni-profile-divider" />

                  <button
                    type="button"
                    className="omni-profile-menu-item sign-out"
                    role="menuitem"
                    onClick={() => {
                      setProfileOpen(false);
                      setNotice(
                        "Sign out is not connected to authentication yet."
                      );
                    }}
                  >
                    <LogOut size={17} />
                    <span>Sign out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className="omni-page">
          {(error || notice) && (
            <div
              className={`omni-message ${error ? "error" : "success"}`}
              role={error ? "alert" : "status"}
            >
              {error ? (
                <AlertCircle size={16} />
              ) : (
                <CheckCircle2 size={16} />
              )}

              <span>{error || notice}</span>

              <button
                type="button"
                onClick={() => {
                  setError("");
                  setNotice("");
                }}
                aria-label="Dismiss message"
              >
                <X size={15} />
              </button>
            </div>
          )}

          <section className="omni-home-hero" aria-labelledby="workspace-title">
            <div className="omni-home-hero-copy">
              <p className="omni-hero-greeting">{greeting}, Dr. Kidwai <span aria-hidden="true">👋</span></p>
              <h1 id="workspace-title">Smarter Clinical Decisions.<br /><span>Better Patient Care.</span></h1>
              <p className="omni-page-description">Upload reports, explore evidence, and get clinician-approved insights — all in one place.</p>
              <div className="omni-hero-actions">
                <button type="button" className="omni-hero-action" onClick={() => document.getElementById("upload-report-section")?.scrollIntoView({ behavior: "smooth", block: "center" })}>
                  <UploadCloud size={16} /> Upload Medical Report <ArrowRight size={16} />
                </button>
              </div>
            </div>

            {/* Shield card (the report cards are part of the background image). */}
            <div className="omni-hud-card hud-shield">
              <span className="hud-shield-icon"><ShieldCheck size={22} /></span>
              <span className="hud-shield-text">
                <strong>Evidence-based.</strong>
                <strong>Clinician in Control.</strong>
              </span>
            </div>
          </section>

          <div className="omni-home-stats" aria-label="Workspace summary">
            <article className="omni-stat-card blue"><span className="omni-stat-icon"><UserRound size={21} /></span><div><strong>{new Set(uploadedDocs.map((doc) => doc.patient_id).filter(Boolean)).size}</strong><span>Patients in workspace</span></div></article>
            <article className="omni-stat-card purple"><span className="omni-stat-icon"><FileText size={21} /></span><div><strong>{uploadedDocs.length}</strong><span>Reports uploaded</span></div></article>
            <article className="omni-stat-card green"><span className="omni-stat-icon"><CheckCircle2 size={21} /></span><div><strong>{uploadedDocs.filter((doc) => doc.status === "ready").length}</strong><span>Reports ready</span></div></article>
            <article className="omni-stat-card orange"><span className="omni-stat-icon"><Activity size={21} /></span><div><strong>{brief ? "Ready" : "—"}</strong><span>Clinical brief</span></div></article>
          </div>

          <div className="omni-workspace-grid">
            <main className="omni-workspace">
              <section className="omni-card omni-clinical-workflow">
                <div className="omni-dashboard-section-head">
                  <div><span className="omni-dashboard-icon"><Activity size={18} /></span><div><h2>Clinical Workflow</h2><p>From report to action in four simple steps</p></div></div>
                  <Link href="/knowledge-graph" className="omni-dashboard-link">Explore intelligence <ArrowRight size={13} /></Link>
                </div>
                <div className="omni-flow-tiles">
                  <button type="button" className="omni-flow-tile blue" onClick={() => document.getElementById("upload-report-section")?.scrollIntoView({ behavior: "smooth", block: "center" })}>
                    <span className="omni-flow-index">1</span><FileText size={24} /><strong>Patient Data</strong><small>Reports, lab results, medical images</small>
                  </button>
                  <ArrowRight className="omni-flow-arrow" size={18} />
                  <button type="button" className="omni-flow-tile cyan" disabled={!uploaded} onClick={() => document.getElementById("review-extracted-section")?.scrollIntoView({ behavior: "smooth", block: "center" })}>
                    <span className="omni-flow-index">2</span><Search size={24} /><strong>Clinical Review</strong><small>Extract, verify, and find gaps</small>
                  </button>
                  <ArrowRight className="omni-flow-arrow" size={18} />
                  <Link href="/knowledge-graph" className="omni-flow-tile purple">
                    <span className="omni-flow-index">3</span><Network size={24} /><strong>Evidence Intelligence</strong><small>Research and guidelines</small>
                  </Link>
                  <ArrowRight className="omni-flow-arrow" size={18} />
                  <button type="button" className="omni-flow-tile green" disabled={!uploaded} onClick={() => document.getElementById("generate-brief-section")?.scrollIntoView({ behavior: "smooth", block: "center" })}>
                    <span className="omni-flow-index">4</span><ShieldCheck size={24} /><strong>Clinical Brief</strong><small>Clinician-reviewed options</small>
                  </button>
                </div>
              </section>

              <section className="omni-card" id="upload-report-section">
                <div className="omni-section-header">
                  <div className="omni-section-title-wrap">
                    <span className="omni-step-number">1</span>

                    <div>
                      <h2>Upload medical report</h2>
                      <p>
                        Upload a clinical document. Patient information will be
                        extracted from the report text.
                      </p>
                    </div>
                  </div>

                  <span className="omni-supported">
                    <FileText size={12} />
                    Supported formats
                  </span>
                </div>

                <div className="omni-upload-grid">
                  <div
                    className="omni-dropzone"
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      cursor:
                        uploading || generating ? "not-allowed" : "pointer",
                    }}
                    onClick={openFilePicker}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();

                      const dropped = event.dataTransfer.files?.[0];

                      if (dropped) {
                        setFile(dropped);
                        setError("");
                        setNotice("");
                      }
                    }}
                  >
                    <UploadCloud size={32} />

                    <strong>
                      Drag and drop a file here, or click to browse
                    </strong>

                    <span>PDF, CSV, TXT, Image or Markdown (max 10 MB)</span>

                    <button
                      type="button"
                      className="omni-button primary"
                      style={{ marginTop: 8 }}
                      disabled={uploading || generating}
                      onClick={(event) => {
                        event.stopPropagation();
                        openFilePicker();
                      }}
                    >
                      <FileText size={13} />
                      Choose File
                    </button>

                    <input
                      ref={fileRef}
                      type="file"
                      accept=".pdf,.csv,.txt,.md,.markdown,.png,.jpg,.jpeg,.tif,.tiff,.bmp,.webp,image/*"
                      hidden
                      onClick={(event) => event.stopPropagation()}
                      onChange={(event) => {
                        setFile(event.target.files?.[0] ?? null);
                        setError("");
                        setNotice("");
                      }}
                    />
                  </div>

                  <div className="omni-file-selection">
                    {file ? (
                      <div className="omni-selected-file">
                        <span className="omni-file-icon">
                          <FileText size={19} />
                        </span>

                        <div className="omni-selected-file-text">
                          <strong>{file.name}</strong>
                          <span>
                            Ready to upload · {(file.size / 1024).toFixed(1)} KB
                          </span>
                        </div>

                        <button
                          type="button"
                          className="omni-icon-button"
                          disabled={uploading || generating}
                          onClick={() => {
                            setFile(null);

                            if (fileRef.current) {
                              fileRef.current.value = "";
                            }
                          }}
                          aria-label="Remove selected file"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ) : (
                      <div className="omni-no-file">
                        <span className="omni-file-icon">
                          <FileText size={19} />
                        </span>

                        <div>
                          <strong>No file selected</strong>
                          <span>Choose a report to get started</span>
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      className="omni-button primary omni-upload-button"
                      disabled={!file || uploading || generating}
                      onClick={() => void uploadReport()}
                    >
                      {uploading ? (
                        <LoaderCircle size={15} className="omni-spin" />
                      ) : (
                        <UploadCloud size={15} />
                      )}

                      {uploading
                        ? "Uploading and extracting..."
                        : "Upload and extract"}
                    </button>
                  </div>
                </div>
              </section>

              {uploadedDocs.length > 0 && (
                <section className="omni-card" style={{ marginTop: 16 }}>
                  <div className="omni-section-header">
                    <div className="omni-section-title-wrap">
                      <div>
                        <h2>Uploaded documents</h2>
                        <p>Select a file to review its contents.</p>
                      </div>
                    </div>

                    <span>{uploadedDocs.length} files</span>
                  </div>

                  <div style={{ display: "grid", gap: 8, marginTop: 14 }}>
                    {uploadedDocs.map((doc) => {
                      const active = doc.localId === selectedId;
                      const docText =
                        doc.extracted_text || doc.text_preview || "";

                      return (
                        <button
                          key={doc.localId}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSelectedId(doc.localId)}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 12,
                            width: "100%",
                            padding: 12,
                            textAlign: "left",
                            color: "inherit",
                            cursor: "pointer",
                            borderRadius: 12,
                            border: `1px solid ${
                              active ? "#047857" : "rgba(148,163,184,.35)"
                            }`,
                            background: active
                              ? "rgba(4,120,87,.08)"
                              : "transparent",
                          }}
                        >
                          <FileText size={20} color="#047857" />

                          <span style={{ flex: 1, minWidth: 0 }}>
                            <strong
                              style={{
                                display: "block",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {doc.filename}
                            </strong>

                            <span style={{ fontSize: 12, opacity: 0.7 }}>
                              {(
                                doc.characters_extracted ?? docText.length
                              ).toLocaleString()}{" "}
                              characters ·{" "}
                              {doc.status === "ready"
                                ? "Ready"
                                : doc.status === "failed"
                                  ? "Raw text available"
                                  : "Processing"}
                            </span>
                          </span>

                          <ChevronRight size={18} />
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {!uploaded && (
                <section
                  className="omni-card"
                  id="review-extracted-section"
                  aria-disabled="true"
                  style={{ opacity: 0.6, marginTop: 16 }}
                >
                  <div className="omni-section-header">
                    <div className="omni-section-title-wrap">
                      <span
                        className="omni-step-number"
                        style={{ background: "#94a3b8" }}
                      >
                        2
                      </span>

                      <div>
                        <h2>Review extracted content</h2>
                        <p>
                          Extracted text and structured fields appear here
                          after you upload a report.
                        </p>
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {uploaded && (
                <div id="review-extracted-section">
                  <StructuredReport
                    key={uploaded.localId}
                    filename={uploaded.filename}
                    documentId={uploaded.document_id}
                    patientId={uploaded.patient_id || extractedPatientId}
                    text={uploaded.extracted_text || uploaded.text_preview || ""}
                    characters={
                      uploaded.characters_extracted ??
                      (uploaded.extracted_text || uploaded.text_preview || "")
                        .length
                    }
                    structuredReport={
                      uploaded.structured_report ?? uploaded.structuredReport
                    }
                    status={uploaded.status}
                    error={uploaded.error}
                    fileUrl={uploaded.fileUrl}
                    mimeType={uploaded.mimeType}
                    onRemove={removeReport}
                  />
                </div>
              )}

              {uploaded && isImageFile(uploaded.filename) && (
                <section className="omni-card" style={{ marginTop: 12 }}>
                  <div className="omni-section-header">
                    <div>
                      <h2>Image analysis</h2>
                      <p>
                        {characters > 0
                          ? "OCR extracted " + characters.toLocaleString() + " characters. Review the extracted text above."
                          : "OCR did not find readable text in this image."}
                      </p>
                    </div>
                  </div>
                  {uploaded.vision_summary ? (
                    <div style={{ padding: 14, borderRadius: 10, background: "#eff6ff", border: "1px solid #bfdbfe" }}>
                      <strong>AI image observations · not a diagnosis</strong>
                      <p>{uploaded.vision_summary.summary}</p>
                      <p><strong>Possible modality:</strong> {uploaded.vision_summary.possible_modality}</p>
                      <p><strong>Image quality:</strong> {uploaded.vision_summary.image_quality}</p>
                      {!!uploaded.vision_summary.observed_features?.length && <>
                        <strong>Observed features</strong>
                        <ul>{uploaded.vision_summary.observed_features.map((item, index) => <li key={index}>{item}</li>)}</ul>
                      </>}
                      {!!uploaded.vision_summary.uncertainties?.length && <>
                        <strong>Uncertainties</strong>
                        <ul>{uploaded.vision_summary.uncertainties.map((item, index) => <li key={index}>{item}</li>)}</ul>
                      </>}
                      {!!uploaded.vision_summary.clinician_review_questions?.length && <>
                        <strong>Clinician review</strong>
                        <ul>{uploaded.vision_summary.clinician_review_questions.map((item, index) => <li key={index}>{item}</li>)}</ul>
                      </>}
                      <small>Model: {uploaded.vision_summary.model}. A qualified clinician or radiologist must review the original image.</small>
                    </div>
                  ) : uploaded.vision_error ? (
                    <div className="omni-image-analysis-error" role="status">
                      <p>{uploaded.vision_error}</p>
                      <button type="button" className="omni-button secondary" disabled={visionBusyId === uploaded.localId} onClick={() => void analyzeUploadedImage(uploaded)}>
                        {visionBusyId === uploaded.localId ? <><LoaderCircle size={14} className="omni-spin" /> Analyzing image...</> : "Retry image analysis"}
                      </button>
                    </div>
                  ) : uploaded.vision_available ? (
                    <p role="status">{visionBusyId === uploaded.localId ? "Analyzing the image with the configured vision model..." : "Image analysis is ready."}</p>
                  ) : null}
                </section>
              )}

              <section className="omni-card" id="generate-brief-section" style={{ marginTop: 16 }}>
                <div className="omni-section-header">
                  <div className="omni-section-title-wrap">
                    <span className="omni-step-number purple">3</span>

                    <div>
                      <h2>Generate a clinical brief</h2>
                      <p>
                        Generate an evidence-aware summary based on the
                        uploaded report.
                      </p>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  className="omni-button purple omni-upload-button"
                  disabled={!uploaded || uploading || generating}
                  onClick={() => void generateBrief()}
                >
                  {generating ? (
                    <LoaderCircle size={15} className="omni-spin" />
                  ) : (
                    <Sparkles size={15} />
                  )}

                  {generating ? "Generating..." : "Generate brief"}
                </button>

                {!uploaded && (
                  <p
                    style={{
                      fontSize: 13,
                      margin: "10px 0 0",
                      opacity: 0.8,
                    }}
                  >
                    Upload and extract a report first to enable this step.
                  </p>
                )}

                <div className="omni-safety-inline">
                  <ShieldCheck size={13} />
                  Decision support only. Clinical review required.
                </div>
              </section>

              {gen.started && (
                <GenerationWorkspace
                  key={gen.runId}
                  gen={gen}
                  onCancel={cancel}
                />
              )}

              {brief && <BriefResult brief={brief} request={requestJson} />}

              <footer className="omni-footer">
                OmniMed Clinical AI Copilot · Development workspace · Clinician
                review required
              </footer>
            </main>

            <StatusSidebar>
              <KnowledgeGraphPanel
                patientId={graphPatientId}
                patientState={graphPatientState}
                refreshKey={`${uploaded?.localId ?? "empty"}-${uploaded?.status ?? ""}`}
                compact
              />
            </StatusSidebar>
          </div>
        </div>
      </div>
    </div>
  );
}