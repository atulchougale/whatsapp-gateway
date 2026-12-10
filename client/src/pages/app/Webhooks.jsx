import { useState } from "react";
import { Link } from "react-router";
import { Alert, Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, SecretBox, Table, Td } from "../../components/ui";
import { api } from "../../lib/api";
import { dateTime } from "../../lib/format";
import { useApi } from "../../lib/useApi";

const EVENT_LABEL = {
  "message.sent": "Message sent",
  "message.failed": "Message failed",
  "message.delivered": "Message delivered",
  "message.read": "Message read",
  "message.received": "Incoming message",
  "session.connected": "WhatsApp connected",
  "session.disconnected": "WhatsApp disconnected",
};

function EventPicker({ all, value, onChange }) {
  const toggle = (e) => onChange(value.includes(e) ? value.filter((x) => x !== e) : [...value, e]);
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {all.map((e) => (
        <label key={e} className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={value.includes(e)} onChange={() => toggle(e)} />
          {EVENT_LABEL[e] || e} <code className="text-xs text-slate-400">{e}</code>
        </label>
      ))}
    </div>
  );
}

function Deliveries({ endpoint, onClose }) {
  const { data, loading } = useApi(`/webhook-endpoints/${endpoint.id}/deliveries`, { poll: 5000 });
  const list = data?.deliveries || [];
  return (
    <Modal open title="Recent deliveries" onClose={onClose}>
      {loading ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty>No deliveries yet.</Empty>
      ) : (
        <div className="max-h-96 overflow-y-auto">
          <Table head={["Event", "Status", "Tries", "Time"]}>
            {list.map((d) => (
              <tr key={d.id}>
                <Td className="font-mono text-xs">{d.event}</Td>
                <Td>
                  <Badge color={d.status === "delivered" ? "green" : d.status === "failed" ? "red" : "amber"}>{d.status}</Badge>
                  {d.lastError && <span className="block max-w-40 truncate text-xs text-red-600" title={d.lastError}>{d.lastError}</span>}
                </Td>
                <Td>{d.attempts}</Td>
                <Td>{dateTime(d.createdAt)}</Td>
              </tr>
            ))}
          </Table>
        </div>
      )}
    </Modal>
  );
}

export default function Webhooks() {
  const { data, loading, error, reload } = useApi("/webhook-endpoints");
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState(["message.sent", "message.failed", "message.delivered", "message.read"]);
  const [secret, setSecret] = useState(null);
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const [notice, setNotice] = useState(null);
  const [editing, setEditing] = useState(null);
  const [logs, setLogs] = useState(null);
  const [toDelete, setToDelete] = useState(null);

  async function act(key, fn) {
    setBusy(key);
    setErr(null);
    setNotice(null);
    try {
      await fn();
      await reload(true);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  }

  const create = (e) => {
    e.preventDefault();
    act("create", async () => {
      const r = await api("/webhook-endpoints", { method: "POST", body: { url: url.trim(), events } });
      setSecret(r.data);
      setUrl("");
    });
  };
  const test = (ep) =>
    act(`test-${ep.id}`, async () => {
      const r = await api(`/webhook-endpoints/${ep.id}/test`, { method: "POST" });
      setNotice(r.data.delivered ? { ok: true, text: `Test delivered (HTTP ${r.data.responseStatus}).` } : { ok: false, text: `Test failed: ${r.data.error || `HTTP ${r.data.responseStatus}`}` });
    });
  const toggle = (ep) => act(`toggle-${ep.id}`, () => api(`/webhook-endpoints/${ep.id}`, { method: "PATCH", body: { isActive: !ep.isActive } }));
  const rotate = (ep) =>
    act(`rotate-${ep.id}`, async () => {
      const r = await api(`/webhook-endpoints/${ep.id}/rotate-secret`, { method: "POST" });
      setSecret(r.data);
    });
  const saveEvents = () =>
    act("save", async () => {
      await api(`/webhook-endpoints/${editing.id}`, { method: "PATCH", body: { events: editing.events } });
      setEditing(null);
    });
  const remove = () =>
    act("delete", async () => {
      await api(`/webhook-endpoints/${toDelete.id}`, { method: "DELETE" });
      setToDelete(null);
    });

  if (loading) return <Loading />;
  const endpoints = data?.endpoints || [];
  const all = data?.availableEvents || Object.keys(EVENT_LABEL);
  const planHasWebhooks = !err || err.code !== "WEBHOOKS_NOT_ALLOWED";

  return (
    <>
      <PageHeader title="Webhooks" subtitle="We call your URL when messages are sent, delivered, read or received." action={<Link to="/docs#webhooks" className="text-sm font-medium text-brand-700 hover:underline">How to verify →</Link>} />
      <Alert type="error" className="mb-6">{(err || error)?.message}</Alert>
      {!planHasWebhooks && <p className="-mt-4 mb-6 text-sm"><Link to="/app/plans" className="font-medium text-brand-700">See plans with webhooks →</Link></p>}
      {notice && <Alert type={notice.ok ? "success" : "error"} className="mb-6">{notice.text}</Alert>}

      {secret && (
        <Card title={`Signing secret for ${secret.endpoint.url}`} className="mb-6 border-amber-300">
          <SecretBox value={secret.secret} note={secret.note} />
          <Button variant="ghost" size="sm" className="mt-3" onClick={() => setSecret(null)}>I have saved it</Button>
        </Card>
      )}

      <Card title="Add a webhook" className="mb-6">
          <form onSubmit={create} className="space-y-4">
            <Field label="URL" hint="Must be a public HTTPS address. Private and local addresses are blocked.">
              <Input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://your-server.com/hooks/msgbridge" required />
            </Field>
            <div>
              <p className="mb-2 text-sm font-medium text-slate-700">Events</p>
              <EventPicker all={all} value={events} onChange={setEvents} />
            </div>
            <Button type="submit" loading={busy === "create"} disabled={!url.trim() || events.length === 0}>Add webhook</Button>
          </form>
      </Card>

      <Card title="Your webhooks">
        {endpoints.length === 0 ? (
          <Empty>No webhooks yet.</Empty>
        ) : (
          <ul className="divide-y divide-slate-100">
            {endpoints.map((ep) => (
              <li key={ep.id} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-all font-medium text-slate-900">{ep.url}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      {ep.events.length} event{ep.events.length > 1 ? "s" : ""} · secret {ep.secretPrefix}… · last success {dateTime(ep.lastSuccessAt)}
                    </p>
                    {ep.disabledReason && <p className="mt-1 text-sm text-red-600">{ep.disabledReason}</p>}
                    {ep.isActive && ep.consecutiveFailures > 0 && <p className="mt-1 text-sm text-amber-700">{ep.consecutiveFailures} failed in a row. Last error: {ep.lastError}</p>}
                  </div>
                  <Badge color={ep.isActive ? "green" : "gray"}>{ep.isActive ? "Active" : "Off"}</Badge>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={() => test(ep)} loading={busy === `test-${ep.id}`} disabled={!ep.isActive}>Send test</Button>
                  <Button size="sm" variant="secondary" onClick={() => setLogs(ep)}>Deliveries</Button>
                  <Button size="sm" variant="secondary" onClick={() => setEditing({ id: ep.id, events: ep.events })}>Events</Button>
                  <Button size="sm" variant="secondary" onClick={() => toggle(ep)} loading={busy === `toggle-${ep.id}`}>{ep.isActive ? "Turn off" : "Turn on"}</Button>
                  <Button size="sm" variant="secondary" onClick={() => rotate(ep)} loading={busy === `rotate-${ep.id}`}>New secret</Button>
                  <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setToDelete(ep)}>Delete</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {logs && <Deliveries endpoint={logs} onClose={() => setLogs(null)} />}

      <Modal open={!!editing} title="Choose events" onClose={() => setEditing(null)}>
        {editing && <EventPicker all={all} value={editing.events} onChange={(v) => setEditing({ ...editing, events: v })} />}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
          <Button onClick={saveEvents} loading={busy === "save"} disabled={!editing?.events.length}>Save</Button>
        </div>
      </Modal>

      <Modal open={!!toDelete} title="Delete webhook?" onClose={() => setToDelete(null)}>
        <p className="break-all text-sm text-slate-600">Calls to {toDelete?.url} stop now, and waiting deliveries are dropped.</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setToDelete(null)}>Cancel</Button>
          <Button variant="danger" onClick={remove} loading={busy === "delete"}>Delete</Button>
        </div>
      </Modal>
    </>
  );
}
