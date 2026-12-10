import { useState } from "react";
import { Link } from "react-router";
import { Alert, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, SecretBox, Table, Td } from "../../components/ui";
import { api } from "../../lib/api";
import { dateTime } from "../../lib/format";
import { useApi } from "../../lib/useApi";

export default function Tokens() {
  const { data, loading, error, reload } = useApi("/whatsapp/tokens");
  const [name, setName] = useState("");
  const [created, setCreated] = useState(null);
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const [toDelete, setToDelete] = useState(null);

  async function create(e) {
    e.preventDefault();
    setBusy("create");
    setErr(null);
    try {
      const r = await api("/whatsapp/tokens", { method: "POST", body: { name: name.trim() } });
      setCreated(r.data);
      setName("");
      reload(true);
    } catch (e2) {
      setErr(e2);
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy("delete");
    try {
      await api(`/whatsapp/tokens/${toDelete.id}`, { method: "DELETE" });
      if (created?.apiToken?.id === toDelete.id) setCreated(null);
      setToDelete(null);
      reload(true);
    } catch (e2) {
      setErr(e2);
      setToDelete(null);
    } finally {
      setBusy(null);
    }
  }

  if (loading) return <Loading />;
  const tokens = data?.tokens || [];

  return (
    <>
      <PageHeader title="API tokens" subtitle="Use a token to send messages from your server. See the API docs for examples." action={<Link to="/docs" className="text-sm font-medium text-brand-700 hover:underline">API docs →</Link>} />
      <Alert type="error" className="mb-6">{(err || error)?.message}</Alert>
      {err?.code === "WHATSAPP_NOT_CONNECTED" && (
        <p className="-mt-4 mb-6 text-sm"><Link to="/app/whatsapp" className="font-medium text-brand-700">Connect WhatsApp →</Link></p>
      )}

      {created && (
        <Card title="Your new token" className="mb-6 border-amber-300">
          <SecretBox value={created.token} note={created.note} />
          <Button variant="ghost" size="sm" className="mt-3" onClick={() => setCreated(null)}>I have saved it</Button>
        </Card>
      )}

      <Card title="Create a token" className="mb-6">
        <form onSubmit={create} className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <Field label="Name" hint="Something to recognise it by, e.g. “Production server”.">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
            </Field>
          </div>
          <Button type="submit" loading={busy === "create"} disabled={!name.trim() || tokens.length >= 5} className="mb-5">Create token</Button>
        </form>
        {tokens.length >= 5 && <p className="text-sm text-amber-700">You can have up to 5 tokens. Delete one to create another.</p>}
      </Card>

      <Card title="Active tokens">
        {tokens.length === 0 ? (
          <Empty>No tokens yet.</Empty>
        ) : (
          <Table head={["Name", "Token", "Created", "Last used", ""]}>
            {tokens.map((t) => (
              <tr key={t.id}>
                <Td className="font-medium text-slate-900">{t.name}</Td>
                <Td><code className="text-xs text-slate-500">{t.prefix}…</code></Td>
                <Td>{dateTime(t.createdAt)}</Td>
                <Td>{t.lastUsedAt ? dateTime(t.lastUsedAt) : "Never"}</Td>
                <Td className="text-right"><Button size="sm" variant="ghost" className="text-red-600" onClick={() => setToDelete(t)}>Delete</Button></Td>
              </tr>
            ))}
          </Table>
        )}
        <p className="mt-4 text-xs text-slate-500">Tokens are stored only as a secure hash, so we cannot show them again. If one leaks, delete it right away.</p>
      </Card>

      <Modal open={!!toDelete} title="Delete token?" onClose={() => setToDelete(null)}>
        <p className="text-sm text-slate-600">Apps using “{toDelete?.name}” will stop working immediately. This cannot be undone.</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setToDelete(null)}>Cancel</Button>
          <Button variant="danger" onClick={remove} loading={busy === "delete"}>Delete token</Button>
        </div>
      </Modal>
    </>
  );
}
