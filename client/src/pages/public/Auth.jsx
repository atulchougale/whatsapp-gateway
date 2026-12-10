import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { AuthCard } from "../../components/Layouts";
import { Alert, Button, Field, Input } from "../../components/ui";
import { api, fieldError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { prettyMobile } from "../../lib/format";

const MOBILE_HINT = "10-digit Indian number, or with country code (e.g. 919876543210).";

function useCountdown() {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return undefined;
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return [left, setLeft];
}

function OtpInput(props) {
  return (
    <Input
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      pattern="\d{6}"
      placeholder="6-digit code"
      className="text-center font-mono text-lg tracking-[0.5em]"
      {...props}
      onChange={(e) => props.onChange({ ...e, target: { ...e.target, value: e.target.value.replace(/\D/g, "").slice(0, 6) } })}
    />
  );
}

const channelText = (c) => (c === "email" ? "your email" : "WhatsApp");

export function Login() {
  const { startSession } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ mobile: "", password: "" });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { data } = await api("/auth/login", { method: "POST", body: form, auth: false });
      startSession(data);
      navigate(location.state?.from || "/app", { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthCard title="Log in" subtitle="Welcome back.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Alert type="error">{error && error.code !== "VALIDATION_ERROR" ? error.message : null}</Alert>
        {error?.code === "MOBILE_NOT_VERIFIED" && (
          <p className="text-sm"><Link className="font-medium text-brand-700" to="/register">Finish verifying your number →</Link></p>
        )}
        <Field label="Mobile number" error={fieldError(error, "mobile")}>
          <Input type="tel" autoComplete="username" required value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} />
        </Field>
        <Field label="Password" error={fieldError(error, "password")}>
          <Input type="password" autoComplete="current-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <div className="flex justify-end text-sm">
          <Link to="/forgot-password" className="text-brand-700 hover:underline">Forgot password?</Link>
        </div>
        <Button type="submit" className="w-full" loading={busy}>Log in</Button>
        <p className="text-center text-sm text-slate-500">
          New here? <Link to="/register" className="font-medium text-brand-700 hover:underline">Create an account</Link>
        </p>
      </form>
    </AuthCard>
  );
}

export function Register() {
  const { startSession } = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState("form");
  const [form, setForm] = useState({ name: "", mobile: "", email: "", password: "" });
  const [agree, setAgree] = useState(false);
  const [sent, setSent] = useState(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useCountdown();

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { data } = await api("/auth/register", { method: "POST", body: form, auth: false });
      setSent(data);
      setStep("otp");
      setLeft(60);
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
      const { data } = await api("/auth/register/verify", { method: "POST", body: { mobile: sent.mobile, code }, auth: false });
      startSession(data);
      navigate("/app/plans", { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    try {
      const { data } = await api("/auth/register/resend", { method: "POST", body: { mobile: sent.mobile }, auth: false });
      setSent({ ...sent, channel: data.channel });
      setLeft(60);
    } catch (err) {
      setError(err);
    }
  }

  if (step === "otp") {
    return (
      <AuthCard title="Verify your number" subtitle={`We sent a 6-digit code to ${prettyMobile(sent.mobile)} on ${channelText(sent.channel)}.`}>
        <form onSubmit={verify} className="space-y-4">
          <Alert type="error">{error?.message}</Alert>
          <OtpInput value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
          <Button type="submit" className="w-full" loading={busy} disabled={code.length !== 6}>Verify & continue</Button>
          <div className="flex justify-between text-sm">
            <button type="button" className="text-slate-500 hover:text-slate-800" onClick={() => { setStep("form"); setCode(""); setError(null); }}>← Change details</button>
            <button type="button" className="font-medium text-brand-700 disabled:text-slate-400" disabled={left > 0} onClick={resend}>
              {left > 0 ? `Resend in ${left}s` : "Resend code"}
            </button>
          </div>
        </form>
      </AuthCard>
    );
  }

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <AuthCard title="Create your account" subtitle="Use the WhatsApp number you want to send messages from.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Alert type="error">{error && error.code !== "VALIDATION_ERROR" ? error.message : null}</Alert>
        <Field label="Full name" error={fieldError(error, "name")}>
          <Input autoComplete="name" value={form.name} onChange={set("name")} required />
        </Field>
        <Field label="WhatsApp mobile number" hint={`${MOBILE_HINT} Only this number can be linked later.`} error={fieldError(error, "mobile")}>
          <Input type="tel" autoComplete="tel" value={form.mobile} onChange={set("mobile")} required />
        </Field>
        <Field label="Email" error={fieldError(error, "email")}>
          <Input type="email" autoComplete="email" value={form.email} onChange={set("email")} required />
        </Field>
        <Field label="Password" hint="At least 8 characters with a letter and a number." error={fieldError(error, "password")}>
          <Input type="password" autoComplete="new-password" value={form.password} onChange={set("password")} required />
        </Field>
        <label className="flex items-start gap-2 text-sm text-slate-600">
          <input type="checkbox" className="mt-0.5" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>
            I agree to the <Link to="/terms" target="_blank" className="text-brand-700 underline">Terms</Link> and{" "}
            <Link to="/privacy" target="_blank" className="text-brand-700 underline">Privacy Policy</Link>, and I will not send spam.
          </span>
        </label>
        <Button type="submit" className="w-full" loading={busy} disabled={!agree}>Send verification code</Button>
        <p className="text-center text-sm text-slate-500">
          Already have an account? <Link to="/login" className="font-medium text-brand-700 hover:underline">Log in</Link>
        </p>
      </form>
    </AuthCard>
  );
}

export function ForgotPassword() {
  const navigate = useNavigate();
  const [step, setStep] = useState("mobile");
  const [mobile, setMobile] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function send(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/password/forgot", { method: "POST", body: { mobile }, auth: false });
      setStep("reset");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function reset(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/password/reset", { method: "POST", body: { mobile, code, newPassword: password }, auth: false });
      setDone(true);
      setTimeout(() => navigate("/login"), 1500);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  if (step === "mobile") {
    return (
      <AuthCard title="Reset your password" subtitle="We will send a code to your registered number.">
        <form onSubmit={send} className="space-y-4" noValidate>
          <Alert type="error">{error && error.code !== "VALIDATION_ERROR" ? error.message : null}</Alert>
          <Field label="Mobile number" hint={MOBILE_HINT} error={fieldError(error, "mobile")}>
            <Input type="tel" autoComplete="username" value={mobile} onChange={(e) => setMobile(e.target.value)} />
          </Field>
          <Button type="submit" className="w-full" loading={busy}>Send code</Button>
          <p className="text-center text-sm"><Link to="/login" className="text-brand-700 hover:underline">Back to log in</Link></p>
        </form>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Choose a new password" subtitle="If this number is registered, a 6-digit code has been sent to it.">
      <form onSubmit={reset} className="space-y-4" noValidate>
        <Alert type="success">{done ? "Password updated. Taking you to log in…" : null}</Alert>
        <Alert type="error">{error && error.code !== "VALIDATION_ERROR" ? error.message : null}</Alert>
        <Field label="Code" error={fieldError(error, "code")}>
          <OtpInput value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
        </Field>
        <Field label="New password" hint="At least 8 characters with a letter and a number." error={fieldError(error, "newPassword")}>
          <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" className="w-full" loading={busy} disabled={done}>Update password</Button>
      </form>
    </AuthCard>
  );
}
