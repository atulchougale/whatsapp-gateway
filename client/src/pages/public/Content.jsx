import { useParams } from "react-router";
import { Alert, Loading } from "../../components/ui";
import { date } from "../../lib/format";
import { useApi } from "../../lib/useApi";

// Terms / privacy / refund / contact: text set by the admin, shown as plain text (no HTML).
export function LegalPage({ slug: fixed }) {
  const params = useParams();
  const slug = fixed || params.slug;
  const { data, error, loading } = useApi(`/pages/${slug}`);
  const settings = useApi("/settings/public").data;

  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      {loading && <Loading />}
      {error && <Alert type="error">{error.status === 404 ? "This page has not been published yet." : "Could not load this page."}</Alert>}
      {data && (
        <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
          <h1 className="text-2xl font-bold text-slate-900">{data.title}</h1>
          <p className="mt-1 text-xs text-slate-500">Last updated {date(data.updatedAt)}</p>
          {data.content && <div className="mt-6 whitespace-pre-line leading-7 text-slate-700">{data.content}</div>}
          {data.sections?.length > 0 && (
            <ol className="mt-8 space-y-7">
              {data.sections.map((sec, i) => (
                <li key={i} id={`section-${i + 1}`}>
                  <h2 className="text-lg font-semibold text-slate-900">{i + 1}. {sec.heading}</h2>
                  <div className="mt-2 whitespace-pre-line leading-7 text-slate-700">{sec.body}</div>
                </li>
              ))}
            </ol>
          )}
          {slug === "contact" && settings && (
            <div className="mt-8 space-y-1 rounded-xl bg-slate-50 p-5 text-sm text-slate-700">
              {settings.businessName && <p className="font-medium">{settings.businessName}</p>}
              {settings.supportEmail && <p>Email: {settings.supportEmail}</p>}
              {settings.supportPhone && <p>Phone: {settings.supportPhone}</p>}
              {settings.businessAddress && <p className="whitespace-pre-line">Address: {settings.businessAddress}</p>}
              {settings.supportHours && <p>Support hours: {settings.supportHours}</p>}
            </div>
          )}
        </article>
      )}
    </div>
  );
}

function Code({ children }) {
  return <pre className="overflow-x-auto rounded-lg bg-slate-900 p-4 text-sm leading-6 text-slate-100"><code>{children}</code></pre>;
}

function Section({ id, title, children }) {
  return (
    <section id={id} className="scroll-mt-6 space-y-3">
      <h2 className="text-xl font-semibold text-slate-900">{title}</h2>
      {children}
    </section>
  );
}

const BASE = typeof window !== "undefined" ? window.location.origin : "";

const EVENTS = [
  ["message.sent", "The message was handed to WhatsApp."],
  ["message.failed", "The message could not be sent (see error.code)."],
  ["message.delivered", "Delivered to the recipient's phone."],
  ["message.read", "The recipient opened it (if read receipts are on)."],
  ["message.received", "Someone sent a 1:1 message to your number."],
  ["session.connected", "Your WhatsApp number connected."],
  ["session.disconnected", "Disconnected, logged out or paused (plan expired)."],
];

const ERRORS = [
  ["API_TOKEN_REQUIRED / API_TOKEN_INVALID", "401", "Missing or wrong token."],
  ["PLAN_EXPIRED", "402", "Renew your plan."],
  ["WHATSAPP_NOT_CONNECTED", "409", "Scan the QR code in the dashboard again."],
  ["DAILY_LIMIT / DAILY_SAFETY_LIMIT / NEW_RECIPIENT_LIMIT", "429", "A daily plan or safety limit was reached; try again tomorrow."],
  ["PLAN_MESSAGE_LIMIT", "429", "All messages in your plan (e.g. trial) are used."],
  ["MEDIA_NOT_ALLOWED", "403", "Your plan is text only."],
  ["MEDIA_TOO_LARGE / UNSUPPORTED_MEDIA", "413 / 415", "File too big for your plan, or a type we do not send."],
  ["VALIDATION_ERROR", "400", "See details[] for the field and reason."],
];

export function Docs() {
  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 lg:grid-cols-[200px_1fr]">
      <nav className="hidden text-sm lg:block">
        <div className="sticky top-6 space-y-2">
          {[["auth", "Authentication"], ["send", "Send text"], ["media", "Send media"], ["status", "Message status"], ["usage", "Usage & status"], ["webhooks", "Webhooks"], ["errors", "Errors"], ["limits", "Limits & good practice"]].map(([id, t]) => (
            <a key={id} href={`#${id}`} className="block text-slate-600 hover:text-brand-700">{t}</a>
          ))}
        </div>
      </nav>

      <div className="min-w-0 space-y-10">
        <div>
          <h1 className="text-3xl font-bold text-slate-900">API documentation</h1>
          <p className="mt-2 text-slate-600">
            Base URL: <code className="rounded bg-slate-100 px-1.5 py-0.5">{BASE}/api/v1</code>. All requests and responses are JSON
            (except media uploads). Sending is asynchronous: you get <b>202 queued</b> right away and the message is sent shortly after.
          </p>
        </div>

        <Section id="auth" title="Authentication">
          <p className="text-slate-600">
            Create a token in the dashboard under <b>API tokens</b> (it is shown only once). Send it in a header, never in the URL:
          </p>
          <Code>{`Authorization: Bearer wgk_your_token`}</Code>
          <p className="text-sm text-slate-500">Keep tokens on your server. Anyone with a token can send messages from your number.</p>
        </Section>

        <Section id="send" title="Send a text message">
          <Code>{`curl -X POST ${BASE}/api/v1/messages \\
  -H "Authorization: Bearer wgk_your_token" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order-1234-otp" \\
  -d '{"to": "919876543210", "text": "Your OTP is 482913"}'`}</Code>
          <p className="text-slate-600">
            <b>to</b>: number with country code (10-digit Indian numbers are accepted too). <b>Idempotency-Key</b> (optional): repeat a request
            with the same key and it is accepted only once, so retries never send duplicates.
          </p>
          <Code>{`HTTP/1.1 202 Accepted
{
  "success": true,
  "message": "Message queued for sending.",
  "data": { "message": { "id": "665f…", "to": "919876543210", "type": "text", "status": "queued", … } }
}`}</Code>
          <p className="text-sm font-medium text-slate-700">Node.js</p>
          <Code>{`const res = await fetch("${BASE}/api/v1/messages", {
  method: "POST",
  headers: { Authorization: \`Bearer \${process.env.MSGBRIDGE_TOKEN}\`, "Content-Type": "application/json" },
  body: JSON.stringify({ to: "919876543210", text: "Hello!" }),
});
const { data } = await res.json();`}</Code>
        </Section>

        <Section id="media" title="Send an image, video, audio or document">
          <p className="text-slate-600">Multipart form with fields <b>to</b>, <b>file</b> and optional <b>caption</b>. Needs a plan that includes media.</p>
          <Code>{`curl -X POST ${BASE}/api/v1/messages/media \\
  -H "Authorization: Bearer wgk_your_token" \\
  -F "to=919876543210" \\
  -F "caption=Your invoice" \\
  -F "file=@invoice.pdf"`}</Code>
          <p className="text-sm text-slate-500">The file type is detected from its content. Supported: JPG, PNG, WEBP, MP4, MP3, OGG, PDF, DOCX, XLSX, PPTX.</p>
        </Section>

        <Section id="status" title="Message status">
          <Code>{`GET    /api/v1/messages/:id          # one message
GET    /api/v1/messages?status=failed&page=1&limit=20
DELETE /api/v1/messages/:id          # cancel while still queued (quota is returned)`}</Code>
          <p className="text-slate-600">
            Status is one of <code>queued</code>, <code>sending</code>, <code>sent</code>, <code>failed</code>, <code>cancelled</code>. Sent messages also
            get <code>deliveredAt</code> and <code>readAt</code>. Message text and files are deleted once sending finishes. Only metadata is kept, for 90 days.
          </p>
        </Section>

        <Section id="usage" title="Usage and connection status">
          <Code>{`GET /api/v1/usage    # today's usage and limits
GET /api/v1/status   # WhatsApp connection and plan`}</Code>
        </Section>

        <Section id="webhooks" title="Webhooks">
          <p className="text-slate-600">
            Add an HTTPS URL under <b>Webhooks</b> and choose events. We POST JSON like this and retry failures after 1 min, 5 min, 30 min, 2 h and 6 h:
          </p>
          <Code>{`POST https://your-server.com/hooks/msgbridge
X-Webhook-Id: 6660a1…            (same on retries: ignore repeats)
X-Webhook-Event: message.delivered
X-Webhook-Timestamp: 1767000000
X-Webhook-Signature: sha256=5f2c…

{ "id": "6660a1…", "event": "message.delivered", "createdAt": "…",
  "data": { "messageId": "665f…", "to": "919876543210", "type": "text", "at": "…" } }`}</Code>
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <tbody className="divide-y divide-slate-100">
                {EVENTS.map(([e, d]) => (
                  <tr key={e}><td className="py-2 pr-4 font-mono text-slate-800">{e}</td><td className="py-2 text-slate-600">{d}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="font-medium text-slate-700">Verify the signature (Node.js)</p>
          <Code>{`import crypto from "node:crypto";

// Use the raw request body, exactly as received.
function verify(rawBody, headers, secret) {
  const ts = headers["x-webhook-timestamp"];
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // older than 5 min
  const expected = "sha256=" + crypto.createHmac("sha256", secret).update(\`\${ts}.\${rawBody}\`).digest("hex");
  const given = String(headers["x-webhook-signature"] || "");
  return given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}`}</Code>
          <p className="text-sm text-slate-500">Reply with any 2xx within 10 seconds. After 20 failures in a row the webhook is switched off. You can switch it back on in the dashboard.</p>
        </Section>

        <Section id="errors" title="Errors">
          <p className="text-slate-600">Errors look like <code>{`{ "success": false, "code": "…", "message": "…" }`}</code>.</p>
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2 pr-4">Code</th><th className="py-2 pr-4">HTTP</th><th className="py-2">Meaning</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {ERRORS.map(([c, h, m]) => (
                  <tr key={c}><td className="py-2 pr-4 font-mono text-xs text-slate-800">{c}</td><td className="py-2 pr-4">{h}</td><td className="py-2 text-slate-600">{m}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section id="limits" title="Limits and good practice">
          <ul className="list-disc space-y-1.5 pl-5 text-slate-600">
            <li>Messages from one number go out one at a time with natural gaps, so a batch takes a few minutes.</li>
            <li>Newly linked numbers have lower daily limits for the first week (warm-up), then up to your plan's limit.</li>
            <li>There is also a limit on new people messaged per day. Numbers not on WhatsApp are never messaged.</li>
            <li>Only message people who expect to hear from you. Spam reports can get your number banned by WhatsApp.</li>
          </ul>
        </Section>
      </div>
    </div>
  );
}
