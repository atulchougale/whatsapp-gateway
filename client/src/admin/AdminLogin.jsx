import { useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { AuthCard } from "../components/Layouts";
import { Alert, Button, Field, Input, Loading } from "../components/ui";
import { fieldError } from "../lib/api";
import { adminApi, useAdminAuth } from "./adminAuth";

const METHOD_LABEL = { otp: "Code on WhatsApp", totp: "Google Authenticator" };

export default function AdminLogin() {
  const { admin, ready, startSession } = useAdminAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ mobile: "", password: "" });
  const [challenge, setChallenge] = useState(null);
  const [method, setMethod] = useState(null);
  const [sent, setSent] = useState(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  if (!ready) return <Loading />;
  if (admin) return <Navigate to="/admin" replace />;

  async function step1(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await adminApi("/admin/auth/login", { method: "POST", body: form, auth: false });
      setChallenge(r.data);
      const first = r.data.methods.includes("totp") ? "totp" : "otp";
      setMethod(first);
      setForm({ ...form, password: "" });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function sendOtp() {
    setBusy(true);
    setError(null);
    try {
      const r = await adminApi("/admin/auth/otp/send", { method: "POST", body: { challengeToken: challenge.challengeToken }, auth: false });
      setSent(r.data);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function verify(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await adminApi("/admin/auth/verify", { method: "POST", body: { challengeToken: challenge.challengeToken, method, code }, auth: false });
      startSession(r.data);
      navigate(location.state?.from || "/admin", { replace: true });
    } catch (err) {
      setError(err);
      if (err.code === "CHALLENGE_EXPIRED" || err.status === 401) setChallenge(null);
    } finally {
      setBusy(false);
    }
  }

  if (!challenge) {
    return (
      <div className="min-h-screen bg-slate-100">
        <AuthCard title="Admin sign in" subtitle="Step 1 of 2: mobile and password.">
          <form onSubmit={step1} className="space-y-4" noValidate>
            <Alert type="error">{error && error.code !== "VALIDATION_ERROR" ? error.message : null}</Alert>
            <Field label="Mobile number" error={fieldError(error, "mobile")}>
              <Input type="tel" autoComplete="username" value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} />
            </Field>
            <Field label="Password" error={fieldError(error, "password")}>
              <Input type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            </Field>
            <Button type="submit" className="w-full" loading={busy}>Continue</Button>
          </form>
        </AuthCard>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100">
      <AuthCard title="Admin sign in" subtitle="Step 2 of 2: confirm it is you.">
        <div className="space-y-4">
          {challenge.methods.length > 1 && (
            <div className="grid grid-cols-2 gap-2">
              {challenge.methods.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => { setMethod(m); setCode(""); setError(null); }}
                  className={`rounded-lg px-3 py-2 text-sm font-medium ring-1 ${method === m ? "bg-brand-700 text-white ring-brand-700" : "bg-white text-slate-700 ring-slate-300"}`}
                >
                  {METHOD_LABEL[m]}
                </button>
              ))}
            </div>
          )}
          <Alert type="error">{error?.message}</Alert>

          {method === "otp" && !sent ? (
            <>
              <p className="text-sm text-slate-600">We will send a 6-digit code to your mobile from the system WhatsApp number (or email if WhatsApp is down).</p>
              <Button className="w-full" onClick={sendOtp} loading={busy}>Send code</Button>
            </>
          ) : (
            <form onSubmit={verify} className="space-y-4">
              <p className="text-sm text-slate-600">
                {method === "totp" ? "Enter the 6-digit code from Google Authenticator." : `Enter the code sent by ${sent?.channel === "email" ? "email" : "WhatsApp"}.`}
              </p>
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                className="text-center font-mono text-lg tracking-[0.5em]"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                autoFocus
              />
              <Button type="submit" className="w-full" loading={busy} disabled={code.length !== 6}>Sign in</Button>
              {method === "otp" && <button type="button" className="w-full text-sm text-brand-700" onClick={sendOtp} disabled={busy}>Send a new code</button>}
            </form>
          )}
          <button type="button" className="w-full text-sm text-slate-500 hover:text-slate-800" onClick={() => { setChallenge(null); setSent(null); setCode(""); setError(null); }}>← Start over</button>
        </div>
      </AuthCard>
    </div>
  );
}
