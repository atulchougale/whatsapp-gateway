import { useRef, useState } from "react";
import { Alert, Badge, Button, Card, Empty, Field, Input, Loading, PageHeader, Table, Td, Textarea } from "../../components/ui";
import { api } from "../../lib/api";
import { dateTime, prettyMobile } from "../../lib/format";
import { useApi } from "../../lib/useApi";

const STATUS = { queued: "blue", sending: "blue", sent: "green", failed: "red", cancelled: "gray" };
const FILTERS = ["", "queued", "sent", "failed", "cancelled"];

function SendTest({ usage, onSent }) {
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const fileRef = useRef(null);
  const mediaAllowed = usage?.plan?.mediaAllowed;

  async function send(e) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      let r;
      if (file) {
        const fd = new FormData();
        fd.append("to", to);
        if (text) fd.append("caption", text);
        fd.append("file", file);
        r = await api("/messages/media", { method: "POST", body: fd });
      } else {
        r = await api("/messages/text", { method: "POST", body: { to, text } });
      }
      setResult({ ok: true, message: r.message || "Queued." });
      setText("");
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      onSent();
    } catch (err) {
      setResult({ ok: false, message: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Send a test message" className="mb-6">
      <form onSubmit={send} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-[220px_1fr]">
          <Field label="To" hint="Number with country code">
            <Input type="tel" value={to} onChange={(e) => setTo(e.target.value)} placeholder="919876543210" required />
          </Field>
          <Field label={file ? "Caption (optional)" : "Message"}>
            <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={file ? 1024 : 4096} required={!file} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          {mediaAllowed ? (
            <input ref={fileRef} type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} className="text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium" accept=".jpg,.jpeg,.png,.webp,.mp4,.mp3,.ogg,.pdf,.docx,.xlsx,.pptx" />
          ) : (
            <span className="text-xs text-slate-500">Your plan sends text only.</span>
          )}
          <Button type="submit" loading={busy}>Send</Button>
        </div>
        {result && <Alert type={result.ok ? "success" : "error"}>{result.message}</Alert>}
      </form>
    </Card>
  );
}

export default function Messages() {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const q = new URLSearchParams({ page: String(page), limit: "20", ...(status ? { status } : {}) });
  const list = useApi(`/messages?${q}`, { poll: 5000 });
  const usage = useApi("/usage");
  const [err, setErr] = useState(null);

  async function cancel(id) {
    setErr(null);
    try {
      await api(`/messages/${id}`, { method: "DELETE" });
      list.reload(true);
    } catch (e) {
      setErr(e);
    }
  }

  const items = list.data?.items || [];
  const pages = Math.max(1, Math.ceil((list.data?.total || 0) / 20));

  return (
    <>
      <PageHeader title="Messages" subtitle="Message text and files are deleted after sending. Only the details below are kept, for 90 days." />
      <SendTest usage={usage.data} onSent={() => list.reload(true)} />
      <Alert type="error" className="mb-6">{err?.message}</Alert>

      <Card
        title="History"
        action={
          <div className="flex gap-1">
            {FILTERS.map((f) => (
              <button
                key={f || "all"}
                type="button"
                onClick={() => { setStatus(f); setPage(1); }}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize ${status === f ? "bg-brand-700 text-white" : "text-slate-600 hover:bg-slate-100"}`}
              >
                {f || "All"}
              </button>
            ))}
          </div>
        }
      >
        {list.loading ? (
          <Loading />
        ) : items.length === 0 ? (
          <Empty>No messages yet.</Empty>
        ) : (
          <>
            <Table head={["To", "Type", "Status", "Created", "Sent", "Delivered", "Read", ""]}>
              {items.map((m) => (
                <tr key={m.id}>
                  <Td className="font-medium text-slate-900">{prettyMobile(m.to)}</Td>
                  <Td><span className="capitalize">{m.type}</span>{m.fileName && <span className="block max-w-40 truncate text-xs text-slate-400">{m.fileName}</span>}</Td>
                  <Td>
                    <Badge color={STATUS[m.status]}>{m.status}</Badge>
                    {m.error && <span className="mt-1 block max-w-56 truncate text-xs text-red-600" title={m.error.message}>{m.error.message}</span>}
                  </Td>
                  <Td>{dateTime(m.createdAt)}</Td>
                  <Td>{dateTime(m.sentAt)}</Td>
                  <Td>{dateTime(m.deliveredAt)}</Td>
                  <Td>{dateTime(m.readAt)}</Td>
                  <Td className="text-right">{m.status === "queued" && <Button size="sm" variant="ghost" onClick={() => cancel(m.id)}>Cancel</Button>}</Td>
                </tr>
              ))}
            </Table>
            {pages > 1 && (
              <div className="mt-4 flex items-center justify-end gap-2 text-sm">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
                <span className="text-slate-500">Page {page} of {pages}</span>
                <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
              </div>
            )}
          </>
        )}
      </Card>
    </>
  );
}
