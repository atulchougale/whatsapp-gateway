import { useState } from "react";
import { Alert, Badge, Button, Card, Empty, Field, Input, Loading, PageHeader, Table, Td } from "../../components/ui";
import { api, download, fieldError, setAccessToken } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { date, prettyMobile, rupees } from "../../lib/format";
import { useApi } from "../../lib/useApi";

const SOURCE_LABEL = { payment: "Payment", trial: "Free trial", admin_grant: "Given by admin", admin: "Given by admin", coupon: "Coupon" };
const SUB_STATUS = { active: "green", scheduled: "blue", expired: "gray", cancelled: "red" };

export function Billing() {
  const sub = useApi("/subscription");
  const pay = useApi("/payments");
  const [err, setErr] = useState(null);

  async function receipt(p) {
    setErr(null);
    try {
      await download(`/payments/${p.id}/receipt`, `receipt-${p.receiptNumber || p.id}.pdf`);
    } catch (e) {
      setErr(e);
    }
  }

  if (sub.loading || pay.loading) return <Loading />;
  const history = sub.data?.history || [];
  const payments = pay.data?.payments || [];

  return (
    <>
      <PageHeader title="Billing" subtitle="Your plans, payments and receipts." />
      <Alert type="error" className="mb-6">{err?.message}</Alert>

      <Card title="Plans" className="mb-6">
        {history.length === 0 ? (
          <Empty>No plans yet.</Empty>
        ) : (
          <Table head={["Plan", "From", "Until", "Status", "Source"]}>
            {history.map((s) => (
              <tr key={s.id}>
                <Td className="font-medium text-slate-900">{s.plan.name}</Td>
                <Td>{date(s.startAt)}</Td>
                <Td>{date(s.endAt)}</Td>
                <Td><Badge color={s.isCurrent ? "green" : SUB_STATUS[s.status]}>{s.isCurrent ? `active · ${s.daysLeft}d left` : s.status}</Badge></Td>
                <Td>{SOURCE_LABEL[s.source] || s.source}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="Payments">
        {payments.length === 0 ? (
          <Empty>No payments yet.</Empty>
        ) : (
          <Table head={["Date", "Plan", "Amount", "Status", "Receipt"]}>
            {payments.map((p) => (
              <tr key={p.id}>
                <Td>{date(p.paidAt || p.createdAt)}</Td>
                <Td>{p.plan.name}{p.couponCode && <span className="block text-xs text-slate-400">Coupon {p.couponCode}</span>}</Td>
                <Td className="font-medium">{rupees((p.amounts?.total || 0) / 100)}</Td>
                <Td><Badge color={p.status === "paid" ? "green" : "red"}>{p.status}</Badge></Td>
                <Td>{p.status === "paid" ? <Button size="sm" variant="ghost" onClick={() => receipt(p)}>Download PDF</Button> : "—"}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

export function Profile() {
  const { user, setUser, logout } = useAuth();
  const [form, setForm] = useState({ name: user.name, email: user.email });
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "" });
  const [msg, setMsg] = useState({});
  const [busy, setBusy] = useState(null);

  async function save(e) {
    e.preventDefault();
    setBusy("profile");
    setMsg({});
    try {
      const r = await api("/me", { method: "PATCH", body: form });
      setUser(r.data.user);
      setMsg({ profile: { ok: true, text: "Profile saved." } });
    } catch (err) {
      setMsg({ profile: { ok: false, err } });
    } finally {
      setBusy(null);
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    setBusy("password");
    setMsg({});
    try {
      const r = await api("/me/password", { method: "POST", body: pw });
      setAccessToken(r.data.accessToken);
      setPw({ currentPassword: "", newPassword: "" });
      setMsg({ password: { ok: true, text: r.message } });
    } catch (err) {
      setMsg({ password: { ok: false, err } });
    } finally {
      setBusy(null);
    }
  }

  const pErr = msg.profile?.err;
  const wErr = msg.password?.err;

  return (
    <>
      <PageHeader title="Profile" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Your details">
          <form onSubmit={save} className="space-y-4" noValidate>
            {msg.profile?.ok && <Alert type="success">{msg.profile.text}</Alert>}
            <Alert type="error">{pErr && pErr.code !== "VALIDATION_ERROR" ? pErr.message : null}</Alert>
            <Field label="Mobile number" hint="To change your number, contact support.">
              <Input value={prettyMobile(user.mobile)} disabled />
            </Field>
            <Field label="Name" error={fieldError(pErr, "name")}>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="Email" error={fieldError(pErr, "email")}>
              <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Button type="submit" loading={busy === "profile"}>Save</Button>
          </form>
        </Card>

        <Card title="Change password">
          <form onSubmit={changePassword} className="space-y-4" noValidate>
            {msg.password?.ok && <Alert type="success">{msg.password.text}</Alert>}
            <Alert type="error">{wErr && wErr.code !== "VALIDATION_ERROR" ? wErr.message : null}</Alert>
            <Field label="Current password" error={fieldError(wErr, "currentPassword")}>
              <Input type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />
            </Field>
            <Field label="New password" hint="At least 8 characters with a letter and a number." error={fieldError(wErr, "newPassword")}>
              <Input type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />
            </Field>
            <Button type="submit" loading={busy === "password"} disabled={!pw.currentPassword || !pw.newPassword}>Change password</Button>
          </form>
        </Card>

        <Card title="Sessions">
          <p className="text-sm text-slate-600">Signed in on a shared or lost device? Log out everywhere. You will need to log in again here too.</p>
          <Button variant="secondary" className="mt-4" onClick={() => logout(true)}>Log out of all devices</Button>
        </Card>

        <Card title="Account">
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Member since</dt><dd>{date(user.createdAt)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Status</dt><dd className="capitalize">{user.status}</dd></div>
          </dl>
        </Card>
      </div>
    </>
  );
}
