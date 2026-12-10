import { useState } from "react";
import { Link, useParams } from "react-router";
import { Alert, Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Table, Td } from "../../components/ui";
import { date, dateTime, prettyMobile, rupees } from "../../lib/format";
import { adminApi } from "../adminAuth";
import { Filter, Pager, SESSION_COLOR, useAdminApi } from "../shared";

const USER_COLOR = { active: "green", pending: "amber", blocked: "red" };

export function Users() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const q = new URLSearchParams({ page: String(page), limit: "20", ...(status ? { status } : {}), ...(query ? { search: query } : {}) });
  const { data, loading, error } = useAdminApi(`/admin/users?${q}`);

  return (
    <>
      <PageHeader title="Users" />
      <Card
        title={
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(search.trim());
              setPage(1);
            }}
          >
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, mobile or email" className="w-64 py-1.5" maxLength={60} />
            <Button type="submit" size="sm" variant="secondary">Search</Button>
          </form>
        }
        action={<Filter options={["", "active", "pending", "blocked"]} value={status} onChange={(s) => { setStatus(s); setPage(1); }} />}
      >
        {error && <Alert type="error">{error.message}</Alert>}
        {loading ? (
          <Loading />
        ) : !data?.items.length ? (
          <Empty>No users found.</Empty>
        ) : (
          <>
            <Table head={["Name", "Mobile", "Status", "Plan", "Last login", "Joined"]}>
              {data.items.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50">
                  <Td><Link to={`/admin/users/${u.id}`} className="font-medium text-brand-700 hover:underline">{u.name}</Link><span className="block text-xs text-slate-400">{u.email}</span></Td>
                  <Td>{prettyMobile(u.mobile)}</Td>
                  <Td><Badge color={USER_COLOR[u.status]}>{u.status}</Badge></Td>
                  <Td>{u.subscription ? `${u.subscription.plan.name} · ${u.subscription.daysLeft}d` : <span className="text-slate-400">None</span>}</Td>
                  <Td>{dateTime(u.lastLoginAt)}</Td>
                  <Td>{date(u.createdAt)}</Td>
                </tr>
              ))}
            </Table>
            <Pager page={page} total={data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}

export function UserDetail() {
  const { id } = useParams();
  const { data, loading, error, reload } = useAdminApi(`/admin/users/${id}`);
  const plans = useAdminApi("/admin/plans");
  const sessions = useAdminApi(`/admin/messages?userId=${id}&limit=10`);
  const wa = useAdminApi(`/admin/whatsapp/sessions?userId=${id}`);
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  async function act(fn, done) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      setMsg({ ok: true, text: done || r.message || "Done." });
      setModal(null);
      reload(true);
      wa.reload(true);
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Loading />;
  if (error) return <Alert type="error">{error.message}</Alert>;
  const { user, subscriptions, payments } = data;
  const session = wa.data?.items[0];

  return (
    <>
      <PageHeader
        title={user.name}
        subtitle={`${prettyMobile(user.mobile)} · ${user.email} · joined ${date(user.createdAt)}`}
        action={<Link to="/admin/users" className="text-sm text-brand-700 hover:underline">← All users</Link>}
      />
      {msg && <Alert type={msg.ok ? "success" : "error"} className="mb-6">{msg.text}</Alert>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Account" action={<Badge color={USER_COLOR[user.status]}>{user.status}</Badge>}>
          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Mobile verified</dt><dd>{user.mobileVerified ? "Yes" : "No"}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Trial used</dt><dd>{user.trialUsed ? "Yes" : "No"}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Last login</dt><dd>{dateTime(user.lastLoginAt)}</dd></div>
            {user.lockedUntil && <div className="flex justify-between text-red-600"><dt>Locked (failed logins) until</dt><dd>{dateTime(user.lockedUntil)}</dd></div>}
          </dl>
          {user.mobileVerified && (
            <div className="mt-4">
              {user.status === "blocked" ? (
                <Button size="sm" variant="secondary" loading={busy} onClick={() => act(() => adminApi(`/admin/users/${id}/status`, { method: "PATCH", body: { status: "active" } }), "User unblocked.")}>Unblock</Button>
              ) : (
                <Button size="sm" variant="danger" onClick={() => { setForm({ reason: "" }); setModal("block"); }}>Block user</Button>
              )}
            </div>
          )}
        </Card>

        <Card title="WhatsApp" action={session && <Badge color={SESSION_COLOR[session.status]}>{session.status.replace(/_/g, " ")}</Badge>}>
          {!session ? (
            <p className="text-sm text-slate-500">Never connected.</p>
          ) : (
            <>
              <dl className="space-y-1.5 text-sm">
                <div className="flex justify-between"><dt className="text-slate-500">Phone</dt><dd>{session.phone ? prettyMobile(session.phone) : "—"}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">Live socket</dt><dd>{session.live ? "Yes" : "No"}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">Paired</dt><dd>{dateTime(session.pairedAt)}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">Wrong-number scans</dt><dd>{session.mismatchCount || 0}</dd></div>
                {session.lastError && <p className="pt-1 text-slate-600">{session.lastError}</p>}
              </dl>
              <div className="mt-4 flex flex-wrap gap-2">
                {session.pairingLockedUntil && (
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => act(() => adminApi(`/admin/users/${id}/whatsapp/unlock`, { method: "POST" }))}>Unlock QR login</Button>
                )}
                {!["idle", "logged_out", "mismatch"].includes(session.status) && (
                  <Button size="sm" variant="ghost" className="text-red-600" onClick={() => window.confirm("Unlink this user's WhatsApp device and delete the saved login?") && act(() => adminApi(`/admin/users/${id}/whatsapp/disconnect`, { method: "POST" }))}>
                    Disconnect WhatsApp
                  </Button>
                )}
              </div>
            </>
          )}
        </Card>
      </div>

      <Card
        title="Plans"
        className="mt-6"
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => { setForm({ planId: "", days: "", note: "" }); setModal("grant"); }}>Give plan</Button>
            <Button size="sm" variant="secondary" onClick={() => { setForm({ days: 7, note: "" }); setModal("extend"); }}>Extend</Button>
          </div>
        }
      >
        {!subscriptions.length ? (
          <Empty>No plans.</Empty>
        ) : (
          <Table head={["Plan", "From", "Until", "Status", "Source", ""]}>
            {subscriptions.map((s) => (
              <tr key={s.id}>
                <Td className="font-medium">{s.plan.name}</Td>
                <Td>{date(s.startAt)}</Td>
                <Td>{date(s.endAt)}</Td>
                <Td><Badge color={s.isCurrent ? "green" : s.status === "scheduled" ? "blue" : "gray"}>{s.isCurrent ? `active · ${s.daysLeft}d` : s.status}</Badge></Td>
                <Td>{s.source.replace(/_/g, " ")}</Td>
                <Td className="text-right">
                  {["active", "scheduled"].includes(s.status) && (
                    <Button size="sm" variant="ghost" className="text-red-600" onClick={() => window.confirm(`Cancel ${s.plan.name}? The user loses access from it right away.`) && act(() => adminApi(`/admin/subscriptions/${s.id}/cancel`, { method: "POST" }), "Plan cancelled.")}>
                      Cancel
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="Payments" className="mt-6">
        {!payments.length ? (
          <Empty>No payments.</Empty>
        ) : (
          <Table head={["Date", "Plan", "Amount", "Status", "Receipt", "Razorpay"]}>
            {payments.map((p) => (
              <tr key={p.id}>
                <Td>{dateTime(p.paidAt || p.createdAt)}</Td>
                <Td>{p.plan.name}{p.couponCode && <span className="block text-xs text-slate-400">{p.couponCode}</span>}</Td>
                <Td>{rupees(p.amounts.total / 100)}</Td>
                <Td><Badge color={p.status === "paid" ? "green" : p.status === "failed" ? "red" : "gray"}>{p.status}</Badge></Td>
                <Td>{p.receiptNumber || "—"}</Td>
                <Td className="font-mono text-xs text-slate-500">{p.razorpayPaymentId || p.razorpayOrderId || "—"}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="Recent messages" className="mt-6" action={<Link to={`/admin/messages?userId=${id}`} className="text-sm text-brand-700 hover:underline">All →</Link>}>
        {!sessions.data?.items.length ? (
          <Empty>No messages.</Empty>
        ) : (
          <Table head={["To", "Type", "Status", "Created"]}>
            {sessions.data.items.map((m) => (
              <tr key={m.id}><Td>{prettyMobile(m.to)}</Td><Td>{m.type}</Td><Td>{m.status}{m.error && <span className="block text-xs text-red-600">{m.error.code}</span>}</Td><Td>{dateTime(m.createdAt)}</Td></tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal open={modal === "grant"} title="Give a plan" onClose={() => setModal(null)}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            act(() => adminApi(`/admin/users/${id}/subscriptions/grant`, { method: "POST", body: { planId: form.planId, ...(form.days ? { days: Number(form.days) } : {}), ...(form.note ? { note: form.note } : {}) } }), "Plan given.");
          }}
        >
          <Field label="Plan">
            <select className="block w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" value={form.planId} onChange={(e) => setForm({ ...form, planId: e.target.value })} required>
              <option value="">Choose…</option>
              {(plans.data?.plans || []).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.durationDays} days){p.isActive ? "" : " — inactive"}</option>)}
            </select>
          </Field>
          <Field label="Days (optional)" hint="Leave empty to use the plan's duration. Starts after any current plan.">
            <Input type="number" min={1} max={3650} value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} />
          </Field>
          <Field label="Note (optional)"><Input value={form.note} maxLength={200} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
          <Button type="submit" loading={busy} disabled={!form.planId}>Give plan</Button>
        </form>
      </Modal>

      <Modal open={modal === "extend"} title="Extend current plan" onClose={() => setModal(null)}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); act(() => adminApi(`/admin/users/${id}/subscriptions/extend`, { method: "POST", body: { days: Number(form.days), ...(form.note ? { note: form.note } : {}) } }), "Plan extended."); }}>
          <Field label="Days"><Input type="number" min={1} max={3650} value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} required /></Field>
          <Field label="Note (optional)"><Input value={form.note} maxLength={200} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
          <Button type="submit" loading={busy}>Extend</Button>
        </form>
      </Modal>

      <Modal open={modal === "block"} title={`Block ${user.name}?`} onClose={() => setModal(null)}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); act(() => adminApi(`/admin/users/${id}/status`, { method: "PATCH", body: { status: "blocked", ...(form.reason ? { reason: form.reason } : {}) } }), "User blocked."); }}>
          <p className="text-sm text-slate-600">They are logged out everywhere, their API tokens stop working and their WhatsApp is paused until you unblock them.</p>
          <Field label="Reason (kept in the audit log)"><Input value={form.reason} maxLength={200} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setModal(null)}>Cancel</Button>
            <Button type="submit" variant="danger" loading={busy}>Block user</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
