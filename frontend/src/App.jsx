import React, { lazy, Suspense, useState, useMemo, useRef, useEffect, useCallback } from "react";
import {
  Home, Stethoscope, UserCircle, Activity, CalendarCheck, MapPin,
  MessageCircleQuestion, AlertTriangle, Phone, ChevronRight, ChevronLeft,
  Check, X, Plus, Trash2, Upload, Download, Search, Star, Clock, ShieldAlert,
  HeartPulse, Sparkles, Send, Menu, LogOut, FileText, BarChart3, Pill as PillIcon
} from "lucide-react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend
} from "recharts";
import { T } from "./theme.js";
import DocumentIntelligence from "./documentIntelligence/DocumentIntelligence.jsx";
const EvaluationPage = lazy(() => import("./evaluation/EvaluationPage.jsx"));
const DemoShowcase = lazy(() => import("./showcase/DemoShowcase.jsx"));

/* ---------------------------------------------------------------
   DESIGN TOKENS
   Palette: cool clinical paper + deep teal ink, warm clay accent for
   human/guidance moments, semantic urgency ramp for triage.
----------------------------------------------------------------*/
const FONT_IMPORT = `@import url('https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600&family=Inter:wght@400;500;600;700&display=swap');`;
const API_BASE = import.meta.env.VITE_API_BASE || (
  import.meta.env.DEV ? "http://localhost:4000" : "https://medpath-api-yxav.onrender.com"
);

const URGENCY = {
  emergency: { label: "Emergency", color: T.red, order: 3, action: "Call emergency services or go to the ER now.", icon: ShieldAlert },
  urgent: { label: "Urgent", color: T.amber, order: 2, action: "Seek urgent care today.", icon: AlertTriangle },
  routine: { label: "Routine", color: T.blue, order: 1, action: "Schedule an appointment within a few days.", icon: CalendarCheck },
  selfcare: { label: "Self-care", color: T.sage, order: 0, action: "Home care is likely appropriate — watch for warning signs.", icon: HeartPulse },
};

const RED_FLAG_WORDS = [
  "chest pain", "can't breathe", "cant breathe", "trouble breathing", "difficulty breathing",
  "stroke", "face drooping", "slurred speech", "worst headache of my life",
  "severe bleeding", "won't stop bleeding", "wont stop bleeding", "unconscious",
  "passed out", "suicidal", "want to die", "kill myself", "self harm", "self-harm",
  "crushing pain", "blue lips", "seizure"
];

const CRISIS_WORDS = ["suicidal", "want to die", "kill myself", "self harm", "self-harm"];

/* ---------------------------------------------------------------
   SIMPLE TRIAGE ENGINE (rule-based demo — not real clinical logic)
----------------------------------------------------------------*/
function runTriage(answers) {
  const text = (answers.freeText || "").toLowerCase();
  const isCrisis = CRISIS_WORDS.some((w) => text.includes(w));
  const isRedFlag = RED_FLAG_WORDS.some((w) => text.includes(w));

  if (isCrisis) {
    return { level: "emergency", crisis: true, reasons: ["Message suggests you may be in crisis right now."] };
  }
  if (isRedFlag) {
    return { level: "emergency", crisis: false, reasons: ["Your description includes a symptom that can signal a medical emergency."] };
  }

  const severity = Number(answers.severity || 0);
  const duration = answers.duration;
  const fever = answers.fever;
  const pregnant = answers.pregnant === "yes";
  const reasons = [];
  let score = 0;

  if (severity >= 8) { score += 3; reasons.push("Pain or discomfort rated very high (8+/10)."); }
  else if (severity >= 5) { score += 2; reasons.push("Moderate severity reported (5–7/10)."); }
  else if (severity >= 1) { score += 1; }

  if (fever === "high") { score += 2; reasons.push("High fever reported."); }
  if (duration === "sudden") { score += 2; reasons.push("Symptom started suddenly."); }
  if (pregnant) { score += 1; reasons.push("Pregnancy noted — a lower threshold for caution applies."); }

  let level = "selfcare";
  if (score >= 5) level = "urgent";
  else if (score >= 3) level = "routine";
  else if (score >= 1) level = "routine";
  else level = "selfcare";

  if (score >= 6) level = "urgent";

  return { level, crisis: false, reasons: reasons.length ? reasons : ["Nothing in your answers points to an urgent pattern."] };
}

/* ---------------------------------------------------------------
   SMALL UI PRIMITIVES
----------------------------------------------------------------*/
function Card({ children, style, className, onClick }) {
  return (
    <div
      onClick={onClick}
      className={className}
      style={{
        background: T.paperRaised,
        border: `1px solid ${T.line}`,
        borderRadius: 16,
        padding: "20px 22px",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function Pill({ children, color = T.teal, bg }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        fontSize: 12.5,
        fontWeight: 600,
        color,
        background: bg || `${color}18`,
        padding: "4px 10px",
        borderRadius: 999,
        letterSpacing: 0.2,
      }}
    >
      {children}
    </span>
  );
}

function PrimaryButton({ children, onClick, disabled, style, icon: Icon }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        background: disabled ? "#B9C4C0" : T.tealDeep,
        color: "#fff",
        border: "none",
        borderRadius: 10,
        padding: "11px 18px",
        fontSize: 14.5,
        fontWeight: 600,
        cursor: disabled ? "not-allowed" : "pointer",
        fontFamily: "Inter, sans-serif",
        transition: "opacity .15s",
        ...style,
      }}
    >
      {Icon && <Icon size={16} />}
      {children}
    </button>
  );
}

function GhostButton({ children, onClick, style, icon: Icon }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        background: "transparent",
        color: T.tealDeep,
        border: `1px solid ${T.line}`,
        borderRadius: 10,
        padding: "10px 16px",
        fontSize: 14.5,
        fontWeight: 600,
        cursor: "pointer",
        fontFamily: "Inter, sans-serif",
        ...style,
      }}
    >
      {Icon && <Icon size={16} />}
      {children}
    </button>
  );
}

function SectionTitle({ eyebrow, title, sub }) {
  return (
    <div style={{ marginBottom: 22 }}>
      {eyebrow && (
        <div style={{ fontSize: 12.5, fontWeight: 700, color: T.clayDeep, letterSpacing: 1, textTransform: "uppercase", marginBottom: 6 }}>
          {eyebrow}
        </div>
      )}
      <h1 style={{ fontFamily: "Fraunces, serif", fontWeight: 500, fontSize: 30, color: T.ink, margin: 0, lineHeight: 1.15 }}>
        {title}
      </h1>
      {sub && <p style={{ color: T.inkSoft, fontSize: 15, marginTop: 8, maxWidth: 560, lineHeight: 1.55 }}>{sub}</p>}
    </div>
  );
}

/* ---------------------------------------------------------------
   CARE COMPASS — signature gauge component
----------------------------------------------------------------*/
function CareCompass({ level }) {
  const order = ["selfcare", "routine", "urgent", "emergency"];
  const idx = order.indexOf(level);
  const info = URGENCY[level];
  return (
    <div>
      <div style={{ display: "flex", gap: 4, height: 10, borderRadius: 999, overflow: "hidden" }}>
        {order.map((key, i) => (
          <div
            key={key}
            style={{
              flex: 1,
              background: i <= idx ? URGENCY[key].color : T.line,
              transition: "background .3s",
            }}
          />
        ))}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8 }}>
        {order.map((key) => (
          <span key={key} style={{ fontSize: 11, fontWeight: 600, color: key === level ? URGENCY[key].color : T.inkSoft, opacity: key === level ? 1 : 0.55 }}>
            {URGENCY[key].label}
          </span>
        ))}
      </div>
      <div
        style={{
          marginTop: 18,
          display: "flex",
          alignItems: "flex-start",
          gap: 14,
          padding: "16px 18px",
          borderRadius: 12,
          background: `${info.color}14`,
          border: `1px solid ${info.color}40`,
        }}
      >
        <info.icon size={22} color={info.color} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <div style={{ fontWeight: 700, color: info.color, fontSize: 15.5 }}>{info.label}</div>
          <div style={{ color: T.ink, fontSize: 14, marginTop: 3 }}>{info.action}</div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   EMERGENCY BANNER
----------------------------------------------------------------*/
function EmergencyBanner({ crisis, onDismiss }) {
  return (
    <div
      role="alert"
      style={{
        background: T.red,
        color: "#fff",
        borderRadius: 14,
        padding: "18px 20px",
        display: "flex",
        gap: 14,
        alignItems: "flex-start",
        marginBottom: 20,
      }}
    >
      <ShieldAlert size={26} style={{ flexShrink: 0, marginTop: 2 }} />
      <div style={{ flex: 1 }}>
        <div style={{ fontWeight: 700, fontSize: 16.5 }}>
          {crisis ? "You deserve immediate support" : "This may be a medical emergency"}
        </div>
        <p style={{ margin: "6px 0 12px", fontSize: 14, lineHeight: 1.5, opacity: 0.95 }}>
          {crisis
            ? "If you're thinking about suicide or self-harm, please reach out right now. In the US and Canada you can call or text 988 (Suicide & Crisis Lifeline), available 24/7."
            : "Based on what you described, this platform recommends calling emergency services or going to the nearest emergency department right away. Don't wait for an AI assessment."}
        </p>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <a href="tel:911" style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "#fff", color: T.red, fontWeight: 700, fontSize: 14, padding: "9px 14px", borderRadius: 8, textDecoration: "none" }}>
            <Phone size={15} /> Call 911
          </a>
          {crisis && (
            <a href="tel:988" style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "rgba(255,255,255,.15)", color: "#fff", fontWeight: 700, fontSize: 14, padding: "9px 14px", borderRadius: 8, textDecoration: "none", border: "1px solid rgba(255,255,255,.5)" }}>
              <Phone size={15} /> Call or text 988
            </a>
          )}
          <button onClick={onDismiss} style={{ background: "transparent", border: "1px solid rgba(255,255,255,.5)", color: "#fff", borderRadius: 8, padding: "9px 14px", fontSize: 14, cursor: "pointer" }}>
            I understand, continue
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   HOME
----------------------------------------------------------------*/
function DashboardCard({ title, value, label, icon: Icon, accent, onClick }) {
  return (
    <Card style={{ borderColor: accent, cursor: onClick ? "pointer" : "default" }} onClick={onClick}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: T.inkSoft, textTransform: "uppercase", letterSpacing: 1 }}>{label}</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: T.ink, marginTop: 6 }}>{title}</div>
        </div>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: `${accent}18`, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Icon size={20} color={accent} />
        </div>
      </div>
      {value && <div style={{ fontSize: 14, color: T.inkSoft, lineHeight: 1.6 }}>{value}</div>}
    </Card>
  );
}

function LoginPage({ onLogin }) {
  const [mode, setMode] = useState("login"); // "login" or "signup"
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleLogin() {
    setLoading(true);
    setError("");
    try {
      // CORS: include credentials for cross-origin auth requests
      const response = await fetch(`${API_BASE}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
        credentials: "include",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to sign in.");
      onLogin(data.token, { name: data.user?.fullName || data.user?.email || email, email: data.user?.email || email });
    } catch (err) {
      setError(err.message || "Unable to sign in.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSignup() {
    setLoading(true);
    setError("");
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      setLoading(false);
      return;
    }
    try {
      const response = await fetch(`${API_BASE}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, fullName: name }),
        credentials: "include",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to sign up.");
      onLogin(data.token, { name: data.user?.fullName || name || email, email: data.user?.email || email });
    } catch (err) {
      setError(err.message || "Unable to sign up.");
    } finally {
      setLoading(false);
    }
  }

  const isLoginMode = mode === "login";

  return (
    <div className="auth-shell">
      <section className="auth-brand" aria-label="MedPath AI">
        <div className="auth-brand-lockup">
          <span className="auth-logo-mark"><HeartPulse size={22} color="#fff" strokeWidth={2.2} /></span>
          <span className="auth-brand-name">MedPath <span>AI</span></span>
        </div>
        <div className="auth-brand-copy">
          <div className="auth-eyebrow">CARE, MADE CLEARER</div>
          <h1>{isLoginMode ? "Your health journey, in one place." : "A clearer next step starts here."}</h1>
          <p>Keep track of symptoms, prepare for appointments, and make sense of health information with tools designed to support your care.</p>
        </div>
        <div className="auth-brand-foot">
          <HeartPulse size={17} aria-hidden="true" />
          <span>Helpful guidance, with your care at the center.</span>
        </div>
      </section>

      <section className="auth-panel">
        <div className="auth-form-wrap">
          <div className="auth-form-eyebrow">{isLoginMode ? "YOUR HEALTH, AT A GLANCE" : "GET STARTED"}</div>
          <h2>{isLoginMode ? "Welcome back" : "Create your account"}</h2>
          <p className="auth-form-intro">
            {isLoginMode
              ? "Sign in to continue to your personal health dashboard."
              : "Set up your account to keep your health journey organized."}
          </p>

          <form
            className="auth-form"
            onSubmit={(event) => {
              event.preventDefault();
              (isLoginMode ? handleLogin : handleSignup)();
            }}
          >
            {!isLoginMode && (
              <label className="auth-field">
                <span>Full name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  style={inputStyle}
                  type="text"
                  autoComplete="name"
                  placeholder="Your full name"
                  required
                />
              </label>
            )}
            <label className="auth-field">
              <span>Email address</span>
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                style={inputStyle}
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                required
              />
            </label>
            <label className="auth-field">
              <span>Password</span>
              <input
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                style={inputStyle}
                type="password"
                autoComplete={isLoginMode ? "current-password" : "new-password"}
                placeholder="Enter your password"
                required
              />
            </label>
            {!isLoginMode && (
              <label className="auth-field">
                <span>Confirm password</span>
                <input
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  style={inputStyle}
                  type="password"
                  autoComplete="new-password"
                  placeholder="Enter your password again"
                  required
                />
              </label>
            )}
            {error && <div className="auth-error" role="alert">{error}</div>}
            <PrimaryButton
              disabled={
                loading ||
                !email ||
                !password ||
                (!isLoginMode && (!name || password !== confirmPassword))
              }
              style={{ width: "100%", justifyContent: "center", marginTop: 4 }}
            >
              {loading ? (isLoginMode ? "Signing in…" : "Creating account…") : isLoginMode ? "Sign in" : "Create account"}
            </PrimaryButton>
          </form>

          <div className="auth-mode-switch">
            <span>{isLoginMode ? "New to MedPath AI?" : "Already have an account?"}</span>
            <button
              type="button"
              onClick={() => {
                setMode(isLoginMode ? "signup" : "login");
                setError("");
              }}
            >
              {isLoginMode ? "Create account" : "Sign in"}
            </button>
          </div>
          <p className="auth-legal">Educational health information is not a substitute for professional medical advice.</p>
        </div>
      </section>
    </div>
  );
}

function HomePage({ go, profile, dashboard, loadingDashboard, authToken }) {
  const recentHealthNotes = [
    ...(dashboard?.recentSymptoms?.slice(0, 1).map((symptom) => symptom.free_text) || []),
    ...(dashboard?.latestReportHighlights?.slice(0, 1).map((finding) => `Report: ${finding}`) || []),
  ].filter(Boolean);
  const defaultCards = [
    { key: "symptom", title: "Check symptoms", desc: "Answer a few questions and get an urgency read before you decide what to do next.", icon: Stethoscope, accent: T.teal },
    { key: "appointments", title: "Prep for a visit", desc: "Get a personalized checklist of what to bring and ask.", icon: CalendarCheck, accent: T.clay },
    { key: "doctors", title: "Find a provider", desc: "Search nearby clinics and specialists.", icon: MapPin, accent: T.blue },
    { key: "ask", title: "Ask about a condition", desc: "Plain-language explanations, grounded in trusted sources.", icon: MessageCircleQuestion, accent: T.sage },
  ];

  return (
    <div>
      <SectionTitle
        eyebrow="Your health, guided"
        title={`Welcome back${profile.name ? ", " + profile.name.split(" ")[0] : ""}`}
        sub="Not sure what your symptoms mean or where to go? Start here — this navigator helps you decide, prepare, and follow through, without replacing your doctor."
      />

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginBottom: 24 }}>
        <DashboardCard
          title={dashboard?.healthStatus || "Good"}
          label="Today's Health Status"
          value={dashboard?.healthSummary || "No new alerts."}
          icon={HeartPulse}
          accent={T.teal}
          onClick={() => go("symptom")}
        />
        <DashboardCard
          title={dashboard?.appointmentCount ? `${dashboard.appointmentCount} active` : "No upcoming visits"}
          label="Upcoming Appointments"
          value={dashboard?.nextAppointment ? `${new Date(dashboard.nextAppointment.scheduledFor).toLocaleString()} at ${dashboard.nextAppointment.location || "Location not set"}` : "Schedule a check-in or follow-up."}
          icon={CalendarCheck}
          accent={T.clay}
          onClick={() => go("appointments")}
        />
        <DashboardCard
          title={`${dashboard?.medicationReminders || 0} active`}
          label="Medication Reminder"
          value={dashboard?.medicationReminders ? "Take meds on time" : "No reminders due."}
          icon={PillIcon}
          accent={T.blue}
          onClick={() => go("meds")}
        />
        <DashboardCard
          title={`${dashboard?.recentSymptoms?.length || 0} logged`}
          label="Recent Symptoms & Reports"
          value={recentHealthNotes.join(" · ") || "No recent symptom entries or report findings."}
          icon={AlertTriangle}
          accent={T.red}
          onClick={() => go("symptom")}
        />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginBottom: 26 }}>
        <DashboardCard
          title={dashboard?.healthScore ? `${dashboard.healthScore}/100` : "—"}
          label="Health Score"
          value={dashboard?.healthScoreDetails || "Based on recent symptom and vitals trends."}
          icon={Sparkles}
          accent={T.sage}
        />
        <DashboardCard
          title={`${dashboard?.riskAlerts?.length || 0}`}
          label="Risk Alerts"
          value={dashboard?.riskAlerts?.join(" · ") || "No active alerts."}
          icon={ShieldAlert}
          accent={T.red}
        />
        <DashboardCard
          title="AI Suggestions"
          label="AI Suggestions"
          value={dashboard?.aiSuggestions?.slice(0, 2).join(" · ") || "Ask the assistant for next steps."}
          icon={MessageCircleQuestion}
          accent={T.blue}
          onClick={() => go("ask")}
        />
        <DashboardCard
          title={`${dashboard?.recentReports?.length || 0}`}
          label="Recent Reports"
          value={dashboard?.recentReports?.map((r) => r.report_type).join(" · ") || "No reports uploaded yet."}
          icon={FileText}
          accent={T.clay}
          onClick={() => go("reports")}
        />
      </div>

      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 16 }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 17 }}>Quick Actions</div>
            <div style={{ fontSize: 13.5, color: T.inkSoft, marginTop: 6 }}>Jump straight to the most common tasks.</div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <GhostButton icon={Plus} onClick={() => go("symptom")}>Log symptom</GhostButton>
            <GhostButton icon={CalendarCheck} onClick={() => go("appointments")}>Add appointment</GhostButton>
            <GhostButton icon={PillIcon} onClick={() => go("meds")}>Add medication</GhostButton>
            <GhostButton icon={FileText} onClick={() => go("reports")}>Upload report</GhostButton>
            <GhostButton icon={FileText} onClick={() => go("profile")}>Update profile</GhostButton>
          </div>
        </div>
        {loadingDashboard && <div style={{ color: T.inkSoft }}>Loading dashboard…</div>}
        {!loadingDashboard && !dashboard && <div style={{ color: T.inkSoft }}>Sign in and grant access to view your personalized health dashboard.</div>}
      </Card>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 14, marginTop: 24 }}>
        {defaultCards.map((c) => (
          <Card key={c.key} style={{ cursor: "pointer" }} className="hoverable" onClick={() => go(c.key)}>
            <div style={{ width: 42, height: 42, borderRadius: 12, background: `${c.accent}18`, display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 14 }}>
              <c.icon size={22} color={c.accent} />
            </div>
            <div style={{ fontWeight: 600, fontSize: 16, color: T.ink, marginBottom: 8 }}>{c.title}</div>
            <div style={{ fontSize: 14, color: T.inkSoft, lineHeight: 1.6 }}>{c.desc}</div>
          </Card>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   SYMPTOM CHECK (multi-step AI-style conversation)
----------------------------------------------------------------*/
function SymptomCheck({ go, onSaved }) {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState({});
  const [result, setResult] = useState(null);
  const [showEmergency, setShowEmergency] = useState(false);

  const steps = [
    { key: "freeText", q: "What symptoms are you experiencing? Describe them in your own words.", type: "text" },
    { key: "onset", q: "When did this start?", type: "choice", options: ["Just now", "Today", "A few days ago", "Over a week ago"] },
    { key: "duration", q: "Did it come on suddenly, or gradually?", type: "choice", options: [["sudden", "Suddenly"], ["gradual", "Gradually"]] },
    { key: "severity", q: "On a scale of 1–10, how severe is it right now?", type: "scale" },
    { key: "fever", q: "Do you have a fever?", type: "choice", options: [["none", "No fever"], ["low", "Low-grade"], ["high", "High (over 103°F / 39.4°C)"]] },
    { key: "pregnant", q: "Are you currently pregnant?", type: "choice", options: [["no", "No"], ["yes", "Yes"], ["na", "Not applicable"]] },
  ];

  const current = steps[step];

  async function saveToBackend(finalAnswers, triageResult) {
    try {
      const token = localStorage.getItem("AUTH_TOKEN") || "";
      if (!token) return;
      await fetch(`${API_BASE}/symptoms/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          freeText: finalAnswers.freeText || "",
          answers: finalAnswers,
          urgencyLevel: triageResult.level,
          reasons: triageResult.reasons,
          crisis: triageResult.crisis,
        }),
      });
      if (onSaved) onSaved(); // refresh dashboard
    } catch (e) {
      // Non-critical: don't block UI if save fails
      console.error("Failed to save symptom session:", e);
    }
  }

  function submitAnswer(value) {
    const next = { ...answers, [current.key]: value };
    setAnswers(next);

    if (current.key === "freeText") {
      const text = String(value).toLowerCase();
      const crisis = CRISIS_WORDS.some((w) => text.includes(w));
      const redflag = RED_FLAG_WORDS.some((w) => text.includes(w));
      if (crisis || redflag) {
        setShowEmergency(true);
        const triageResult = runTriage(next);
        setResult(triageResult);
        saveToBackend(next, triageResult);
        return;
      }
    }

    if (step + 1 < steps.length) {
      setStep(step + 1);
    } else {
      const triageResult = runTriage(next);
      setResult(triageResult);
      saveToBackend(next, triageResult);
    }
  }

  function restart() {
    setStep(0);
    setAnswers({});
    setResult(null);
    setShowEmergency(false);
  }

  if (result) {
    const info = URGENCY[result.level];
    return (
      <div>
        <SectionTitle eyebrow="Symptom check" title="Your assessment" />
        {showEmergency && <EmergencyBanner crisis={result.crisis} onDismiss={() => setShowEmergency(false)} />}
        <Card style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 13, color: T.inkSoft, marginBottom: 4 }}>Based on your answers</div>
          <CareCompass level={result.level} />
          <div style={{ marginTop: 18 }}>
            <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8, color: T.ink }}>Why this level</div>
            <ul style={{ margin: 0, paddingLeft: 18, color: T.inkSoft, fontSize: 13.5, lineHeight: 1.7 }}>
              {result.reasons.map((r, i) => <li key={i}>{r}</li>)}
            </ul>
          </div>
        </Card>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <GhostButton icon={ChevronLeft} onClick={restart}>Start over</GhostButton>
          <PrimaryButton icon={CalendarCheck} onClick={() => go && go("appointments")}>Prepare for this visit</PrimaryButton>
        </div>
        <p style={{ fontSize: 12, color: T.inkSoft, marginTop: 18, lineHeight: 1.6 }}>
          This tool provides educational guidance only and does not diagnose conditions. If symptoms worsen or you're ever unsure, contact a healthcare professional.
        </p>
      </div>
    );
  }

  return (
    <div>
      <SectionTitle eyebrow="Symptom check" title="Tell me what's going on" sub="I'll ask a few short questions, then suggest the right level of care." />
      <div style={{ display: "flex", gap: 5, marginBottom: 18 }}>
        {steps.map((_, i) => (
          <div key={i} style={{ height: 4, flex: 1, borderRadius: 4, background: i <= step ? T.teal : T.line }} />
        ))}
      </div>
      <Card>
        <div style={{ display: "flex", gap: 12, marginBottom: 20 }}>
          <div style={{ width: 34, height: 34, borderRadius: "50%", background: T.tealDeep, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <Sparkles size={16} color="#fff" />
          </div>
          <div style={{ paddingTop: 6, fontSize: 15.5, color: T.ink, fontWeight: 500, lineHeight: 1.5 }}>{current.q}</div>
        </div>
        <StepInput step={current} onSubmit={submitAnswer} />
      </Card>
    </div>
  );
}

function StepInput({ step, onSubmit }) {
  const [text, setText] = useState("");
  const [scale, setScale] = useState(5);

  if (step.type === "text") {
    return (
      <div>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. I have a pounding headache and my vision is a little blurry"
          rows={3}
          style={{ width: "100%", border: `1px solid ${T.line}`, borderRadius: 10, padding: "12px 14px", fontSize: 14.5, fontFamily: "Inter, sans-serif", resize: "vertical", boxSizing: "border-box", color: T.ink }}
        />
        <div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end" }}>
          <PrimaryButton icon={Send} disabled={!text.trim()} onClick={() => onSubmit(text.trim())}>Continue</PrimaryButton>
        </div>
      </div>
    );
  }

  if (step.type === "scale") {
    return (
      <div>
        <input type="range" min={1} max={10} value={scale} onChange={(e) => setScale(Number(e.target.value))} style={{ width: "100%" }} />
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: T.inkSoft, marginTop: 4 }}>
          <span>1 – mild</span>
          <span style={{ fontWeight: 700, color: T.tealDeep, fontSize: 16 }}>{scale}</span>
          <span>10 – worst possible</span>
        </div>
        <div style={{ marginTop: 16, display: "flex", justifyContent: "flex-end" }}>
          <PrimaryButton onClick={() => onSubmit(scale)}>Continue</PrimaryButton>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
      {step.options.map((opt) => {
        const [val, label] = Array.isArray(opt) ? opt : [opt, opt];
        return (
          <button
            key={val}
            onClick={() => onSubmit(val)}
            style={{ border: `1px solid ${T.line}`, background: "#fff", borderRadius: 10, padding: "10px 16px", fontSize: 14, cursor: "pointer", color: T.ink, fontFamily: "Inter, sans-serif" }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------------
   MEDICAL PROFILE
----------------------------------------------------------------*/
function Field({ label, children }) {
  return (
    <label style={{ display: "block", marginBottom: 14 }}>
      <div style={{ fontSize: 12.5, fontWeight: 600, color: T.inkSoft, marginBottom: 6 }}>{label}</div>
      {children}
    </label>
  );
}
const inputStyle = { width: "100%", border: `1px solid ${T.line}`, borderRadius: 9, padding: "9px 12px", fontSize: 14, fontFamily: "Inter, sans-serif", boxSizing: "border-box", color: T.ink };

function dateInputValue(value) {
  const match = String(value ?? "").match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] || "";
}

function dateTimeInputValue(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function ProfilePage({ profile, setProfile, uploadPhoto, removePhoto }) {
  const [error, setError] = useState("");
  const [saveStatus, setSaveStatus] = useState("idle");
  const [tagInput, setTagInput] = useState({ allergies: "", conditions: "" });
  const authToken = typeof window !== "undefined" ? localStorage.getItem("AUTH_TOKEN") || localStorage.getItem("authToken") : "";
  const canSave = Boolean(authToken);

  const update = (k, v) => setProfile((p) => ({ ...p, [k]: v }));

  async function saveProfile() {
    setSaveStatus("saving");
    setError("");

    if (!canSave) {
      setSaveStatus("error");
      setError("Log in to save this profile to your account.");
      return;
    }

    try {
      const response = await fetch(`${API_BASE}/profile`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          fullName: profile.name,
          email: profile.email,
          phoneNumber: profile.phoneNumber,
          profilePhotoPath: profile.profilePhotoPath,
          dateOfBirth: profile.dateOfBirth || null,
          age: profile.age ? Number(profile.age) : null,
          sex: profile.gender,
          bloodType: profile.bloodType,
          heightCm: profile.height ? Number(profile.height) : null,
          weightKg: profile.weight ? Number(profile.weight) : null,
          insuranceProvider: profile.insuranceProvider,
          emergencyContact: profile.emergencyContact,
          address: profile.address,
          country: profile.country,
          preferredLanguage: profile.preferredLanguage,
        }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Unable to save profile.");
      }

      const data = await response.json();
      setProfile((p) => ({
        ...p,
        name: data.profile.full_name ?? p.name,
        email: data.profile.email ?? p.email,
        phoneNumber: data.profile.phone_number ?? p.phoneNumber,
        profilePhotoPath: data.profile.profile_photo_path ?? p.profilePhotoPath,
        dateOfBirth: dateInputValue(data.profile.date_of_birth ?? p.dateOfBirth),
        age: data.profile.age ?? p.age,
        gender: data.profile.sex ?? p.gender,
        bloodType: data.profile.blood_type ?? p.bloodType,
        height: data.profile.height_cm ?? p.height,
        weight: data.profile.weight_kg ?? p.weight,
        insuranceProvider: data.profile.insurance_provider ?? p.insuranceProvider,
        emergencyContact: data.profile.emergency_contact ?? p.emergencyContact,
        address: data.profile.address ?? p.address,
        country: data.profile.country ?? p.country,
        preferredLanguage: data.profile.preferred_language ?? p.preferredLanguage,
      }));
      setSaveStatus("saved");
    } catch (err) {
      setSaveStatus("error");
      setError(err.message || "Unable to save profile.");
    }
  }

  async function addTag(field) {
    const val = tagInput[field].trim();
    if (!val) return;
    try {
      const endpoint = field === "allergies" ? "allergies" : "conditions";
      const response = await fetch(`${API_BASE}/profile/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
        body: JSON.stringify(field === "allergies" ? { substance: val } : { name: val }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `Unable to add ${field}.`);
      const item = field === "allergies" ? data.allergy : data.condition;
      update(field, [...(profile[field] || []), item]);
      setTagInput((t) => ({ ...t, [field]: "" }));
    } catch (err) {
      setError(err.message || `Unable to add ${field}.`);
    }
  }

  async function removeTag(field, i) {
    const item = profile[field][i];
    if (item?.id) {
      const endpoint = field === "allergies" ? "allergies" : "conditions";
      await fetch(`${API_BASE}/profile/${endpoint}/${item.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
    }
    update(field, profile[field].filter((_, idx) => idx !== i));
  }

  return (
    <div>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 18, flexWrap: "wrap" }}>
        <SectionTitle eyebrow="Your medical profile" title="Keep this up to date" sub="Stored details help personalize triage, appointment prep, and drug interaction checks." />
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <GhostButton icon={Check} onClick={saveProfile} disabled={saveStatus === "saving"} style={{ padding: "10px 16px" }}>
            {saveStatus === "saving" ? "Saving…" : "Save profile"}
          </GhostButton>
          {saveStatus === "saved" && <span style={{ color: T.sage, fontSize: 13 }}>Saved</span>}
          {saveStatus === "error" && <span style={{ color: T.red, fontSize: 13 }}>Failed</span>}
        </div>
      </div>
      {error && <p style={{ fontSize: 13, color: T.red, marginBottom: 14 }}>{error}</p>}
      {!canSave && <p style={{ fontSize: 13, color: T.inkSoft, marginTop: -10, marginBottom: 14 }}>No auth token found. Login later to persist changes to your account.</p>}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))", gap: 16 }}>
        <Card>
          <div style={{ fontWeight: 600, marginBottom: 14, color: T.ink }}>Personal details</div>
          <Field label="Full name">
            <input style={inputStyle} value={profile.name} onChange={(e) => update("name", e.target.value)} placeholder="Full name" />
          </Field>
          <Field label="Email">
            <input style={inputStyle} type="email" value={profile.email} onChange={(e) => update("email", e.target.value)} placeholder="Email address" />
          </Field>
          <Field label="Phone number">
            <input style={inputStyle} type="tel" value={profile.phoneNumber} onChange={(e) => update("phoneNumber", e.target.value)} placeholder="Phone number" />
          </Field>
          <Field label="Profile photo">
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div style={{ width: 80, height: 80, borderRadius: "50%", overflow: "hidden", background: T.line, display: "flex", alignItems: "center", justifyContent: "center" }}>
                {profile.profilePhotoPath ? (
                  <img src={profile.profilePhotoPath} alt="Profile" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                ) : (
                  <UserCircle size={38} color={T.inkSoft} />
                )}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <input
                  id="profile-photo-upload"
                  style={{ display: "none" }}
                  type="file"
                  accept="image/*"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      await uploadPhoto(file);
                    } catch (err) {
                      setError(err.message || "Unable to upload photo.");
                    }
                  }}
                />
                <GhostButton icon={Upload} onClick={() => document.getElementById("profile-photo-upload")?.click()} style={{ padding: "9px 12px" }}>
                  {profile.profilePhotoPath ? "Change photo" : "Upload photo"}
                </GhostButton>
                {profile.profilePhotoPath && (
                  <GhostButton icon={X} onClick={async () => {
                    try {
                      await removePhoto();
                    } catch (err) {
                      setError(err.message || "Unable to remove photo.");
                    }
                  }} style={{ padding: "9px 12px" }}>
                    Remove photo
                  </GhostButton>
                )}
              </div>
            </div>
          </Field>
          <div className="responsive-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="Date of birth">
              <input style={inputStyle} type="date" value={dateInputValue(profile.dateOfBirth)} onChange={(e) => update("dateOfBirth", e.target.value)} />
            </Field>
            <Field label="Age">
              <input style={inputStyle} type="number" value={profile.age} onChange={(e) => update("age", e.target.value)} placeholder="Age" />
            </Field>
          </div>
          <div className="responsive-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="Gender">
              <select style={inputStyle} value={profile.gender} onChange={(e) => update("gender", e.target.value)}>
                <option value="">Select</option>
                <option>Female</option>
                <option>Male</option>
                <option>Other</option>
                <option>Prefer not to say</option>
              </select>
            </Field>
            <Field label="Blood group">
              <select style={inputStyle} value={profile.bloodType} onChange={(e) => update("bloodType", e.target.value)}>
                <option value="">Unknown</option>
                {["A+","A-","B+","B-","AB+","AB-","O+","O-"].map((b) => <option key={b}>{b}</option>)}
              </select>
            </Field>
          </div>
        </Card>

        <Card>
          <div style={{ fontWeight: 600, marginBottom: 14, color: T.ink }}>Health & coverage</div>
          <div className="responsive-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="Height (cm)"><input style={inputStyle} type="number" value={profile.height} onChange={(e) => update("height", e.target.value)} placeholder="Height" /></Field>
            <Field label="Weight (kg)"><input style={inputStyle} type="number" value={profile.weight} onChange={(e) => update("weight", e.target.value)} placeholder="Weight" /></Field>
          </div>
          <Field label="Insurance provider"><input style={inputStyle} value={profile.insuranceProvider} onChange={(e) => update("insuranceProvider", e.target.value)} placeholder="Insurance provider" /></Field>
          <Field label="Emergency contact"><input style={inputStyle} value={profile.emergencyContact} onChange={(e) => update("emergencyContact", e.target.value)} placeholder="Emergency contact" /></Field>
          <Field label="Address"><input style={inputStyle} value={profile.address} onChange={(e) => update("address", e.target.value)} placeholder="Address" /></Field>
          <div className="responsive-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="Country"><input style={inputStyle} value={profile.country} onChange={(e) => update("country", e.target.value)} placeholder="Country" /></Field>
            <Field label="Preferred language"><input style={inputStyle} value={profile.preferredLanguage} onChange={(e) => update("preferredLanguage", e.target.value)} placeholder="Preferred language" /></Field>
          </div>
        </Card>
      </div>

      <Card style={{ marginTop: 16 }}>
        <div style={{ fontWeight: 600, marginBottom: 14, color: T.ink }}>Allergies</div>
        <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          <input style={inputStyle} value={tagInput.allergies} onChange={(e) => setTagInput((t) => ({ ...t, allergies: e.target.value }))} onKeyDown={(e) => e.key === "Enter" && addTag("allergies")} placeholder="e.g. Penicillin" />
          <GhostButton icon={Plus} onClick={() => addTag("allergies")} style={{ padding: "9px 12px" }}>Add</GhostButton>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {(profile.allergies || []).map((a, i) => (
            <span key={i} style={{ display: "flex", alignItems: "center", gap: 6, background: `${T.red}14`, color: T.red, padding: "5px 10px", borderRadius: 999, fontSize: 12.5, fontWeight: 600 }}>
              {a.substance || a} <X size={12} style={{ cursor: "pointer" }} onClick={() => removeTag("allergies", i)} />
            </span>
          ))}
          {!(profile.allergies || []).length && <span style={{ fontSize: 13, color: T.inkSoft }}>No known allergies added.</span>}
        </div>

        <div style={{ fontWeight: 600, margin: "20px 0 14px", color: T.ink }}>Chronic conditions</div>
        <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          <input style={inputStyle} value={tagInput.conditions} onChange={(e) => setTagInput((t) => ({ ...t, conditions: e.target.value }))} onKeyDown={(e) => e.key === "Enter" && addTag("conditions")} placeholder="e.g. Asthma" />
          <GhostButton icon={Plus} onClick={() => addTag("conditions")} style={{ padding: "9px 12px" }}>Add</GhostButton>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {(profile.conditions || []).map((a, i) => (
            <span key={i} style={{ display: "flex", alignItems: "center", gap: 6, background: `${T.blue}14`, color: T.blue, padding: "5px 10px", borderRadius: 999, fontSize: 12.5, fontWeight: 600 }}>
              {a.name || a} <X size={12} style={{ cursor: "pointer" }} onClick={() => removeTag("conditions", i)} />
            </span>
          ))}
          {!(profile.conditions || []).length && <span style={{ fontSize: 13, color: T.inkSoft }}>None added.</span>}
        </div>
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------------
   TIMELINE
----------------------------------------------------------------*/
function TimelinePage({ authToken }) {
  const [entries, setEntries] = useState([]);
  const [form, setForm] = useState({ severity: 5, temperatureF: "", heartRate: "", symptomText: "" });
  const [status, setStatus] = useState("");

  async function loadEntries() {
    const response = await fetch(`${API_BASE}/symptoms/timeline`, { headers: { Authorization: `Bearer ${authToken}` } });
    if (!response.ok) throw new Error("Unable to load timeline.");
    const data = await response.json();
    setEntries(data.entries || []);
  }

  useEffect(() => {
    if (authToken) loadEntries().catch((err) => setStatus(err.message));
  }, [authToken]);

  async function addEntry() {
    setStatus("Saving…");
    try {
      const response = await fetch(`${API_BASE}/symptoms/timeline`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({
          severity: Number(form.severity),
          temperatureF: form.temperatureF ? Number(form.temperatureF) : null,
          heartRate: form.heartRate ? Number(form.heartRate) : null,
          symptomText: form.symptomText || null,
        }),
      });
      if (!response.ok) throw new Error("Unable to save timeline entry.");
      setForm({ severity: 5, temperatureF: "", heartRate: "", symptomText: "" });
      await loadEntries();
      setStatus("Saved");
    } catch (err) {
      setStatus(err.message);
    }
  }

  const timelineData = entries.map((entry) => ({
    day: new Date(entry.recorded_at).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    severity: entry.severity,
    temp: entry.temperature_f,
    hr: entry.heart_rate,
  }));

  return (
    <div>
      <SectionTitle eyebrow="Symptom timeline" title="How you've trended" sub="A visual log of severity, temperature, and heart rate — useful to bring to an appointment." />
      <Card style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 600, marginBottom: 12, color: T.ink }}>Log a reading</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
          <label style={{ fontSize: 12.5, color: T.inkSoft }}>Severity (1–10)<input style={inputStyle} type="number" min="1" max="10" value={form.severity} onChange={(e) => setForm((f) => ({ ...f, severity: e.target.value }))} /></label>
          <label style={{ fontSize: 12.5, color: T.inkSoft }}>Temperature °F<input style={inputStyle} type="number" step="0.1" value={form.temperatureF} onChange={(e) => setForm((f) => ({ ...f, temperatureF: e.target.value }))} /></label>
          <label style={{ fontSize: 12.5, color: T.inkSoft }}>Heart rate<input style={inputStyle} type="number" value={form.heartRate} onChange={(e) => setForm((f) => ({ ...f, heartRate: e.target.value }))} /></label>
        </div>
        <input style={{ ...inputStyle, marginTop: 10 }} value={form.symptomText} onChange={(e) => setForm((f) => ({ ...f, symptomText: e.target.value }))} placeholder="What are you noticing?" />
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10 }}><GhostButton icon={Check} onClick={addEntry}>Save reading</GhostButton>{status && <span style={{ fontSize: 13, color: status === "Saved" ? T.sage : T.red }}>{status}</span>}</div>
      </Card>
      <Card>
        <div style={{ fontWeight: 600, marginBottom: 4, color: T.ink }}>Severity over time</div>
        <div style={{ fontSize: 12.5, color: T.inkSoft, marginBottom: 10 }}>Saved readings · self-reported, 1–10 scale</div>
        <div style={{ width: "100%", height: 260 }}>
          <ResponsiveContainer>
            <LineChart data={timelineData} margin={{ left: -12, right: 10, top: 6 }}>
              <CartesianGrid stroke={T.line} vertical={false} />
              <XAxis dataKey="day" tick={{ fontSize: 11.5, fill: T.inkSoft }} axisLine={{ stroke: T.line }} tickLine={false} />
              <YAxis tick={{ fontSize: 11.5, fill: T.inkSoft }} domain={[0, 10]} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={{ borderRadius: 10, border: `1px solid ${T.line}`, fontSize: 12.5 }} />
              <Line type="monotone" dataKey="severity" stroke={T.clay} strokeWidth={2.5} dot={{ r: 3.5 }} name="Severity" />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16, marginTop: 16 }}>
        <Card>
          <div style={{ fontWeight: 600, marginBottom: 10, color: T.ink }}>Temperature (°F)</div>
          <div style={{ width: "100%", height: 200 }}>
            <ResponsiveContainer>
              <LineChart data={timelineData} margin={{ left: -18, right: 10 }}>
                <CartesianGrid stroke={T.line} vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 10.5, fill: T.inkSoft }} axisLine={{ stroke: T.line }} tickLine={false} />
                <YAxis tick={{ fontSize: 10.5, fill: T.inkSoft }} domain={[97, 103]} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 10, border: `1px solid ${T.line}`, fontSize: 12.5 }} />
                <Line type="monotone" dataKey="temp" stroke={T.red} strokeWidth={2} dot={{ r: 3 }} name="Temp" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card>
          <div style={{ fontWeight: 600, marginBottom: 10, color: T.ink }}>Heart rate (bpm)</div>
          <div style={{ width: "100%", height: 200 }}>
            <ResponsiveContainer>
              <LineChart data={timelineData} margin={{ left: -18, right: 10 }}>
                <CartesianGrid stroke={T.line} vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 10.5, fill: T.inkSoft }} axisLine={{ stroke: T.line }} tickLine={false} />
                <YAxis tick={{ fontSize: 10.5, fill: T.inkSoft }} domain={[60, 100]} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 10, border: `1px solid ${T.line}`, fontSize: 12.5 }} />
                <Line type="monotone" dataKey="hr" stroke={T.blue} strokeWidth={2} dot={{ r: 3 }} name="HR" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>
      <Card style={{ marginTop: 16, display: "flex", alignItems: "center", gap: 12, background: `${T.sage}10`, border: `1px solid ${T.sage}40` }}>
        <Activity size={18} color={T.sage} />
        <div style={{ fontSize: 13.5, color: T.ink }}>{entries.length ? "Your saved readings appear here for future visits." : "No readings saved yet. Add your first reading above."}</div>
      </Card>
    </div>
  );
}


/* ---------------------------------------------------------------
   APPOINTMENT PREP
----------------------------------------------------------------*/
function AppointmentPrep({ authToken, onAppointmentChanged }) {
  const [items, setItems] = useState([
    { id: 1, label: "Photo ID and insurance card", done: false },
    { id: 2, label: "List of current medications and dosages", done: false },
    { id: 3, label: "Recent symptom timeline or diary", done: true },
    { id: 4, label: "Blood pressure / temperature readings, if tracked", done: false },
    { id: 5, label: "Any prior test results or imaging", done: false },
    { id: 6, label: "Questions to ask the doctor", done: false },
  ]);
  const [question, setQuestion] = useState("");
  const [questions, setQuestions] = useState([
    "Could this be related to my existing condition?",
    "What symptoms should send me straight to the ER?",
  ]);
  const [appointmentId, setAppointmentId] = useState(null);
  const [saveStatus, setSaveStatus] = useState("");
  const [appointmentLocation, setAppointmentLocation] = useState("");
  const [scheduledFor, setScheduledFor] = useState("");
  const [appointmentSaveStatus, setAppointmentSaveStatus] = useState("");
  const [isEditingAppointment, setIsEditingAppointment] = useState(false);

  useEffect(() => {
    async function loadAppointment() {
      const response = await fetch(`${API_BASE}/providers/appointments`, { headers: { Authorization: `Bearer ${authToken}` } });
      if (!response.ok) return;
      const data = await response.json();
      const appointment = data.appointments?.[0];
      if (appointment) {
        setAppointmentId(appointment.id);
        setAppointmentLocation(appointment.location || "");
        setScheduledFor(dateTimeInputValue(appointment.scheduled_for));
        if (Array.isArray(appointment.checklist) && appointment.checklist.length) setItems(appointment.checklist);
        if (Array.isArray(appointment.questions) && appointment.questions.length) setQuestions(appointment.questions);
      }
    }
    if (authToken) loadAppointment().catch(() => {});
  }, [authToken]);

  async function persist(nextItems, nextQuestions) {
    setSaveStatus("Saving…");
    const options = { headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` } };
    const response = appointmentId
      ? await fetch(`${API_BASE}/providers/appointments/${appointmentId}`, { ...options, method: "PATCH", body: JSON.stringify({ checklist: nextItems, questions: nextQuestions }) })
      : await fetch(`${API_BASE}/providers/appointments`, { ...options, method: "POST", body: JSON.stringify({ checklist: nextItems, questions: nextQuestions }) });
    if (!response.ok) throw new Error("Unable to save appointment prep.");
    const data = await response.json();
    if (!appointmentId) setAppointmentId(data.appointment.id);
    setSaveStatus("Saved");
  }

  async function saveAppointmentDetails(event) {
    event.preventDefault();
    setAppointmentSaveStatus("Saving…");
    const details = {
      location: appointmentLocation.trim(),
      scheduledFor: new Date(scheduledFor).toISOString(),
    };
    const options = { headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` } };

    try {
      const response = appointmentId
        ? await fetch(`${API_BASE}/providers/appointments/${appointmentId}`, { ...options, method: "PATCH", body: JSON.stringify(details) })
        : await fetch(`${API_BASE}/providers/appointments`, { ...options, method: "POST", body: JSON.stringify({ ...details, checklist: items, questions }) });
      if (!response.ok) throw new Error("Unable to save appointment details.");
      const data = await response.json();
      setAppointmentId(data.appointment.id);
      setAppointmentLocation(data.appointment.location || details.location);
      setScheduledFor(dateTimeInputValue(data.appointment.scheduled_for || details.scheduledFor));
      setAppointmentSaveStatus("Appointment saved.");
      setIsEditingAppointment(false);
      await onAppointmentChanged?.();
    } catch {
      setAppointmentSaveStatus("Could not save appointment. Try again.");
    }
  }

  async function deleteAppointment() {
    if (!appointmentId) return;
    setAppointmentSaveStatus("Deleting appointment…");
    const options = { headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` } };
    try {
      const response = await fetch(`${API_BASE}/providers/appointments/${appointmentId}`, {
        ...options,
        method: "PATCH",
        body: JSON.stringify({ clearSchedule: true }),
      });
      if (!response.ok) throw new Error("Unable to delete appointment.");
      setAppointmentLocation("");
      setScheduledFor("");
      setIsEditingAppointment(false);
      setAppointmentSaveStatus("Appointment deleted.");
      await onAppointmentChanged?.();
    } catch {
      setAppointmentSaveStatus("Could not delete appointment. Try again.");
    }
  }

  const toggle = (id) => {
    const nextItems = items.map((i) => (i.id === id ? { ...i, done: !i.done } : i));
    setItems(nextItems);
    persist(nextItems, questions).catch(() => setSaveStatus("Save failed"));
  };
  const addQuestion = () => {
    if (!question.trim()) return;
    const nextQuestions = [...questions, question.trim()];
    setQuestions(nextQuestions);
    setQuestion("");
    persist(items, nextQuestions).catch(() => setSaveStatus("Save failed"));
  };
  const doneCount = items.filter((i) => i.done).length;
  const hasSavedAppointment = Boolean(appointmentId && appointmentLocation && scheduledFor);

  return (
    <div>
      <SectionTitle eyebrow="Appointment prep" title="Get ready for your visit" sub="A personalized checklist based on your recent symptom check." />
      {saveStatus && <div style={{ fontSize: 13, color: saveStatus === "Saved" ? T.sage : T.inkSoft, marginBottom: 10 }}>{saveStatus}</div>}
      {hasSavedAppointment && !isEditingAppointment ? (
        <Card style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 14 }}>
            <div style={{ display: "grid", gap: 8 }}>
              <div style={{ fontWeight: 600, color: T.ink }}>Saved appointment</div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, color: T.inkSoft, fontSize: 14 }}>
                <MapPin size={16} aria-hidden="true" />{appointmentLocation}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, color: T.inkSoft, fontSize: 14 }}>
                <CalendarCheck size={16} aria-hidden="true" />{new Date(scheduledFor).toLocaleString()}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <GhostButton onClick={() => { setAppointmentSaveStatus(""); setIsEditingAppointment(true); }}>Edit</GhostButton>
              <button
                type="button"
                aria-label="Delete appointment"
                title="Delete appointment"
                onClick={deleteAppointment}
                disabled={appointmentSaveStatus === "Deleting appointment…"}
                style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, border: `1px solid ${T.line}`, borderRadius: 9, background: "transparent", color: T.red, cursor: "pointer" }}
              >
                <Trash2 size={17} />
              </button>
            </div>
          </div>
          {appointmentSaveStatus && <div role="status" style={{ fontSize: 13, color: T.inkSoft, marginTop: 10 }}>{appointmentSaveStatus}</div>}
        </Card>
      ) : (
        <Card style={{ marginBottom: 16 }}>
          <div style={{ fontWeight: 600, color: T.ink, marginBottom: 14 }}>Appointment details</div>
          <form onSubmit={saveAppointmentDetails}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0 14px" }}>
              <Field label="Place of appointment">
                <input
                  aria-label="Place of appointment"
                  style={inputStyle}
                  value={appointmentLocation}
                  onChange={(event) => setAppointmentLocation(event.target.value)}
                  placeholder="Clinic, hospital, or address"
                  required
                />
              </Field>
              <Field label="Date and time">
                <input
                  aria-label="Appointment date and time"
                  style={inputStyle}
                  type="datetime-local"
                  value={scheduledFor}
                  onChange={(event) => setScheduledFor(event.target.value)}
                  required
                />
              </Field>
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
              <span role="status" style={{ fontSize: 13, color: appointmentSaveStatus === "Appointment saved." ? T.sage : T.inkSoft }}>{appointmentSaveStatus}</span>
              <PrimaryButton icon={CalendarCheck} disabled={!appointmentLocation.trim() || !scheduledFor || appointmentSaveStatus === "Saving…"}>
                Save appointment
              </PrimaryButton>
            </div>
          </form>
        </Card>
      )}
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <div style={{ fontWeight: 600, color: T.ink }}>What to bring</div>
          <Pill color={T.teal}>{doneCount}/{items.length} ready</Pill>
        </div>
        {items.map((i) => (
          <div key={i.id} onClick={() => toggle(i.id)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 4px", borderBottom: `1px solid ${T.line}`, cursor: "pointer" }}>
            <div style={{ width: 20, height: 20, borderRadius: 6, border: `1.5px solid ${i.done ? T.teal : T.line}`, background: i.done ? T.teal : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              {i.done && <Check size={13} color="#fff" />}
            </div>
            <span style={{ fontSize: 14, color: i.done ? T.inkSoft : T.ink, textDecoration: i.done ? "line-through" : "none" }}>{i.label}</span>
          </div>
        ))}
      </Card>

      <Card style={{ marginTop: 16 }}>
        <div style={{ fontWeight: 600, marginBottom: 12, color: T.ink }}>Questions to ask</div>
        {questions.map((q, i) => (
          <div key={i} style={{ display: "flex", gap: 10, fontSize: 14, color: T.ink, padding: "8px 0", borderBottom: i < questions.length - 1 ? `1px solid ${T.line}` : "none" }}>
            <span style={{ color: T.clay, fontWeight: 700 }}>Q{i + 1}</span> {q}
          </div>
        ))}
        <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
          <input style={inputStyle} value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addQuestion()} placeholder="Add your own question" />
          <GhostButton icon={Plus} onClick={addQuestion} style={{ padding: "9px 12px" }}>Add</GhostButton>
        </div>
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------------
  DOCTOR FINDER
----------------------------------------------------------------*/
// Helper: distance in meters between two lat/lon
function haversine(lat1, lon1, lat2, lon2) {
  const toRad = (v) => (v * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function healthcareTypeFromTags(tags = {}) {
  const amenity = String(tags.amenity || "").toLowerCase();
  const healthcare = String(tags.healthcare || "").toLowerCase();
  const shop = String(tags.shop || "").toLowerCase();

  if (amenity === "hospital" || healthcare === "hospital" || healthcare === "medical_centre") return "hospital";
  if (amenity === "pharmacy" || healthcare === "pharmacy" || shop === "chemist") return "pharmacy";
  if (amenity === "urgent_care" || healthcare === "urgent_care") return "urgent_care";
  if (amenity === "laboratory" || healthcare === "laboratory") return "laboratory";
  if (["doctors", "doctor", "dentist"].includes(amenity) || ["doctor", "dentist"].includes(healthcare)) return "doctor";
  if (["clinic", "health_centre"].includes(amenity) || ["clinic", "health_centre"].includes(healthcare)) return "clinic";
  return "healthcare";
}

function DoctorFinder() {
  const [query, setQuery] = useState("");
  const [locationQuery, setLocationQuery] = useState("");
  const [locationLabel, setLocationLabel] = useState("");
  const [typeFilter, setTypeFilter] = useState("All");
  const [radius, setRadius] = useState(2500); // meters
  const [loc, setLoc] = useState(null);
  const [places, setPlaces] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [useGoogle, setUseGoogle] = useState(false);
  const [showApiInput, setShowApiInput] = useState(false);
  const [googleKey, setGoogleKey] = useState(() => {
    try { return localStorage.getItem('VITE_GOOGLE_PLACES_KEY') || import.meta.env.VITE_GOOGLE_PLACES_KEY || ''; } catch { return ''; }
  });

  const TYPES = ["All", "hospital", "clinic", "pharmacy", "urgent_care", "laboratory", "doctor"];

  useEffect(() => {
    if (googleKey && !useGoogle) {
      setUseGoogle(true);
    }
  }, [googleKey, useGoogle]);

  async function fetchNearby(latitude, longitude, searchRadius, requestedType = typeFilter) {
    setLoading(true);
    setError("");
    try {
      if (useGoogle && googleKey) {
        return await fetchNearbyGoogle(latitude, longitude, searchRadius);
      }

      // Use backend proxy to avoid browser CORS/rate-limit issues with Overpass
      const token = localStorage.getItem("AUTH_TOKEN") || "";
      const params = new URLSearchParams({
        lat: latitude,
        lon: longitude,
        radius: searchRadius,
        type: requestedType === "All" ? "all" : requestedType,
      });
      const proxyUrl = import.meta.env.DEV
        ? `${API_BASE}/ai/nearby-providers?${params}`
        : `/api/nearby-providers?${params}`;
      const proxyResp = await fetch(proxyUrl, {
        headers: import.meta.env.DEV && token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await proxyResp.json().catch(() => ({}));
      if (!proxyResp.ok) throw new Error(data.error || "Live provider search is temporarily unavailable. Please try again.");

      const providers = (data.elements || []).map((element) => {
        const latitudeForPlace = Number(element.lat ?? element.center?.lat);
        const longitudeForPlace = Number(element.lon ?? element.center?.lon);
        const tags = element.tags || {};
        return {
          id: `${element.type || "place"}-${element.id}`,
          name: tags.name || tags.operator || "Unnamed healthcare provider",
          type: healthcareTypeFromTags(tags),
          lat: latitudeForPlace,
          lon: longitudeForPlace,
          phone: tags.phone || tags["contact:phone"] || null,
          website: tags.website || tags.url || null,
          opening_hours: tags.opening_hours || null,
          distance: haversine(latitude, longitude, latitudeForPlace, longitudeForPlace),
          tags,
        };
      }).filter((place) => Number.isFinite(place.lat) && Number.isFinite(place.lon));

      const deduplicated = [];
      const seen = new Set();
      for (const place of providers) {
        const key = `${place.name}|${place.type}|${Math.round(place.lat * 10000)}|${Math.round(place.lon * 10000)}`;
        if (!seen.has(key)) { seen.add(key); deduplicated.push(place); }
      }
      deduplicated.sort((first, second) => first.distance - second.distance);
      setPlaces(deduplicated);
    } catch (fetchError) {
      setPlaces([]);
      setError(fetchError.message || "Live provider search is temporarily unavailable. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function searchByLocation(event) {
    event.preventDefault();
    const searchText = locationQuery.trim();
    if (searchText.length < 3) {
      setError("Enter a city, address, or postal code to search.");
      return;
    }

    setLoading(true);
    setError("");
    setPlaces([]);
    try {
      const geocodeUrl = import.meta.env.DEV
        ? `${API_BASE}/providers/geocode?q=${encodeURIComponent(searchText)}`
        : `/api/geocode?q=${encodeURIComponent(searchText)}`;
      const response = await fetch(geocodeUrl);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Location search is temporarily unavailable.");
      const location = data.locations?.[0];
      if (!location) throw new Error("No matching location found. Try adding a city or country.");

      const latitude = Number(location.lat);
      const longitude = Number(location.lon);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        throw new Error("That location could not be mapped. Try a more specific search.");
      }

      setLoc({ lat: latitude, lon: longitude, accuracy: null });
      setLocationLabel(location.displayName);
      await fetchNearby(latitude, longitude, radius);
    } catch (searchError) {
      setPlaces([]);
      setError(searchError.message || "Location search is temporarily unavailable.");
      setLoading(false);
    }
  }

  function loadGoogleMaps(key) {
    return new Promise((resolve, reject) => {
      if (window.google && window.google.maps && window.google.maps.places) return resolve(window.google);
      const id = `gmaps-${key}`;
      if (document.getElementById(id)) {
        const check = () => (window.google && window.google.maps && window.google.maps.places) ? resolve(window.google) : setTimeout(check, 200);
        return check();
      }
      const s = document.createElement('script');
      s.id = id;
      s.src = `https://maps.googleapis.com/maps/api/js?key=${key}&libraries=places`;
      s.async = true;
      s.defer = true;
      s.onload = () => (window.google && window.google.maps && window.google.maps.places) ? resolve(window.google) : reject(new Error('Google Maps failed to load'));
      s.onerror = () => reject(new Error('Google Maps script failed to load'));
      document.head.appendChild(s);
    });
  }

  async function fetchNearbyGoogle(lat, lon, rad) {
    try {
      await loadGoogleMaps(googleKey);
      setError('');
      const mapDiv = document.createElement('div');
      const map = new window.google.maps.Map(mapDiv);
      const service = new window.google.maps.places.PlacesService(map);
      const request = {
        location: new window.google.maps.LatLng(lat, lon),
        radius: rad,
        keyword: query || undefined,
      };

      const results = await new Promise((resolve, reject) => {
        service.nearbySearch(request, (res, status, pagination) => {
          if (status === window.google.maps.places.PlacesServiceStatus.OK && res) return resolve(res);
          if (status === window.google.maps.places.PlacesServiceStatus.ZERO_RESULTS) return resolve([]);
          return reject(new Error('Google Places search failed: ' + status));
        });
      });

      // For each place, optionally fetch details for phone/website
      const out = await Promise.all(results.map((pl) => new Promise((resolve) => {
        const r = { id: pl.place_id, name: pl.name, lat: pl.geometry?.location?.lat(), lon: pl.geometry?.location?.lng(), distance: haversine(lat, lon, pl.geometry.location.lat(), pl.geometry.location.lng()), rating: pl.rating, user_ratings_total: pl.user_ratings_total, open_now: pl.opening_hours?.isOpen?.(), types: pl.types };
        service.getDetails({ placeId: pl.place_id, fields: ['formatted_phone_number', 'website', 'opening_hours'] }, (det, st) => {
          if (det) { r.phone = det.formatted_phone_number || r.phone; r.website = det.website || r.website; r.opening_hours = det.opening_hours?.weekday_text || r.opening_hours; }
          resolve(r);
        });
      })));

      out.sort((a,b)=> (a.distance||0)-(b.distance||0));
      setPlaces(out);
    } catch (e) {
      setError(String(e));
      setPlaces([]);
      setLoading(false);
    }
  }

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      setError("Location access is not supported by this browser.");
      return; 
    }
    setError("");
    setPlaces([]);
    setLoading(true);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        setLoc({ lat: latitude, lon: longitude, accuracy });
        setLocationLabel("Current location");
        fetchNearby(latitude, longitude, radius);
      },
      (geolocationError) => {
        setError(`Could not get your location: ${geolocationError.message}. Search by address instead.`);
        setLoading(false);
      },
      { enableHighAccuracy: true, maximumAge: 60000, timeout: 12000 }
    );
  }

  const filtered = places.filter((p) => {
    if (typeFilter !== "All" && p.type !== typeFilter) return false;
    if (query && !p.name.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  });

  return (
    <div>
      <SectionTitle eyebrow="Doctor finder" title="Find nearby care" sub="Search hospitals, clinics, pharmacies, urgent care, labs, and doctors by place or current location." />

      <Card style={{ marginBottom: 12 }}>
        <form onSubmit={searchByLocation} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <input aria-label="City, address, or postal code" value={locationQuery} onChange={(event) => setLocationQuery(event.target.value)} placeholder="City, address, or postal code" style={{ ...inputStyle, width: '100%' }} />
          </div>
          <PrimaryButton icon={Search} disabled={loading || locationQuery.trim().length < 3}>Search location</PrimaryButton>
          <PrimaryButton icon={MapPin} disabled={loading} onClick={useCurrentLocation}>Use my location</PrimaryButton>
        </form>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}>
          <input aria-label="Search providers by name" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter by provider name" style={{ ...inputStyle, flex: "1 1 220px" }} />
          <select aria-label="Provider type" value={typeFilter} onChange={(event) => {
            const nextType = event.target.value;
            setTypeFilter(nextType);
            if (loc) fetchNearby(loc.lat, loc.lon, radius, nextType);
          }} style={{ ...inputStyle, width: 160 }}>
            {TYPES.map((type) => <option key={type} value={type}>{type === "All" ? "All care types" : type.replaceAll("_", " ")}</option>)}
          </select>
          <select aria-label="Search radius" value={radius} onChange={(event) => {
            const nextRadius = Number(event.target.value);
            setRadius(nextRadius);
            if (loc) fetchNearby(loc.lat, loc.lon, nextRadius);
          }} style={{ ...inputStyle, width: 150 }}>
            <option value={1000}>Within 1 km</option>
            <option value={2500}>Within 2.5 km</option>
          </select>
        </div>
        <div style={{ marginTop: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input 
              type="checkbox" 
              checked={useGoogle} 
              onChange={(e) => {
                setUseGoogle(e.target.checked);
                setShowApiInput(e.target.checked && !googleKey);
              }} 
            /> 
            Use Google Places
          </label>
          {(useGoogle || showApiInput) && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input 
                placeholder="Google API key" 
                value={googleKey} 
                onChange={(e) => setGoogleKey(e.target.value)} 
                style={{ ...inputStyle, width: 320 }} 
              />
              <GhostButton onClick={() => {
                try {
                  localStorage.setItem('VITE_GOOGLE_PLACES_KEY', googleKey);
                  setError('✓ API key saved to localStorage');
                  setShowApiInput(false);
                } catch (e) {
                  setError('Unable to save key to localStorage');
                }
              }}>
                Save key
              </GhostButton>
            </div>
          )}
        </div>
        <div style={{ marginTop: 10, color: T.inkSoft }}>
          {loc ? (
            <div>
              <div style={{ fontWeight: 500, color: T.ink }}>Location: {locationLabel || `${Math.abs(loc.lat).toFixed(4)}° ${loc.lat >= 0 ? "N" : "S"}, ${Math.abs(loc.lon).toFixed(4)}° ${loc.lon >= 0 ? "E" : "W"}`}</div>
              <div style={{ fontSize: 12, marginTop: 4 }}>{Number.isFinite(loc.accuracy) ? `GPS accuracy ±${Math.round(loc.accuracy)} m · ` : ""}Radius: {(radius / 1000).toFixed(radius % 1000 ? 1 : 0)} km</div>
            </div>
          ) : (
            <div style={{ color: T.inkSoft }}>Search a place or use your current location.</div>
          )}
          {error && <div style={{ color: T.red, marginTop: 8, fontSize: 13, display: 'flex', alignItems: 'flex-start', gap: 6 }}><span>⚠️</span> <span>{error}</span></div>}
        </div>
      </Card>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {loading && <Card>🔍 Searching nearby places…</Card>}
        {!loading && !error && filtered.length === 0 && loc && <Card>No mapped providers found in this area. Try a larger radius or another location.</Card>}
        {!loading && !error && filtered.length === 0 && !loc && <Card>Search for a place or use your current location to see nearby care.</Card>}
        {filtered.map((p) => (
          <Card key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <div style={{ width: 44, height: 44, borderRadius: 10, background: T.paper, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <UserCircle size={22} color={T.teal} />
              </div>
              <div>
                <div style={{ fontWeight: 700, color: T.ink }}>{p.name} {typeof p.id === 'string' && p.id.startsWith('demo-') ? '(Demo)' : ''}</div>
                <div style={{ fontSize: 13, color: T.inkSoft }}>{p.type || 'healthcare'} · {p.distance ? `${(p.distance/1609).toFixed(1)} mi` : '—'}</div>
                <div style={{ fontSize: 13, color: T.inkSoft, marginTop: 6 }}>{p.rating ? `⭐ ${p.rating} (${p.user_ratings_total} reviews)` : ''}{p.opening_hours ? `${p.rating ? ' · ' : ''}Hours: ${Array.isArray(p.opening_hours) ? p.opening_hours[0] : p.opening_hours}` : ''}</div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {p.phone && <a href={`tel:${p.phone}`} style={{ color: T.tealDeep, fontWeight: 700, textDecoration: 'none' }}>{p.phone}</a>}
              {p.website && <a href={p.website.startsWith('http')?p.website:`https://${p.website}`} target="_blank" rel="noreferrer" style={{ color: T.tealDeep, textDecoration: 'none' }}>Website</a>}
              <GhostButton icon={MapPin} onClick={()=>{
                const url = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}`;
                window.open(url, '_blank');
              }}>Directions</GhostButton>
            </div>
          </Card>
        ))}
      </div>
      <p style={{ fontSize: 12, color: T.inkSoft, marginTop: 16 }}>Listings are from OpenStreetMap and may be incomplete. Contact a facility to confirm services and hours.</p>
    </div>
  );
}

/* ---------------------------------------------------------------
   MEDICATIONS / INTERACTION CHECKER
----------------------------------------------------------------*/
const KNOWN_INTERACTIONS = [
  { pair: ["warfarin", "ibuprofen"], severity: "High", note: "Increased risk of bleeding when combined." },
  { pair: ["lisinopril", "ibuprofen"], severity: "Moderate", note: "NSAIDs may reduce the blood-pressure-lowering effect." },
  { pair: ["metformin", "alcohol"], severity: "Moderate", note: "Raises risk of lactic acidosis, especially with heavy use." },
  { pair: ["sertraline", "tramadol"], severity: "High", note: "Combined serotonergic effect raises serotonin syndrome risk." },
  { pair: ["simvastatin", "clarithromycin"], severity: "High", note: "Clarithromycin can raise statin levels, increasing muscle-injury risk." },
];

function MedicationsPage({ authToken }) {
  const [meds, setMeds] = useState([]);
  const [input, setInput] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    fetch(`${API_BASE}/medications`, { headers: { Authorization: `Bearer ${authToken}` } })
      .then((response) => response.json())
      .then((data) => setMeds(data.medications || []))
      .catch(() => setStatus("Unable to load medications."));
  }, [authToken]);

  const addMed = async () => {
    if (!input.trim()) return;
    setStatus("Saving…");
    const response = await fetch(`${API_BASE}/medications`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ name: input.trim() }),
    });
    const data = await response.json();
    if (!response.ok) { setStatus(data.error || "Unable to save medication."); return; }
    setMeds((m) => [data.medication, ...m]);
    setInput("");
    setStatus("Saved");
  };
  const removeMed = async (id) => {
    await fetch(`${API_BASE}/medications/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${authToken}` } });
    setMeds((m) => m.filter((med) => med.id !== id));
  };

  const interactions = useMemo(() => {
    const lower = meds.map((m) => (m.name || "").toLowerCase());
    return KNOWN_INTERACTIONS.filter(({ pair }) => pair.every((p) => lower.some((m) => m.includes(p))));
  }, [meds]);

  return (
    <div>
      <SectionTitle eyebrow="Medications" title="Manage your medications" sub="Add what you're taking to check for interactions, duplicates, and allergy conflicts." />
      <Card>
        <div style={{ fontWeight: 600, marginBottom: 12, color: T.ink }}>Current medications</div>
        {status && <div style={{ fontSize: 13, color: status === "Saved" ? T.sage : T.red, marginBottom: 10 }}>{status}</div>}
        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          <input style={inputStyle} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addMed()} placeholder="e.g. Ibuprofen" />
          <GhostButton icon={Plus} onClick={addMed} style={{ padding: "9px 12px" }}>Add</GhostButton>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {meds.map((m) => (
            <div key={m.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 12px", background: T.paper, borderRadius: 8 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: T.ink }}><PillIcon size={14} color={T.teal} />{m.name}</span>
              <Trash2 size={15} color={T.inkSoft} style={{ cursor: "pointer" }} onClick={() => removeMed(m.id)} />
            </div>
          ))}
          {!meds.length && <div style={{ color: T.inkSoft, fontSize: 13.5 }}>No medications added yet.</div>}
        </div>
      </Card>

      <Card style={{ marginTop: 16 }}>
        <div style={{ fontWeight: 600, marginBottom: 12, color: T.ink }}>Interaction check</div>
        {interactions.length ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {interactions.map((it, i) => (
              <div key={i} style={{ display: "flex", gap: 12, padding: "12px 14px", borderRadius: 10, background: it.severity === "High" ? `${T.red}10` : `${T.amber}10`, border: `1px solid ${it.severity === "High" ? T.red : T.amber}40` }}>
                <AlertTriangle size={18} color={it.severity === "High" ? T.red : T.amber} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13.5, color: T.ink, textTransform: "capitalize" }}>{it.pair.join(" + ")} — {it.severity} risk</div>
                  <div style={{ fontSize: 13, color: T.inkSoft, marginTop: 2 }}>{it.note}</div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ fontSize: 13.5, color: T.inkSoft, display: "flex", alignItems: "center", gap: 8 }}>
            <Check size={16} color={T.sage} /> No known interactions found among your current list.
          </div>
        )}
        <p style={{ fontSize: 11.5, color: T.inkSoft, marginTop: 14 }}>This demo checks against a small sample list — not a complete drug database. Always confirm with a pharmacist or physician.</p>
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------------
   ASK AI — MEDICAL CHAT (real Claude API call)
----------------------------------------------------------------*/
function AskAI() {
  const [messages, setMessages] = useState([
    { role: "ai", text: "Ask about conditions like asthma, common symptom causes, or medication uses and side effects. I can explain health topics, but can't diagnose you or recommend personal treatment." },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, loading]);

  async function send() {
    const question = input.trim();
    if (!question || loading) return;
    const userMsg = { role: "user", text: question };
    const history = [...messages, userMsg];
    setMessages(history);
    setInput("");
    setLoading(true);
    setError("");

    try {
      const apiHistory = history
        .filter((m) => m.role === "user" || m.role === "ai")
        .map((m) => ({ role: m.role === "ai" ? "assistant" : "user", content: m.text }));

      const token = localStorage.getItem("AUTH_TOKEN") || "";
      const response = await fetch(`${API_BASE}/ai/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ messages: apiHistory }),
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        const requestError = new Error(errData.error || "Request failed");
        requestError.code = errData.code;
        throw requestError;
      }
      const data = await response.json();
      setMessages((m) => [...m, {
        role: "ai",
        text: data.text || "I wasn't able to generate a response. Please try rephrasing your question.",
        sources: Array.isArray(data.sources) ? data.sources : [],
        provider: data.provider || "offline",
      }]);
    } catch (e) {
      const message = e.code === "AI_PROVIDER_NOT_CONFIGURED"
        ? "Ask AI isn't configured yet. The site administrator needs to add an AI provider key."
        : "Sorry, I couldn't reach the AI service. Please try again in a moment.";
      setError(message);
      setMessages((m) => [...m, { role: "ai", text: message }]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <SectionTitle eyebrow="Ask AI" title="Understand a condition" sub="Learn about conditions, symptoms and possible causes, medication uses, and side effects. Messages are sent to the AI provider configured for this service; avoid sharing identifying details." />
      <Card style={{ display: "flex", flexDirection: "column", height: 440, padding: 0, overflow: "hidden" }}>
        <div style={{ flex: 1, overflowY: "auto", padding: "18px 20px", display: "flex", flexDirection: "column", gap: 14 }}>
          {messages.map((m, i) => (
            <div key={i} style={{ display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start" }}>
              <div style={{
                maxWidth: "80%", fontSize: 13.5, lineHeight: 1.6, padding: "10px 14px", borderRadius: 12, whiteSpace: "pre-wrap",
                background: m.role === "user" ? T.tealDeep : T.paper,
                color: m.role === "user" ? "#fff" : T.ink,
                borderBottomRightRadius: m.role === "user" ? 3 : 12,
                borderBottomLeftRadius: m.role === "user" ? 12 : 3,
              }}>
                {m.provider && <div style={{ fontSize: 10.5, fontWeight: 600, color: T.inkSoft, marginBottom: 4 }}>{m.provider === "offline" ? "Offline guidance" : `Generated by ${m.provider}`}</div>}
                {m.text}
                {m.sources?.length > 0 && (
                  <div style={{ borderTop: `1px solid ${T.line}`, marginTop: 8, paddingTop: 7, display: "grid", gap: 4 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: T.inkSoft }}>Sources</div>
                    {m.sources.map((source) => (
                      <a key={source.url} href={source.url} target="_blank" rel="noreferrer" style={{ fontSize: 11.5, color: T.tealDeep, overflowWrap: "anywhere" }}>
                        {source.title || source.url}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
          {loading && (
            <div style={{ display: "flex", justifyContent: "flex-start" }}>
              <div style={{ fontSize: 13, color: T.inkSoft, padding: "10px 14px", background: T.paper, borderRadius: 12, borderBottomLeftRadius: 3 }}>
                Thinking…
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>
        <div style={{ borderTop: `1px solid ${T.line}`, padding: 14, display: "flex", gap: 8 }}>
          <input style={inputStyle} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} placeholder="Ask about asthma, wheezing, or medication side effects..." disabled={loading} />
          <PrimaryButton icon={Send} onClick={send} disabled={!input.trim() || loading} style={{ padding: "9px 14px" }} />
        </div>
      </Card>
      {error && <p style={{ fontSize: 12, color: T.red, marginTop: 10 }}>{error}</p>}
      <p style={{ fontSize: 11.5, color: T.inkSoft, marginTop: 12 }}>AI responses may be incomplete and are not a substitute for professional medical advice. Seek urgent care for severe or rapidly worsening symptoms.</p>
    </div>
  );
}

function ReportsPage({ authToken, onReportsChanged }) {
  const [reports, setReports] = useState([]);
  const [reportType, setReportType] = useState("lab");
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deletingReportId, setDeletingReportId] = useState(null);
  const [downloadingReportId, setDownloadingReportId] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const fileInputRef = useRef(null);
  const updateReport = useCallback((updatedReport) => {
    setReports((current) => current.map((report) => report.id === updatedReport.id ? { ...report, ...updatedReport } : report));
  }, []);

  useEffect(() => {
    let active = true;

    async function loadReports() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(`${API_BASE}/reports`, {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Unable to load reports.");
        if (active) setReports(Array.isArray(data.reports) ? data.reports : []);
      } catch (err) {
        if (active) setError(err.message || "Unable to load reports.");
      } finally {
        if (active) setLoading(false);
      }
    }

    if (authToken) loadReports();
    return () => { active = false; };
  }, [authToken]);

  async function uploadReport() {
    setError("");
    setNotice("");
    if (!file) {
      setError("Choose a report image or PDF first.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("The file must be 10 MB or smaller.");
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("reportType", reportType);
      const response = await fetch(`${API_BASE}/reports/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
        body: formData,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Unable to upload this report.");

      const report = data.report;
      if (report) setReports((current) => [report, ...current.filter((item) => item.id !== report.id)].slice(0, 20));
      setNotice(report?.extracted_summary
        ? "Report uploaded and summary generated."
        : "Report uploaded. An automated summary is not available for this file.");
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      await onReportsChanged?.();
    } catch (err) {
      setError(err.message || "Unable to upload this report.");
    } finally {
      setUploading(false);
    }
  }

  async function deleteReport(report) {
    if (!window.confirm("Delete this report and its extracted information? This cannot be undone.")) return;
    setError("");
    setNotice("");
    setDeletingReportId(report.id);
    try {
      const response = await fetch(`${API_BASE}/reports/${report.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Unable to delete this report.");
      }
      setReports((current) => current.filter((item) => item.id !== report.id));
      setNotice("Report deleted.");
      await onReportsChanged?.();
    } catch (err) {
      setError(err.message || "Unable to delete this report.");
    } finally {
      setDeletingReportId(null);
    }
  }

  async function downloadReport(report) {
    setError("");
    setDownloadingReportId(report.id);
    try {
      const response = await fetch(`${API_BASE}/reports/${report.id}/file`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Unable to download this report.");
      }
      const file = await response.blob();
      const objectUrl = URL.createObjectURL(file);
      const anchor = document.createElement("a");
      const extension = file.type === "application/pdf" ? ".pdf" : file.type === "image/png" ? ".png" : file.type === "image/webp" ? ".webp" : ".jpg";
      anchor.href = objectUrl;
      anchor.download = report.original_name || `medical-report-${report.id}${extension}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (err) {
      setError(err.message || "Unable to download this report.");
    } finally {
      setDownloadingReportId(null);
    }
  }

  function getSummarySections(value) {
    if (!value) return [];
    let summary = value;
    if (typeof summary === "string") {
      try { summary = JSON.parse(summary); } catch { return []; }
    }
    if (!summary || typeof summary !== "object") return [];
    return [
      ["Key findings", summary.key_findings],
      ["Diagnoses", summary.diagnoses],
      ["Medications", summary.medications],
      ["Abnormal values", summary.abnormal_values],
      ["Warnings", summary.warnings],
      ["Questions for your clinician", summary.follow_up_questions],
    ].filter(([, items]) => Array.isArray(items) && items.length > 0);
  }

  function formatSummaryItem(item) {
    if (typeof item === "string") return item;
    if (!item || typeof item !== "object") return String(item ?? "");
    return Object.entries(item)
      .map(([key, value]) => `${key.replaceAll("_", " ")}: ${Array.isArray(value) ? value.join(", ") : value}`)
      .join(" · ");
  }

  return (
    <div>
      <SectionTitle eyebrow="Reports" title="Medical reports" sub="Keep uploaded reports and any available extracted notes together." />
      <p style={{ color: T.inkSoft, fontSize: 13, lineHeight: 1.5, margin: "-6px 0 16px" }}>
        Gemini processes uploaded files to extract report information. Redact personal identifiers first, and review results with your clinician.
      </p>
      <Card style={{ marginBottom: 20 }}>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(180px, 240px) auto", alignItems: "end", gap: 12 }} className="report-upload-row">
          <label className="auth-field">
            <span>Report image or PDF</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf,image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              onChange={(event) => setFile(event.target.files?.[0] || null)}
              style={{ width: "100%", minHeight: 42, padding: 8, border: `1px solid ${T.line}`, borderRadius: 8, background: "#fff" }}
            />
          </label>
          <label className="auth-field">
            <span>Report type</span>
            <select value={reportType} onChange={(event) => setReportType(event.target.value)} style={inputStyle}>
              <option value="lab">Lab results</option>
              <option value="imaging">Imaging</option>
              <option value="discharge_summary">Discharge summary</option>
              <option value="prescription">Prescription</option>
              <option value="other">Other</option>
            </select>
          </label>
          <PrimaryButton icon={Upload} onClick={uploadReport} disabled={uploading || !file} style={{ justifyContent: "center", minHeight: 42 }}>
            {uploading ? "Uploading…" : "Upload report"}
          </PrimaryButton>
        </div>
        {file && <div style={{ color: T.inkSoft, fontSize: 12.5, marginTop: 10 }}>{file.name}</div>}
      </Card>

      {error && <div role="alert" style={{ color: T.red, fontSize: 13, marginBottom: 14 }}>{error}</div>}
      {notice && <div role="status" style={{ color: T.sage, fontSize: 13, marginBottom: 14 }}>{notice}</div>}
      <DocumentIntelligence reports={reports} authToken={authToken} onReportUpdate={updateReport} />
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 12 }}>
        <h2 style={{ margin: 0, color: T.ink, fontSize: 18 }}>Recent uploads</h2>
        <span style={{ color: T.inkSoft, fontSize: 12.5 }}>{reports.length} of 20</span>
      </div>
      {loading && <p style={{ color: T.inkSoft }}>Loading reports…</p>}
      {!loading && !error && reports.length === 0 && (
        <Card><div style={{ color: T.inkSoft }}>No reports uploaded yet.</div></Card>
      )}
      <div style={{ display: "grid", gap: 12 }}>
        {reports.map((report) => {
          const summarySections = getSummarySections(report.extracted_summary);
          return (
            <Card key={report.id} style={{ padding: "16px 18px" }}>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 10 }}>
                <div>
                  <strong style={{ color: T.ink, textTransform: "capitalize" }}>{String(report.report_type || "Report").replaceAll("_", " ")}</strong>
                  {report.original_name && <div style={{ color: T.inkSoft, fontSize: 12.5, marginTop: 4 }}>{report.original_name}</div>}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <time style={{ color: T.inkSoft, fontSize: 12 }}>{report.uploaded_at ? new Date(report.uploaded_at).toLocaleDateString() : "Recently uploaded"}</time>
                    <button
                      type="button"
                      aria-label={`Download ${report.original_name || "report file"}`}
                      title="Download original report"
                      onClick={() => downloadReport(report)}
                      disabled={downloadingReportId === report.id}
                      style={{ display: "inline-flex", alignItems: "center", gap: 6, border: "none", background: "transparent", color: T.tealDeep, font: "inherit", cursor: downloadingReportId === report.id ? "wait" : "pointer" }}
                    >
                      <Download size={15} aria-hidden="true" />Download
                    </button>
                  <button
                    type="button"
                    aria-label={`Delete ${String(report.report_type || "report").replaceAll("_", " ")}`}
                    title="Delete report"
                    onClick={() => deleteReport(report)}
                    disabled={deletingReportId === report.id}
                    style={{ display: "inline-flex", alignItems: "center", gap: 6, border: "none", background: "transparent", color: T.red, font: "inherit", cursor: deletingReportId === report.id ? "wait" : "pointer" }}
                  >
                    <Trash2 size={15} aria-hidden="true" />Delete
                  </button>
                </div>
              </div>
              {summarySections.length > 0 ? (
                <div style={{ display: "grid", gap: 10 }}>
                  {summarySections.map(([label, items]) => (
                    <div key={label}>
                      <div style={{ color: T.inkSoft, fontSize: 12, fontWeight: 700, marginBottom: 4 }}>{label}</div>
                      <ul style={{ margin: 0, paddingLeft: 20, color: T.ink, fontSize: 13.5, lineHeight: 1.55 }}>
                        {items.map((item, index) => <li key={`${label}-${index}`}>{formatSummaryItem(item)}</li>)}
                      </ul>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ color: T.inkSoft, fontSize: 13, lineHeight: 1.5 }}>The upload is saved, but no automated summary was returned for this file.</div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   APP SHELL
----------------------------------------------------------------*/
const NAV = [
  { key: "home", label: "Home", icon: Home },
  { key: "symptom", label: "Symptom check", icon: Stethoscope },
  { key: "timeline", label: "Timeline", icon: Activity },
  { key: "appointments", label: "Appointment prep", icon: CalendarCheck },
  { key: "doctors", label: "Find a doctor", icon: MapPin },
  { key: "meds", label: "Medications", icon: PillIcon },
  { key: "ask", label: "Ask AI", icon: MessageCircleQuestion },
  { key: "reports", label: "Reports", icon: FileText },
  { key: "evaluation", label: "Evaluation", icon: BarChart3 },
  { key: "showcase", label: "Demo Day", icon: Sparkles },
  { key: "profile", label: "Profile", icon: UserCircle },
];
const MOBILE_NAV_KEYS = ["home", "symptom", "timeline", "appointments", "profile"];

function createEmptyProfile() {
  return {
    name: "",
    email: "",
    phoneNumber: "",
    profilePhotoPath: "",
    dateOfBirth: "",
    age: "",
    gender: "",
    bloodType: "",
    height: "",
    weight: "",
    insuranceProvider: "",
    emergencyContact: "",
    address: "",
    country: "",
    preferredLanguage: "",
    allergies: [],
    conditions: [],
  };
}

export default function App() {
  const initialToken = typeof window !== "undefined" ? localStorage.getItem("AUTH_TOKEN") || localStorage.getItem("authToken") : "";
  const [page, setPage] = useState(initialToken ? "home" : "login");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profile, setProfile] = useState(createEmptyProfile);
  const [dashboardData, setDashboardData] = useState(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [authToken, setAuthToken] = useState(initialToken);
  const [authUser, setAuthUser] = useState(null);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [deleteAccountModalOpen, setDeleteAccountModalOpen] = useState(false);
  const [deleteAccountPassword, setDeleteAccountPassword] = useState("");
  const [deleteAccountError, setDeleteAccountError] = useState("");
  const [isMobile, setIsMobile] = useState(typeof window !== "undefined" ? window.innerWidth < 860 : false);
  const avatarInputRef = useRef(null);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 860);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!authToken) return;
    setDashboardLoading(true);
    try {
      const res = await fetch(`${API_BASE}/dashboard`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) throw new Error("Unable to load dashboard.");
      const data = await res.json();
      setDashboardData(data.dashboard);
    } catch (err) {
      console.error(err);
    } finally {
      setDashboardLoading(false);
    }
  }, [authToken]);

  useEffect(() => {
    if (!authToken) {
      setDashboardData(null);
      setAuthUser(null);
      setProfile(createEmptyProfile());
      setAvatarMenuOpen(false);
      return;
    }

    async function loadProfile() {
      try {
        const res = await fetch(`${API_BASE}/profile`, {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        if (res.status === 401) {
          localStorage.removeItem("AUTH_TOKEN");
          localStorage.removeItem("authToken");
          setAuthToken("");
          setAuthUser(null);
          setDashboardData(null);
          setPage("login");
          return;
        }
        if (!res.ok) throw new Error("Unable to load profile.");
        const data = await res.json();
        const profileData = {
          name: data.profile.full_name ?? data.profile.fullName ?? data.profile.name ?? "",
          email: data.profile.email ?? "",
          phoneNumber: data.profile.phone_number ?? data.profile.phoneNumber ?? "",
          profilePhotoPath: data.profile.profile_photo_path ?? data.profile.profilePhotoPath ?? "",
          dateOfBirth: dateInputValue(data.profile.date_of_birth ?? data.profile.dateOfBirth),
          age: data.profile.age ?? "",
          gender: data.profile.sex ?? data.profile.gender ?? "",
          bloodType: data.profile.blood_type ?? data.profile.bloodType ?? "",
          height: data.profile.height_cm ?? data.profile.height ?? "",
          weight: data.profile.weight_kg ?? data.profile.weight ?? "",
          insuranceProvider: data.profile.insurance_provider ?? data.profile.insuranceProvider ?? "",
          emergencyContact: data.profile.emergency_contact ?? data.profile.emergencyContact ?? "",
          address: data.profile.address ?? "",
          country: data.profile.country ?? "",
          preferredLanguage: data.profile.preferred_language ?? data.profile.preferredLanguage ?? "",
          allergies: data.allergies ?? [],
          conditions: data.conditions ?? [],
        };

        setProfile(profileData);
        setAuthUser({ name: profileData.name, email: profileData.email });
      } catch (err) {
        console.error(err);
      }
    }

    loadDashboard();
    loadProfile();
  }, [authToken]);

  const uploadProfilePhoto = async (file) => {
    // Convert to base64 and store directly in the profile record
    // (avoids ephemeral server filesystem issues)
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const base64 = reader.result; // data:image/...;base64,...
          const response = await fetch(`${API_BASE}/profile`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
            body: JSON.stringify({ profilePhotoPath: base64 }),
          });
          if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            throw new Error(data.error || "Unable to upload photo.");
          }
          const data = await response.json();
          const photoPath = data.profile?.profile_photo_path || base64;
          setProfile((p) => ({ ...p, profilePhotoPath: photoPath }));
          setAvatarMenuOpen(false);
          resolve(data);
        } catch (e) {
          reject(e);
        }
      };
      reader.onerror = () => reject(new Error("Failed to read file."));
      reader.readAsDataURL(file);
    });
  };


  const removeProfilePhoto = async () => {
    const response = await fetch(`${API_BASE}/profile`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ profilePhotoPath: "" }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Unable to remove profile photo.");
    }
    setProfile((p) => ({ ...p, profilePhotoPath: "" }));
    setAvatarMenuOpen(false);
  };

  const go = (key) => { setPage(key); setMobileOpen(false); };
  const isLoggedIn = Boolean(authToken);
  
  const logout = async () => {
    try {
      await fetch(`${API_BASE}/auth/logout`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authToken}`,
        },
      });
    } catch (err) {
      console.error("Logout error:", err);
    }
    setAuthToken("");
    setAuthUser(null);
    setMobileOpen(false);
    localStorage.removeItem("AUTH_TOKEN");
    setDashboardData(null);
    setPage("login");
  };

  const deleteAccount = async () => {
    setDeleteAccountError("");
    if (!deleteAccountPassword.trim()) {
      setDeleteAccountError("Password is required.");
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/auth/account`, {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ password: deleteAccountPassword }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to delete account.");
      }

      setDeleteAccountModalOpen(false);
      setDeleteAccountPassword("");
      logout();
    } catch (err) {
      setDeleteAccountError(err.message || "An error occurred.");
    }
  };

  useEffect(() => {
    if (!authToken) {
      setPage("login");
    }
  }, [authToken]);

  const pageMap = {
    home: <HomePage go={go} profile={profile} dashboard={dashboardData} loadingDashboard={dashboardLoading} authToken={authToken} />,
    login: <LoginPage onLogin={(token, user) => { setAuthToken(token); setAuthUser(user); localStorage.setItem("AUTH_TOKEN", token); setPage("home"); }} />,
    symptom: <SymptomCheck go={go} onSaved={loadDashboard} />,
    profile: <ProfilePage profile={profile} setProfile={setProfile} uploadPhoto={uploadProfilePhoto} removePhoto={removeProfilePhoto} />,
    timeline: <TimelinePage authToken={authToken} />,
    appointments: <AppointmentPrep authToken={authToken} onAppointmentChanged={loadDashboard} />,
    doctors: <DoctorFinder />,
    meds: <MedicationsPage authToken={authToken} />,
    ask: <AskAI />,
    reports: <ReportsPage authToken={authToken} onReportsChanged={loadDashboard} />,
    evaluation: <Suspense fallback={<div role="status">Loading evaluation dashboard…</div>}><EvaluationPage /></Suspense>,
    showcase: <Suspense fallback={<div role="status">Loading Demo Day showcase…</div>}><DemoShowcase authToken={authToken} /></Suspense>,
  };

  return (
    <div style={{ fontFamily: "Inter, sans-serif", background: T.paper, minHeight: "100vh", color: T.ink }}>
      <style>{`
        ${FONT_IMPORT}
        * { box-sizing: border-box; }
        .hoverable { transition: transform .15s ease, box-shadow .15s ease; }
        .hoverable:hover { transform: translateY(-2px); box-shadow: 0 8px 20px rgba(18,38,34,0.06); }
        input:focus, select:focus, textarea:focus { outline: 2px solid ${T.teal}55; border-color: ${T.teal}; }
        ::selection { background: ${T.teal}33; }
        @media (max-width: 859px) {
          .desktop-sidebar { display: none !important; }
          .main-content { margin-left: 0 !important; padding-bottom: 84px !important; }
        }
        @media (min-width: 860px) {
          .mobile-tabbar { display: none !important; }
          .mobile-topbar { display: none !important; }
        }
      `}</style>

      {/* Desktop sidebar */}
      {isLoggedIn && (
        <aside className="desktop-sidebar" style={{ position: "fixed", top: 0, left: 0, bottom: 0, width: 236, background: T.tealDeep, padding: "26px 16px", display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: "0 8px", marginBottom: 30 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ width: 30, height: 30, borderRadius: 8, background: T.clay, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <HeartPulse size={16} color="#fff" />
            </div>
            <span style={{ fontFamily: "Fraunces, serif", fontSize: 16.5, color: "#fff", fontWeight: 500 }}>MedPath AI</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
            <button
              type="button"
              onClick={() => setAvatarMenuOpen((open) => !open)}
              style={{ border: "none", background: "transparent", padding: 0, cursor: "pointer" }}
            >
              {profile.profilePhotoPath ? (
                <img
                  src={profile.profilePhotoPath}
                  alt="User avatar"
                  style={{ width: 64, height: 64, borderRadius: "50%", objectFit: "cover", border: `2px solid #fff` }}
                />
              ) : (
                <div style={{ width: 64, height: 64, borderRadius: "50%", background: "rgba(255,255,255,0.16)", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff" }}>
                  <UserCircle size={30} />
                </div>
              )}
            </button>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  await uploadProfilePhoto(file);
                } catch (err) {
                  console.error(err);
                } finally {
                  e.target.value = "";
                }
              }}
            />
            <div style={{ textAlign: "center", color: "rgba(255,255,255,0.9)", fontSize: 14 }}>
              {profile.name || authUser?.name || "Your profile"}
            </div>
            {avatarMenuOpen && (
              <div style={{ width: "100%", background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: 12, padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  style={{ border: "1px solid rgba(255,255,255,0.2)", background: "transparent", color: "#fff", borderRadius: 8, padding: "8px 10px", cursor: "pointer", textAlign: "left" }}
                >
                  Change photo
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await removeProfilePhoto();
                    } catch (err) {
                      console.error(err);
                    } finally {
                      setAvatarMenuOpen(false);
                    }
                  }}
                  style={{ border: "1px solid rgba(255,255,255,0.2)", background: "transparent", color: "#fff", borderRadius: 8, padding: "8px 10px", cursor: "pointer", textAlign: "left" }}
                >
                  Remove photo
                </button>
              </div>
            )}
          </div>
        </div>
        <nav style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          {NAV.map((n) => (
            <button
              key={n.key}
              onClick={() => go(n.key)}
              style={{
                display: "flex", alignItems: "center", gap: 11, padding: "10px 12px", borderRadius: 9,
                background: page === n.key ? "rgba(255,255,255,0.12)" : "transparent",
                border: "none", color: page === n.key ? "#fff" : "rgba(255,255,255,0.7)",
                fontSize: 14, fontWeight: 500, cursor: "pointer", textAlign: "left", fontFamily: "Inter, sans-serif",
              }}
            >
              <n.icon size={17} />{n.label}
            </button>
          ))}
        </nav>
        <div style={{ marginTop: "auto", paddingTop: 16, borderTop: "1px solid rgba(255,255,255,0.12)" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <button
              onClick={logout}
              style={{ width: "100%", padding: "10px 12px", borderRadius: 9, border: "1px solid rgba(255,255,255,0.2)", background: "transparent", color: "#fff", cursor: "pointer", fontWeight: 600 }}
            >
              Sign out
            </button>
            <button
              onClick={() => setDeleteAccountModalOpen(true)}
              style={{ width: "100%", padding: "10px 12px", borderRadius: 9, border: "1px solid rgba(255,255,255,0.3)", background: "rgba(255,0,0,0.1)", color: "#ffb3b3", cursor: "pointer", fontWeight: 600, fontSize: 12.5 }}
            >
              Delete account
            </button>
          </div>
        </div>
      </aside>
      )}

      {/* Mobile top bar */}
      {isLoggedIn && (
        <div className="mobile-topbar mobile-topbar-brand" style={{ position: "sticky", top: 0, zIndex: 20, background: T.tealDeep, color: "#fff", padding: "14px 18px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div style={{ width: 26, height: 26, borderRadius: 7, background: T.clay, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <HeartPulse size={14} color="#fff" />
            </div>
            <span style={{ fontFamily: "Fraunces, serif", fontSize: 15.5 }}>MedPath AI</span>
          </div>
          <button
            type="button"
            className="mobile-menu-toggle"
            aria-label={mobileOpen ? "Close navigation" : "Open navigation"}
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((open) => !open)}
            style={{ display: "grid", placeItems: "center", width: 44, height: 44, border: "1px solid rgba(255,255,255,0.22)", borderRadius: 8, background: "transparent", color: "#fff", cursor: "pointer" }}
          >
            {mobileOpen ? <X size={21} /> : <Menu size={21} />}
          </button>
        </div>
      )}
      {mobileOpen && isLoggedIn && (
        <div className="mobile-topbar" style={{ background: T.tealDeep, padding: "6px 12px 14px" }}>
          {NAV.map((n) => (
            <button key={n.key} onClick={() => go(n.key)} style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "10px 10px", background: page === n.key ? "rgba(255,255,255,0.12)" : "transparent", border: "none", borderRadius: 8, color: "#fff", fontSize: 14.5, cursor: "pointer", textAlign: "left" }}>
              <n.icon size={16} />{n.label}
            </button>
          ))}
          <div style={{ height: 1, margin: "8px 6px", background: "rgba(255,255,255,0.2)" }} />
          <button type="button" onClick={logout} style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", minHeight: 44, padding: "10px", border: "1px solid rgba(255,255,255,0.24)", borderRadius: 8, background: "transparent", color: "#fff", fontSize: 14, fontWeight: 600, cursor: "pointer", textAlign: "left" }}>
            <LogOut size={16} />Sign out
          </button>
          <button type="button" onClick={() => { setMobileOpen(false); setDeleteAccountModalOpen(true); }} style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", minHeight: 44, marginTop: 8, padding: "10px", border: "1px solid rgba(255, 179, 179, 0.45)", borderRadius: 8, background: "rgba(255, 0, 0, 0.1)", color: "#ffb3b3", fontSize: 14, fontWeight: 600, cursor: "pointer", textAlign: "left" }}>
            <Trash2 size={16} />Delete account
          </button>
        </div>
      )}

      {/* Main content */}
      <main
        className="main-content"
        style={{
          marginLeft: isLoggedIn ? 236 : 0,
          padding: isLoggedIn ? "36px 40px" : 0,
          maxWidth: isLoggedIn ? 900 : "none",
          width: isLoggedIn ? "calc(100% - 236px)" : "100%",
        }}
      >
        {pageMap[page]}
      </main>

      {/* Mobile bottom tab bar */}
      {isLoggedIn && (
        <div className="mobile-tabbar" style={{ position: "fixed", bottom: 0, left: 0, right: 0, background: "#fff", borderTop: `1px solid ${T.line}`, display: "flex", justifyContent: "space-around", padding: "8px 4px", zIndex: 20 }}>
          {NAV.filter((n) => MOBILE_NAV_KEYS.includes(n.key)).map((n) => (
            <button key={n.key} onClick={() => go(n.key)} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3, background: "transparent", border: "none", color: page === n.key ? T.teal : T.inkSoft, fontSize: 10.5, cursor: "pointer", padding: "4px 8px" }}>
              <n.icon size={19} />{n.label.split(" ")[0]}
            </button>
          ))}
        </div>
      )}

      {/* Delete account modal */}
      {deleteAccountModalOpen && (
        <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 30 }}>
          <div style={{ background: T.paperRaised, borderRadius: 16, padding: 28, maxWidth: 400, boxShadow: "0 12px 40px rgba(0,0,0,0.15)" }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: T.red, marginBottom: 12 }}>Delete account?</div>
            <p style={{ fontSize: 14, color: T.inkSoft, marginBottom: 18, lineHeight: 1.6 }}>
              This will permanently delete your account and all associated data. This action cannot be undone.
            </p>
            <input
              type="password"
              placeholder="Enter your password to confirm"
              value={deleteAccountPassword}
              onChange={(e) => setDeleteAccountPassword(e.target.value)}
              style={{ width: "100%", border: `1px solid ${T.line}`, borderRadius: 9, padding: "10px 12px", fontSize: 14, fontFamily: "Inter, sans-serif", boxSizing: "border-box", marginBottom: 12 }}
            />
            {deleteAccountError && (
              <div style={{ fontSize: 13, color: T.red, marginBottom: 12 }}>{deleteAccountError}</div>
            )}
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button
                onClick={() => {
                  setDeleteAccountModalOpen(false);
                  setDeleteAccountPassword("");
                  setDeleteAccountError("");
                }}
                style={{ padding: "10px 16px", borderRadius: 9, border: `1px solid ${T.line}`, background: "transparent", color: T.ink, cursor: "pointer", fontWeight: 600 }}
              >
                Cancel
              </button>
              <button
                onClick={deleteAccount}
                style={{ padding: "10px 16px", borderRadius: 9, border: "none", background: T.red, color: "#fff", cursor: "pointer", fontWeight: 600 }}
              >
                Delete account
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
