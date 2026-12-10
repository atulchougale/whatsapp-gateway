import { useState } from "react";
import { Alert, Badge, Button, Card, Loading, PageHeader } from "../../components/ui";
import { dateTime, prettyMobile, rupees } from "../../lib/format";
import { adminApi } from "../adminAuth";
import { SESSION_COLOR, useAdminApi } from "../shared";

function Stat({ label, value, sub }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900">{value}</p>
      {sub && <p className="mt-1 text-xs text-slate-500">{sub}</p>}
    </div>
  );
}

const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);

function SystemWhatsApp() {
  const [pairing, setPairing] = useState(false);
  const { data, loading, reload, setData } = useAdminApi("/admin/system-whatsapp", { poll: pairing ? 2000 : 15000 });
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const s = data?.session;
  const status = s?.status || "idle";

  async function run(kind, fn) {
    setBusy(kind);
    setMsg(null);
    try {
      const r = await fn();
      if (r?.data?.session) setData({ session: r.data.session });
      if (r?.message) setMsg({ ok: true, text: r.message });
      await reload(true);
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(null);
    }
  }

  if (pairing && status !== "pairing") setPairing(false);

  return (
    <Card title="System WhatsApp number" action={<Badge color={SESSION_COLOR[status]}>{status.replace(/_/g, " ")}</Badge>}>
      {loading ? (
        <Loading />
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Sends OTPs, admin login codes and plan reminders.
            {s?.phone && <> Linked: <b>{prettyMobile(s.phone)}</b>{s.connectedAt && ` · since ${dateTime(s.connectedAt)}`}</>}
          </p>
          {s?.lastError && status !== "connected" && <Alert type="warning">{s.lastError}</Alert>}
          {msg && <Alert type={msg.ok ? "success" : "error"}>{msg.text}</Alert>}

          {status === "pairing" && (
            <div className="flex flex-col items-center gap-2">
              {s.qr ? <img src={s.qr} alt="QR code" className="h-56 w-56 rounded-lg border p-2" /> : <p className="text-sm text-slate-500">Preparing QR code…</p>}
              <p className="text-xs text-slate-500">Scan with the phone of the system number: WhatsApp → Linked devices → Link a device.</p>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {["idle", "logged_out", "mismatch"].includes(status) && (
              <Button size="sm" loading={busy === "pair"} onClick={() => run("pair", async () => { const r = await adminApi("/admin/system-whatsapp/pair", { method: "POST" }); setPairing(true); return r; })}>Link number (QR)</Button>
            )}
            {status === "connected" && (
              <Button size="sm" variant="secondary" loading={busy === "test"} onClick={() => run("test", () => adminApi("/admin/system-whatsapp/test", { method: "POST" }))}>Send test to my mobile</Button>
            )}
            {["disconnected", "paused", "reconnecting"].includes(status) && (
              <Button size="sm" variant="secondary" loading={busy === "reconnect"} onClick={() => run("reconnect", () => adminApi("/admin/system-whatsapp/reconnect", { method: "POST" }))}>Reconnect</Button>
            )}
            {!["idle", "logged_out", "mismatch", "pairing"].includes(status) && (
              <Button
                size="sm"
                variant="ghost"
                className="text-red-600"
                loading={busy === "disconnect"}
                onClick={() => window.confirm("Unlink the system number? OTPs will go by email until you link it again.") && run("disconnect", () => adminApi("/admin/system-whatsapp", { method: "DELETE" }))}
              >
                Unlink
              </Button>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

export default function Dashboard() {
  const { data, loading, error } = useAdminApi("/admin/stats", { poll: 30000 });

  return (
    <>
      <PageHeader title="Dashboard" />
      {error && <Alert type="error" className="mb-6">{error.message}</Alert>}
      {loading ? (
        <Loading />
      ) : data && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Users" value={sum(data.users)} sub={`${data.users.active || 0} active · ${data.users.pending || 0} pending · ${data.users.blocked || 0} blocked`} />
          <Stat label="Active plans" value={data.activeSubscriptions} />
          <Stat label="Revenue this month" value={rupees(data.revenueThisMonth.amount)} sub={`${data.revenueThisMonth.payments} payments`} />
          <Stat label="WhatsApp connected" value={data.whatsappSessions.connected || 0} sub={`of ${sum(data.whatsappSessions)} sessions`} />
          <Stat label="Messages (24 h)" value={sum(data.messagesLast24h)} sub={`${data.messagesLast24h.sent || 0} sent · ${data.messagesLast24h.failed || 0} failed`} />
          <Stat label="In queue now" value={data.queued} />
        </div>
      )}
      <div className="mt-6"><SystemWhatsApp /></div>
    </>
  );
}
