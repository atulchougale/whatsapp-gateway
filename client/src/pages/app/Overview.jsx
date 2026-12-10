import { Link } from "react-router";
import { Alert, Badge, Card, Loading, PageHeader, Progress } from "../../components/ui";
import { useAuth } from "../../lib/auth";
import { date, prettyMobile } from "../../lib/format";
import { useApi } from "../../lib/useApi";

export const SESSION_BADGE = {
  connected: ["green", "Connected"],
  pairing: ["blue", "Waiting for QR scan"],
  reconnecting: ["amber", "Reconnecting"],
  disconnected: ["red", "Disconnected"],
  logged_out: ["red", "Logged out"],
  paused: ["amber", "Paused (plan expired)"],
  mismatch: ["red", "Wrong number scanned"],
  idle: ["gray", "Not connected"],
};

function Meter({ label, used, max }) {
  return (
    <div>
      <div className="mb-1.5 flex justify-between text-sm">
        <span className="text-slate-600">{label}</span>
        <span className="font-medium text-slate-900">
          {used.toLocaleString("en-IN")}
          {max != null && <span className="font-normal text-slate-400"> / {max.toLocaleString("en-IN")}</span>}
        </span>
      </div>
      {max != null ? <Progress value={used} max={max} /> : <div className="h-2" />}
    </div>
  );
}

function Step({ done, n, title, to, cta }) {
  return (
    <li className="flex items-center gap-3">
      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${done ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-500"}`}>
        {done ? "✓" : n}
      </span>
      <span className={`flex-1 text-sm ${done ? "text-slate-400 line-through" : "text-slate-800"}`}>{title}</span>
      {!done && to && <Link to={to} className="text-sm font-medium text-brand-700 hover:underline">{cta} →</Link>}
    </li>
  );
}

export default function Overview() {
  const { user } = useAuth();
  const sub = useApi("/subscription");
  const wa = useApi("/whatsapp/session", { poll: 15000 });
  const usage = useApi("/usage", { enabled: !!sub.data?.current });
  const tokens = useApi("/whatsapp/tokens");

  if (sub.loading || wa.loading) return <Loading />;

  const current = sub.data?.current;
  const session = wa.data?.session;
  const connected = session?.status === "connected";
  const hasToken = (tokens.data?.tokens || []).length > 0;
  const u = usage.data;
  const [color, label] = SESSION_BADGE[session?.status] || SESSION_BADGE.idle;

  return (
    <>
      <PageHeader title={`Hello, ${user.name.split(" ")[0]}`} subtitle="Here is how your account looks today." />

      {current && current.daysLeft <= 5 && (
        <Alert type="warning" className="mb-6">
          Your plan ends in {current.daysLeft} day{current.daysLeft === 1 ? "" : "s"} ({date(current.endAt)}).{" "}
          <Link to="/app/plans" className="font-medium underline">Renew now</Link> to keep sending without interruption.
        </Alert>
      )}

      {!(current && connected && hasToken) && (
        <Card title="Get started" className="mb-6">
          <ol className="space-y-3">
            <Step n={1} done title="Create your account and verify your number" />
            <Step n={2} done={!!current} title="Choose a plan (free trial available)" to="/app/plans" cta="Choose plan" />
            <Step n={3} done={connected} title={`Link WhatsApp ${prettyMobile(user.mobile)} by scanning a QR code`} to={current ? "/app/whatsapp" : null} cta="Connect" />
            <Step n={4} done={hasToken} title="Create an API token and send your first message" to={connected ? "/app/tokens" : null} cta="Create token" />
          </ol>
        </Card>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Plan" action={<Link to="/app/plans" className="text-sm font-medium text-brand-700 hover:underline">{current ? "Renew / upgrade" : "Choose plan"}</Link>}>
          {current ? (
            <div className="space-y-1">
              <p className="text-lg font-semibold text-slate-900">{current.plan.name}</p>
              <p className="text-sm text-slate-600">Valid until {date(current.endAt)} · {current.daysLeft} days left</p>
              {sub.data.upcoming?.length > 0 && <p className="text-sm text-emerald-700">+ {sub.data.upcoming.length} renewal{sub.data.upcoming.length > 1 ? "s" : ""} queued</p>}
            </div>
          ) : (
            <p className="text-sm text-slate-600">No active plan. {sub.data?.trialAvailable ? "Start your free trial to try it out." : "Buy a plan to start sending."}</p>
          )}
        </Card>

        <Card title="WhatsApp" action={<Link to="/app/whatsapp" className="text-sm font-medium text-brand-700 hover:underline">Manage</Link>}>
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-lg font-semibold text-slate-900">{prettyMobile(session?.phone || user.mobile)}</p>
              {session?.displayName && <p className="text-sm text-slate-500">{session.displayName}</p>}
            </div>
            <Badge color={color}>{label}</Badge>
          </div>
          {session?.lastError && !connected && <p className="mt-3 text-sm text-slate-500">{session.lastError}</p>}
        </Card>
      </div>

      {u && (
        <Card title="Today's usage" className="mt-6" action={<span className="text-xs text-slate-400">Resets at midnight IST</span>}>
          <div className="grid gap-5 sm:grid-cols-2">
            <Meter label="Text messages" used={u.used.text} max={u.limits.text} />
            {u.plan.mediaAllowed && <Meter label="Media messages" used={u.used.media} max={u.limits.media} />}
            <Meter label="New recipients" used={u.used.newRecipients} max={u.limits.newRecipients} />
            {u.plan.messagesTotal != null && <Meter label="Plan total" used={u.plan.messagesUsed} max={u.plan.messagesTotal} />}
          </div>
          {u.limits.dailySafety != null && (
            <p className="mt-4 text-xs text-slate-500">
              Safety limit today: {u.limits.dailySafety.toLocaleString("en-IN")} messages. New numbers start lower and go up over the first week to protect your number from bans.
            </p>
          )}
        </Card>
      )}
    </>
  );
}
