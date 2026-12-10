import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { Alert, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Textarea } from "../../components/ui";
import { fieldError } from "../../lib/api";
import { date } from "../../lib/format";
import { adminApi } from "../adminAuth";
import { useAdminApi } from "../shared";

const PAGES = [
  { slug: "terms", label: "Terms of service" },
  { slug: "privacy", label: "Privacy policy" },
  { slug: "refund", label: "Refund policy" },
  { slug: "contact", label: "Contact" },
];

const TOKEN_RE = /\{\{\s*([a-zA-Z]+)\s*\}\}/g;
const SELECT = "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm";

function usedTokens(page) {
  const text = [page?.title, page?.content, ...(page?.sections || []).flatMap((s) => [s.heading, s.body])].join("\n");
  return new Set([...text.matchAll(TOKEN_RE)].map((m) => m[1]));
}

function Tokens({ tokens, used }) {
  const [copied, setCopied] = useState(null);
  const copy = (key) => {
    navigator.clipboard?.writeText(`{{${key}}}`);
    setCopied(key);
    setTimeout(() => setCopied(null), 1200);
  };
  return (
    <Card title="Business details in the text" action={<Link to="/admin/settings" className="text-sm text-brand-700 hover:underline">Edit in Settings →</Link>}>
      <p className="mb-3 text-sm text-slate-600">Type a token like <code className="rounded bg-slate-100 px-1">{"{{businessName}}"}</code> in any text; the page shows the value from Settings. Click a token to copy it.</p>
      <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
        {tokens.map((t) => (
          <li key={t.key} className="flex items-baseline gap-2">
            <button type="button" onClick={() => copy(t.key)} className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-700 hover:bg-slate-200" title="Copy">
              {copied === t.key ? "copied" : `{{${t.key}}}`}
            </button>
            <span className={`truncate ${t.value ? "text-slate-600" : used.has(t.key) ? "font-medium text-amber-700" : "text-slate-400"}`}>{t.value || (used.has(t.key) ? "not set — shown as a gap" : "not set")}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function SectionForm({ initial, count, onSave, onCancel, busy, err }) {
  const [f, setF] = useState(initial);
  const isNew = !initial.id;
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(f);
      }}
    >
      <Alert type="error">{err && err.code !== "VALIDATION_ERROR" ? err.message : null}</Alert>
      <Field label="Heading" error={fieldError(err, "heading")}>
        <Input value={f.heading} maxLength={200} autoFocus onChange={(e) => setF({ ...f, heading: e.target.value })} placeholder="e.g. Acceptable use" />
      </Field>
      <Field label="Text" hint="Plain text. Blank line = new paragraph; start lines with “- ” for a list." error={fieldError(err, "body")}>
        <Textarea rows={12} value={f.body} maxLength={10000} onChange={(e) => setF({ ...f, body: e.target.value })} />
      </Field>
      {isNew && count > 0 && (
        <Field label="Position">
          <select className={SELECT} value={f.position} onChange={(e) => setF({ ...f, position: e.target.value })}>
            <option value="">At the end (section {count + 1})</option>
            {Array.from({ length: count }, (_, i) => (
              <option key={i} value={i}>{i === 0 ? "At the top (section 1)" : `As section ${i + 1}`}</option>
            ))}
          </select>
        </Field>
      )}
      <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit" loading={busy}>{isNew ? "Add section" : "Save section"}</Button>
      </div>
    </form>
  );
}

export default function LegalPages() {
  const { data, loading, error, setData } = useAdminApi("/admin/pages");
  const [slug, setSlug] = useState("terms");
  const [head, setHead] = useState({ title: "", content: "" });
  const [modal, setModal] = useState(null); // {id?, heading, body, position}
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);

  const page = data?.pages.find((p) => p.slug === slug);
  const sections = page?.sections || [];
  const used = useMemo(() => usedTokens(page), [page]);
  const label = PAGES.find((p) => p.slug === slug).label;

  useEffect(() => {
    setHead({ title: page?.title || label, content: page?.content || "" });
  }, [page?.title, page?.content, slug, label]);

  useEffect(() => setMsg(null), [slug]);

  // Every change returns the updated page: put it into the list.
  const replacePage = (p) => setData({ ...data, pages: [...data.pages.filter((x) => x.slug !== p.slug), p] });

  async function run(fn, done) {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const r = await fn();
      replacePage(r.data.page);
      setModal(null);
      if (done) setMsg({ ok: true, text: done });
      return true;
    } catch (e) {
      if (modal) setErr(e);
      else setMsg({ ok: false, text: e.message });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const saveHead = (e) => {
    e.preventDefault();
    run(() => adminApi(`/admin/pages/${slug}`, { method: "PUT", body: head }), "Title and intro saved.");
  };

  const saveSection = (f) => {
    const body = { heading: f.heading, body: f.body };
    if (f.id) return run(() => adminApi(`/admin/pages/${slug}/sections/${f.id}`, { method: "PATCH", body }), "Section saved.");
    if (f.position !== "") body.position = Number(f.position);
    return run(() => adminApi(`/admin/pages/${slug}/sections`, { method: "POST", body }), "Section added.");
  };

  const remove = (s, i) => {
    if (!window.confirm(`Delete section ${i + 1} “${s.heading}”? This cannot be undone.`)) return;
    run(() => adminApi(`/admin/pages/${slug}/sections/${s.id}`, { method: "DELETE" }), "Section deleted.");
  };

  const move = (i, dir) => {
    const ids = sections.map((s) => s.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    run(() => adminApi(`/admin/pages/${slug}/sections-order`, { method: "PUT", body: { ids } }));
  };

  return (
    <>
      <PageHeader title="Legal pages" subtitle="Razorpay requires terms, privacy, refund and contact pages. Each clause is a section you can add, edit, move or delete." />
      <div className="mb-4 flex flex-wrap gap-2">
        {PAGES.map((p) => {
          const pg = data?.pages.find((x) => x.slug === p.slug);
          return (
            <button key={p.slug} type="button" onClick={() => setSlug(p.slug)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ${slug === p.slug ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-700 ring-slate-300"}`}>
              {p.label}
              <span className="ml-1.5 text-xs opacity-60">{pg?.sections.length || 0}</span>
            </button>
          );
        })}
      </div>

      {error && <Alert type="error">{error.message}</Alert>}
      {loading ? (
        <Loading />
      ) : (
        <div className="space-y-6">
          {msg && <Alert type={msg.ok ? "success" : "error"}>{msg.text}</Alert>}

          <Card title={label} action={<a href={`/${slug}`} target="_blank" rel="noreferrer" className="text-sm text-brand-700 hover:underline">View page ↗</a>}>
            <form onSubmit={saveHead} className="space-y-4">
              <Field label="Title"><Input value={head.title} maxLength={120} onChange={(e) => setHead({ ...head, title: e.target.value })} /></Field>
              <Field label="Intro (optional)" hint={`Shown above the sections. ${page ? `Last updated ${date(page.updatedAt)}.` : "Not published yet."}`}>
                <Textarea rows={4} value={head.content} maxLength={20000} onChange={(e) => setHead({ ...head, content: e.target.value })} />
              </Field>
              <Button type="submit" variant="secondary" loading={busy && !modal}>Save title and intro</Button>
            </form>
          </Card>

          <Card title={`Sections (${sections.length})`} action={<Button size="sm" onClick={() => { setErr(null); setModal({ heading: "", body: "", position: "" }); }}>Add section</Button>}>
            {!sections.length ? (
              <Empty>No sections yet. Add the first clause.</Empty>
            ) : (
              <ol className="divide-y divide-slate-100">
                {sections.map((s, i) => (
                  <li key={s.id} className="flex gap-3 py-3">
                    <span className="mt-0.5 w-6 shrink-0 text-right text-sm font-semibold text-slate-400">{i + 1}.</span>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-slate-900">{s.heading}</p>
                      <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-slate-600">{s.body}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-start">
                      <div className="flex">
                        <Button size="sm" variant="ghost" disabled={i === 0 || busy} onClick={() => move(i, -1)} aria-label={`Move section ${i + 1} up`}>↑</Button>
                        <Button size="sm" variant="ghost" disabled={i === sections.length - 1 || busy} onClick={() => move(i, 1)} aria-label={`Move section ${i + 1} down`}>↓</Button>
                      </div>
                      <div className="flex">
                        <Button size="sm" variant="ghost" onClick={() => { setErr(null); setModal({ id: s.id, heading: s.heading, body: s.body }); }}>Edit</Button>
                        <Button size="sm" variant="ghost" className="text-red-600" onClick={() => remove(s, i)}>Delete</Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>

          {data?.tokens && <Tokens tokens={data.tokens} used={used} />}
        </div>
      )}

      <Modal open={!!modal} title={modal?.id ? "Edit section" : "Add section"} onClose={() => setModal(null)}>
        {modal && <SectionForm key={modal.id || "new"} initial={modal} count={sections.length} onSave={saveSection} onCancel={() => setModal(null)} busy={busy} err={err} />}
      </Modal>
    </>
  );
}
