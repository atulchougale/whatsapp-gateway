import { useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, SecretBox, Table, Td, Textarea } from "../../components/ui";
import { fieldError } from "../../lib/api";
import { date, DURATION_LABEL, rupees } from "../../lib/format";
import { adminApi, useAdminAuth } from "../adminAuth";
import { useAdminApi } from "../shared";

const DURATIONS = ["trial", "monthly", "quarterly", "half_yearly", "yearly", "two_years"];
const SELECT = "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm";

function Check({ label, checked, onChange }) {
  return (
    <label className="flex items-center gap-2 text-sm text-slate-700">
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
}

const num = (v) => (v === "" || v === null || v === undefined ? undefined : Number(v));

/* ─── Plans ───────────────────────────────────────────── */

const EMPTY_PLAN = {
  code: "", name: "", description: "", durationType: "monthly", durationDays: "", basePrice: "", discountPercent: 0,
  limits: { textPerDay: 500, messagesTotal: 0, mediaAllowed: false, mediaPerDay: 0, maxMediaMB: 0, webhooksAllowed: false },
  features: "", isActive: true, sortOrder: 0,
};

function planToForm(p) {
  return {
    ...EMPTY_PLAN,
    ...p,
    basePrice: p.originalPrice,
    description: p.description || "",
    features: (p.features || []).join("\n"),
    limits: { ...EMPTY_PLAN.limits, ...p.limits },
  };
}

function formToPlan(f, isNew) {
  const body = {
    name: f.name,
    description: f.description,
    durationType: f.durationType,
    durationDays: num(f.durationDays),
    basePrice: Number(f.basePrice || 0),
    discountPercent: Number(f.discountPercent || 0),
    limits: {
      textPerDay: Number(f.limits.textPerDay || 0),
      messagesTotal: Number(f.limits.messagesTotal || 0),
      mediaAllowed: !!f.limits.mediaAllowed,
      mediaPerDay: Number(f.limits.mediaPerDay || 0),
      maxMediaMB: Number(f.limits.maxMediaMB || 0),
      webhooksAllowed: !!f.limits.webhooksAllowed,
    },
    features: f.features.split("\n").map((s) => s.trim()).filter(Boolean),
    isActive: !!f.isActive,
    sortOrder: Number(f.sortOrder || 0),
  };
  if (isNew) body.code = f.code;
  if (body.durationDays === undefined) delete body.durationDays;
  return body;
}

export function Plans() {
  const { data, loading, error, reload } = useAdminApi("/admin/plans");
  const [form, setForm] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const isNew = form && !form.id;
  const setL = (k, v) => setForm({ ...form, limits: { ...form.limits, [k]: v } });
  const final = form ? Number(form.basePrice || 0) * (1 - Number(form.discountPercent || 0) / 100) : 0;

  async function save(e) {
    e.preventDefault();
    const formEl = e.currentTarget;
    setBusy(true);
    setErr(null);
    try {
      await adminApi(isNew ? "/admin/plans" : `/admin/plans/${form.id}`, { method: isNew ? "POST" : "PATCH", body: formToPlan(form, isNew) });
      setForm(null);
      setMsg({ ok: true, text: "Plan saved." });
      reload(true);
    } catch (e2) {
      setErr(e2);
      formEl.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setBusy(false);
    }
  }

  async function remove(p) {
    if (!window.confirm(`Delete plan ${p.name}? Plans that were bought cannot be deleted; deactivate them instead.`)) return;
    try {
      await adminApi(`/admin/plans/${p.id}`, { method: "DELETE" });
      setMsg({ ok: true, text: "Plan deleted." });
      reload(true);
    } catch (e2) {
      setMsg({ ok: false, text: e2.message });
    }
  }

  return (
    <>
      <PageHeader title="Plans" subtitle="Prices exclude GST. Changes apply to new purchases; existing plans keep what was bought." action={<Button onClick={() => { setErr(null); setForm({ ...EMPTY_PLAN }); }}>New plan</Button>} />
      {msg && <Alert type={msg.ok ? "success" : "error"} className="mb-6">{msg.text}</Alert>}
      <Card>
        {error && <Alert type="error">{error.message}</Alert>}
        {loading ? <Loading /> : !data?.plans.length ? <Empty>No plans.</Empty> : (
          <Table head={["Plan", "Duration", "Price", "Limits", "Status", ""]}>
            {data.plans.map((p) => (
              <tr key={p.id}>
                <Td><span className="font-medium text-slate-900">{p.name}</span><span className="block font-mono text-xs text-slate-400">{p.code}</span></Td>
                <Td>{DURATION_LABEL[p.durationType]} · {p.durationDays}d</Td>
                <Td>{p.isTrial ? "Free" : <>{rupees(p.price)}{p.discountPercent > 0 && <span className="block text-xs text-slate-400">{rupees(p.originalPrice)} − {p.discountPercent}%</span>}</>}</Td>
                <Td className="text-xs text-slate-600">
                  {p.limits.textPerDay || "∞"} text/day{p.limits.messagesTotal ? ` · ${p.limits.messagesTotal} total` : ""}
                  <br />{p.limits.mediaAllowed ? `media ${p.limits.mediaPerDay}/day, ${p.limits.maxMediaMB} MB` : "no media"} · {p.limits.webhooksAllowed ? "webhooks" : "no webhooks"}
                </Td>
                <Td><Badge color={p.isActive ? "green" : "gray"}>{p.isActive ? "active" : "hidden"}</Badge></Td>
                <Td className="text-right">
                  <Button size="sm" variant="ghost" onClick={() => { setErr(null); setForm(planToForm(p)); }}>Edit</Button>
                  <Button size="sm" variant="ghost" className="text-red-600" onClick={() => remove(p)}>Delete</Button>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal open={!!form} title={isNew ? "New plan" : `Edit ${form?.name}`} onClose={() => setForm(null)}>
        {form && (
          <form onSubmit={save} className="max-h-[70vh] space-y-4 overflow-y-auto pr-1" noValidate>
            <Alert type="error">{err && err.code !== "VALIDATION_ERROR" ? err.message : err ? "Please fix the highlighted fields." : null}</Alert>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Code" hint={isNew ? "Permanent id, e.g. monthly_pro" : "Cannot be changed"} error={fieldError(err, "code")}>
                <Input value={form.code} disabled={!isNew} onChange={(e) => setForm({ ...form, code: e.target.value })} />
              </Field>
              <Field label="Name" error={fieldError(err, "name")}><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
              <Field label="Duration">
                <select className={SELECT} value={form.durationType} onChange={(e) => setForm({ ...form, durationType: e.target.value })}>
                  {DURATIONS.map((d) => <option key={d} value={d}>{DURATION_LABEL[d]}</option>)}
                </select>
              </Field>
              <Field label="Days" hint="Empty = default" error={fieldError(err, "durationDays")}><Input type="number" min={1} value={form.durationDays} onChange={(e) => setForm({ ...form, durationDays: e.target.value })} /></Field>
              <Field label="Price before discount (₹)" error={fieldError(err, "basePrice")}><Input type="number" min={0} step="0.01" value={form.basePrice} onChange={(e) => setForm({ ...form, basePrice: e.target.value })} /></Field>
              <Field label="Discount %" hint={`Customer pays ${rupees(final)} + GST`} error={fieldError(err, "discountPercent")}><Input type="number" min={0} max={100} value={form.discountPercent} onChange={(e) => setForm({ ...form, discountPercent: e.target.value })} /></Field>
            </div>
            <Field label="Description"><Input value={form.description} maxLength={300} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
            <fieldset className="space-y-3 rounded-lg border border-slate-200 p-3">
              <legend className="px-1 text-sm font-medium text-slate-700">Limits</legend>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Text / day" hint="0 = only safety limits"><Input type="number" min={0} value={form.limits.textPerDay} onChange={(e) => setL("textPerDay", e.target.value)} /></Field>
                <Field label="Total messages" hint="0 = unlimited (trial uses this)"><Input type="number" min={0} value={form.limits.messagesTotal} onChange={(e) => setL("messagesTotal", e.target.value)} /></Field>
                <Field label="Media / day"><Input type="number" min={0} value={form.limits.mediaPerDay} disabled={!form.limits.mediaAllowed} onChange={(e) => setL("mediaPerDay", e.target.value)} /></Field>
                <Field label="Max file MB"><Input type="number" min={0} max={100} value={form.limits.maxMediaMB} disabled={!form.limits.mediaAllowed} onChange={(e) => setL("maxMediaMB", e.target.value)} /></Field>
              </div>
              <div className="flex flex-wrap gap-4">
                <Check label="Media allowed" checked={form.limits.mediaAllowed} onChange={(v) => setL("mediaAllowed", v)} />
                <Check label="Webhooks allowed" checked={form.limits.webhooksAllowed} onChange={(v) => setL("webhooksAllowed", v)} />
              </div>
            </fieldset>
            <Field label="Features shown on pricing" hint="One per line. Leave empty to show the limits automatically.">
              <Textarea rows={4} value={form.features} onChange={(e) => setForm({ ...form, features: e.target.value })} />
            </Field>
            <div className="flex items-end gap-4">
              <Field label="Sort order"><Input type="number" className="w-24" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: e.target.value })} /></Field>
              <div className="pb-3"><Check label="Visible to customers" checked={form.isActive} onChange={(v) => setForm({ ...form, isActive: v })} /></div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
              <Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button>
              <Button type="submit" loading={busy}>Save plan</Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}

/* ─── Coupons ─────────────────────────────────────────── */

const toInputDate = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "");

export function Coupons() {
  const { data, loading, error, reload } = useAdminApi("/admin/coupons");
  const plans = useAdminApi("/admin/plans");
  const [form, setForm] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const isNew = form && !form.id;
  const planName = (id) => plans.data?.plans.find((p) => p.id === id)?.name || "?";

  async function save(e) {
    e.preventDefault();
    const formEl = e.currentTarget;
    setBusy(true);
    setErr(null);
    const body = {
      description: form.description,
      value: Number(form.value),
      maxUses: Number(form.maxUses || 0),
      perUserLimit: Number(form.perUserLimit || 0),
      validFrom: form.validFrom || null,
      validTo: form.validTo ? `${form.validTo}T23:59:59` : null,
      applicablePlans: form.applicablePlans,
      isActive: !!form.isActive,
    };
    if (isNew) Object.assign(body, { code: form.code, type: form.type });
    try {
      await adminApi(isNew ? "/admin/coupons" : `/admin/coupons/${form.id}`, { method: isNew ? "POST" : "PATCH", body });
      setForm(null);
      setMsg({ ok: true, text: "Coupon saved." });
      reload(true);
    } catch (e2) {
      setErr(e2);
      formEl.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setBusy(false);
    }
  }

  async function remove(c) {
    if (!window.confirm(`Delete coupon ${c.code}?`)) return;
    try {
      await adminApi(`/admin/coupons/${c.id}`, { method: "DELETE" });
      setMsg({ ok: true, text: `Coupon ${c.code} deleted.` });
      reload(true);
    } catch (e2) {
      setMsg({ ok: false, text: e2.message });
    }
  }

  const togglePlan = (id) => setForm({ ...form, applicablePlans: form.applicablePlans.includes(id) ? form.applicablePlans.filter((x) => x !== id) : [...form.applicablePlans, id] });

  return (
    <>
      <PageHeader
        title="Coupons"
        action={<Button onClick={() => { setErr(null); setForm({ code: "", type: "percent", value: 10, description: "", maxUses: 0, perUserLimit: 1, validFrom: "", validTo: "", applicablePlans: [], isActive: true }); }}>New coupon</Button>}
      />
      {msg && <Alert type={msg.ok ? "success" : "error"} className="mb-6">{msg.text}</Alert>}
      <Card>
        {error && <Alert type="error">{error.message}</Alert>}
        {loading ? <Loading /> : !data?.coupons.length ? <Empty>No coupons.</Empty> : (
          <Table head={["Code", "Discount", "Used", "Valid", "Plans", "Status", ""]}>
            {data.coupons.map((c) => (
              <tr key={c.id}>
                <Td><span className="font-mono font-medium">{c.code}</span>{c.description && <span className="block text-xs text-slate-400">{c.description}</span>}</Td>
                <Td>{c.type === "percent" ? `${c.value}%` : rupees(c.value)}</Td>
                <Td>{c.usedCount}{c.maxUses ? ` / ${c.maxUses}` : ""}<span className="block text-xs text-slate-400">{c.perUserLimit ? `${c.perUserLimit} per user` : "no per-user limit"}</span></Td>
                <Td className="text-xs">{c.validFrom ? date(c.validFrom) : "now"} → {c.validTo ? date(c.validTo) : "no end"}</Td>
                <Td className="max-w-40 truncate text-xs">{c.applicablePlans.length ? c.applicablePlans.map(planName).join(", ") : "All plans"}</Td>
                <Td><Badge color={c.isActive ? "green" : "gray"}>{c.isActive ? "active" : "off"}</Badge></Td>
                <Td className="text-right">
                  <Button size="sm" variant="ghost" onClick={() => { setErr(null); setForm({ ...c, validFrom: toInputDate(c.validFrom), validTo: toInputDate(c.validTo) }); }}>Edit</Button>
                  {c.usedCount === 0 && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => remove(c)}>Delete</Button>}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal open={!!form} title={isNew ? "New coupon" : `Edit ${form?.code}`} onClose={() => setForm(null)}>
        {form && (
          <form onSubmit={save} className="max-h-[70vh] space-y-4 overflow-y-auto pr-1" noValidate>
            <Alert type="error">{err && err.code !== "VALIDATION_ERROR" ? err.message : err ? "Please fix the highlighted fields." : null}</Alert>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Code" error={fieldError(err, "code")}><Input value={form.code} disabled={!isNew} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} /></Field>
              <Field label="Type">
                <select className={SELECT} value={form.type} disabled={!isNew} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  <option value="percent">Percent off</option>
                  <option value="flat">Flat ₹ off</option>
                </select>
              </Field>
              <Field label={form.type === "percent" ? "Percent" : "Amount (₹)"} error={fieldError(err, "value")}><Input type="number" min={0} step="0.01" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></Field>
              <Field label="Max total uses" hint="0 = unlimited"><Input type="number" min={0} value={form.maxUses} onChange={(e) => setForm({ ...form, maxUses: e.target.value })} /></Field>
              <Field label="Uses per user" hint="0 = unlimited"><Input type="number" min={0} value={form.perUserLimit} onChange={(e) => setForm({ ...form, perUserLimit: e.target.value })} /></Field>
              <div />
              <Field label="Valid from"><Input type="date" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} /></Field>
              <Field label="Valid until"><Input type="date" value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })} /></Field>
            </div>
            <Field label="Description"><Input value={form.description} maxLength={200} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
            <div>
              <p className="mb-2 text-sm font-medium text-slate-700">Plans (none ticked = all plans)</p>
              <div className="grid grid-cols-2 gap-2">
                {(plans.data?.plans || []).filter((p) => !p.isTrial).map((p) => <Check key={p.id} label={p.name} checked={form.applicablePlans.includes(p.id)} onChange={() => togglePlan(p.id)} />)}
              </div>
            </div>
            <Check label="Active" checked={form.isActive} onChange={(v) => setForm({ ...form, isActive: v })} />
            <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
              <Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button>
              <Button type="submit" loading={busy}>Save coupon</Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}

/* ─── Settings ────────────────────────────────────────── */

export function Settings() {
  const { data, loading, error } = useAdminApi("/admin/settings");
  const planList = useAdminApi("/admin/plans");
  const [form, setForm] = useState(null);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data?.settings) setForm(data.settings);
  }, [data]);

  async function save(e) {
    e.preventDefault();
    const formEl = e.currentTarget;
    setBusy(true);
    setErr(null);
    setMsg(null);
    const { gstEnabled, gstRate, gstin, businessName, businessAddress, supportEmail, supportPhone, receiptPrefix, demoMode, demoTrialDays, demoBenefitsPlan, brandName, jurisdiction, grievanceOfficerName, grievanceOfficerEmail, supportHours, refundWindowDays } = form;
    try {
      const r = await adminApi("/admin/settings", {
        method: "PATCH",
        body: { gstEnabled: !!gstEnabled, gstRate: Number(gstRate), gstin: gstin || "", businessName: businessName || "", businessAddress: businessAddress || "", supportEmail: supportEmail || "", supportPhone: supportPhone || "", receiptPrefix: receiptPrefix || "WG",
          demoMode: !!demoMode, demoTrialDays: Number(demoTrialDays || 7), demoBenefitsPlan: demoBenefitsPlan ?? "", brandName: brandName || "", jurisdiction: jurisdiction || "", grievanceOfficerName: grievanceOfficerName || "", grievanceOfficerEmail: grievanceOfficerEmail || "", supportHours: supportHours || "", refundWindowDays: Number(refundWindowDays || 0) },
      });
      setForm(r.data.settings);
      setMsg("Settings saved.");
    } catch (e2) {
      setErr(e2);
      formEl.scrollIntoView({ behavior: "smooth", block: "start" });
    } finally {
      setBusy(false);
    }
  }

  if (loading || !form) return error ? <Alert type="error">{error.message}</Alert> : <Loading />;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <>
      <PageHeader title="Settings" subtitle="Business details shown on receipts and the contact page." />
      <Card>
        <form onSubmit={save} className="space-y-4" noValidate>
          <Alert type="success">{msg}</Alert>
          <Alert type="error">{err && err.code !== "VALIDATION_ERROR" ? err.message : null}</Alert>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Business name" error={fieldError(err, "businessName")}><Input value={form.businessName || ""} onChange={set("businessName")} /></Field>
            <Field label="Receipt prefix" hint="e.g. MB → MB-2026-000001" error={fieldError(err, "receiptPrefix")}><Input value={form.receiptPrefix || ""} onChange={set("receiptPrefix")} maxLength={10} /></Field>
            <Field label="Support email" error={fieldError(err, "supportEmail")}><Input type="email" value={form.supportEmail || ""} onChange={set("supportEmail")} /></Field>
            <Field label="Support phone" error={fieldError(err, "supportPhone")}><Input value={form.supportPhone || ""} onChange={set("supportPhone")} /></Field>
          </div>
          <Field label="Business address" error={fieldError(err, "businessAddress")}><Textarea rows={2} value={form.businessAddress || ""} onChange={set("businessAddress")} maxLength={400} /></Field>
          <fieldset className={`space-y-3 rounded-lg border p-4 ${form.demoMode ? "border-amber-300 bg-amber-50/50" : "border-slate-200"}`}>
            <legend className="px-1 text-sm font-medium text-slate-700">Demo mode</legend>
            <Check label="Demo: offer only the free plan, renewable when it ends" checked={form.demoMode} onChange={(v) => setForm({ ...form, demoMode: v })} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Free plan length in demo (days)" error={fieldError(err, "demoTrialDays")}>
                <Input type="number" min={1} max={90} value={form.demoTrialDays ?? 7} disabled={!form.demoMode} onChange={set("demoTrialDays")} />
              </Field>
              <Field label="Free plan gets the benefits of" error={fieldError(err, "demoBenefitsPlan")}>
                <select className={SELECT} value={form.demoBenefitsPlan ?? ""} disabled={!form.demoMode} onChange={(e) => setForm({ ...form, demoBenefitsPlan: e.target.value })}>
                  <option value="">Free trial's own limits</option>
                  {(planList.data?.plans || []).filter((p) => p.durationType !== "trial").map((p) => (
                    <option key={p.id} value={p.code}>{p.name} plan</option>
                  ))}
                </select>
              </Field>
            </div>
            <p className="text-xs text-slate-500">
              {form.demoMode
                ? "Paid plans are hidden and cannot be bought. The free plan gets the chosen plan's daily limits, media and webhooks, for the days above only. Users can start it again after it ends. Turn this off when going live."
                : "Off: normal rules. Free trial once per account; paid plans on sale."}
            </p>
          </fieldset>
          <fieldset className="space-y-3 rounded-lg border border-slate-200 p-4">
            <legend className="px-1 text-sm font-medium text-slate-700">Legal pages details</legend>
            <p className="text-xs text-slate-500">Filled into the legal pages wherever their text uses the matching {"{{token}}"}.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Brand name" hint="Shown as {{appName}}; avoid the word WhatsApp" error={fieldError(err, "brandName")}><Input value={form.brandName || ""} onChange={set("brandName")} maxLength={60} /></Field>
              <Field label="Courts at (city, state)" hint="e.g. Pune, Maharashtra" error={fieldError(err, "jurisdiction")}><Input value={form.jurisdiction || ""} onChange={set("jurisdiction")} maxLength={120} /></Field>
              <Field label="Support hours" hint="e.g. Mon–Sat, 10 am – 6 pm IST" error={fieldError(err, "supportHours")}><Input value={form.supportHours || ""} onChange={set("supportHours")} maxLength={120} /></Field>
              <Field label="Grievance officer name" error={fieldError(err, "grievanceOfficerName")}><Input value={form.grievanceOfficerName || ""} onChange={set("grievanceOfficerName")} maxLength={120} /></Field>
              <Field label="Grievance officer email" error={fieldError(err, "grievanceOfficerEmail")}><Input type="email" value={form.grievanceOfficerEmail || ""} onChange={set("grievanceOfficerEmail")} /></Field>
              <Field label="Refund request window (days)" error={fieldError(err, "refundWindowDays")}><Input type="number" min={0} max={365} value={form.refundWindowDays ?? 7} onChange={set("refundWindowDays")} /></Field>
            </div>
          </fieldset>
          <fieldset className="space-y-3 rounded-lg border border-slate-200 p-4">
            <legend className="px-1 text-sm font-medium text-slate-700">GST</legend>
            <Check label="Charge GST on payments (tax invoice)" checked={form.gstEnabled} onChange={(v) => setForm({ ...form, gstEnabled: v })} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="GSTIN" hint="Required before turning GST on" error={fieldError(err, "gstin")}><Input value={form.gstin || ""} onChange={set("gstin")} maxLength={15} /></Field>
              <Field label="GST rate %" error={fieldError(err, "gstRate")}><Input type="number" min={0} max={28} value={form.gstRate} onChange={set("gstRate")} /></Field>
            </div>
            {!form.gstEnabled && <p className="text-xs text-slate-500">GST is off: customers get a payment receipt, not a tax invoice.</p>}
          </fieldset>
          <Button type="submit" loading={busy}>Save settings</Button>
        </form>
      </Card>
    </>
  );
}

/* ─── Security (TOTP) ─────────────────────────────────── */

export function Security() {
  const { admin, setAdmin } = useAdminAuth();
  const [enroll, setEnroll] = useState(null);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await adminApi("/admin/auth/totp/setup", { method: "POST" });
      setEnroll(r.data);
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const r = await adminApi("/admin/auth/totp/enable", { method: "POST", body: { code } });
      setEnroll(null);
      setCode("");
      setAdmin({ ...admin, totpEnabled: true });
      setMsg({ ok: true, text: r.message });
    } catch (e2) {
      setMsg({ ok: false, text: e2.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Security" />
      <Card title="Google Authenticator" action={<Badge color={admin?.totpEnabled ? "green" : "amber"}>{admin?.totpEnabled ? "on" : "off"}</Badge>}>
        <p className="text-sm text-slate-600">
          A backup second step for admin login, for when the system WhatsApp number is down.
          {admin?.totpEnabled && " Setting it up again replaces the old code only after you confirm the new one."}
        </p>
        {msg && <Alert type={msg.ok ? "success" : "error"} className="mt-4">{msg.text}</Alert>}
        {!enroll ? (
          <Button className="mt-4" onClick={start} loading={busy} variant={admin?.totpEnabled ? "secondary" : "primary"}>{admin?.totpEnabled ? "Set up on a new phone" : "Set up"}</Button>
        ) : (
          <div className="mt-5 grid gap-6 md:grid-cols-2">
            <div className="flex flex-col items-center gap-3">
              <img src={enroll.qrDataUrl} alt="Authenticator QR code" className="h-52 w-52 rounded-lg border p-2" />
              <details className="w-full text-sm">
                <summary className="cursor-pointer text-slate-500">Can't scan? Enter this key</summary>
                <div className="mt-2"><SecretBox value={enroll.secret} /></div>
              </details>
            </div>
            <form onSubmit={confirm} className="space-y-4">
              <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
                <li>Open Google Authenticator → <b>+</b> → Scan a QR code.</li>
                <li>Enter the 6-digit code it shows.</li>
              </ol>
              <Input inputMode="numeric" maxLength={6} className="text-center font-mono text-lg tracking-[0.5em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
              <div className="flex gap-2">
                <Button type="submit" loading={busy} disabled={code.length !== 6}>Confirm</Button>
                <Button variant="secondary" onClick={() => setEnroll(null)}>Cancel</Button>
              </div>
            </form>
          </div>
        )}
      </Card>
    </>
  );
}
