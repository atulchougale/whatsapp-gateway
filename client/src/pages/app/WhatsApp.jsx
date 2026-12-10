import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Alert, Badge, Button, Card, Loading, Modal, PageHeader } from "../../components/ui";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateTime, prettyMobile } from "../../lib/format";
import { useApi } from "../../lib/useApi";
import { SESSION_BADGE } from "./Overview";

function Countdown({ until }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.round((new Date(until) - now) / 1000));
  return <span className="font-mono">{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</span>;
}

export default function WhatsApp() {
  const { user } = useAuth();
  const [pairing, setPairing] = useState(false);
  const { data, error, loading, reload, setData } = useApi("/whatsapp/session", { poll: pairing ? 2000 : 10000 });
  const [busy, setBusy] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [confirm, setConfirm] = useState(false);

  const s = data?.session;
  const status = s?.status || "idle";

  useEffect(() => {
    setPairing(status === "pairing");
  }, [status]);

  async function run(kind, fn) {
    setBusy(kind);
    setActionError(null);
    try {
      await fn();
      await reload(true);
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  const pair = () =>
    run("pair", async () => {
      const r = await api("/whatsapp/session/pair", { method: "POST" });
      setData((d) => ({ ...d, session: r.data.session }));
      setPairing(true);
    });
  const reconnect = () => run("reconnect", () => api("/whatsapp/session/reconnect", { method: "POST" }));
  const disconnect = () =>
    run("disconnect", async () => {
      await api("/whatsapp/session", { method: "DELETE" });
      setConfirm(false);
    });

  if (loading) return <Loading />;
  if (error) return <Alert type="error">{error.message}</Alert>;

  const [color, label] = SESSION_BADGE[status] || SESSION_BADGE.idle;
  const locked = s?.pairingLockedUntil;

  return (
    <>
      <PageHeader title="WhatsApp" subtitle={`Only your registered number ${prettyMobile(user.mobile)} can be linked.`} />

      {!data.planActive && (
        <Alert type="warning" className="mb-6">
          You need an active plan to connect WhatsApp. <Link to="/app/plans" className="font-medium underline">Choose a plan</Link>
        </Alert>
      )}
      <Alert type="error" className="mb-6">{actionError?.message}</Alert>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm text-slate-500">Status</p>
            <div className="mt-1 flex items-center gap-3">
              <Badge color={color}>{label}</Badge>
              {s?.phone && <span className="font-medium text-slate-900">{prettyMobile(s.phone)}</span>}
              {s?.displayName && <span className="text-sm text-slate-500">({s.displayName})</span>}
            </div>
            {status === "connected" && s.connectedAt && <p className="mt-2 text-xs text-slate-500">Connected since {dateTime(s.connectedAt)}</p>}
            {s?.lastError && status !== "connected" && status !== "pairing" && <p className="mt-2 text-sm text-slate-600">{s.lastError}</p>}
          </div>

          <div className="flex flex-wrap gap-2">
            {["idle", "logged_out", "mismatch"].includes(status) && (
              <Button onClick={pair} loading={busy === "pair"} disabled={!data.planActive || !!locked}>Show QR code</Button>
            )}
            {["disconnected", "paused"].includes(status) && (
              <Button onClick={reconnect} loading={busy === "reconnect"} disabled={!data.planActive}>Reconnect</Button>
            )}
            {status === "pairing" && !s.qr && (
              <Button onClick={pair} loading={busy === "pair"} variant="secondary">Get a new QR code</Button>
            )}
            {!["idle", "logged_out", "mismatch", "pairing"].includes(status) && (
              <Button variant="secondary" onClick={() => setConfirm(true)}>Disconnect</Button>
            )}
          </div>
        </div>

        {locked && (
          <Alert type="error" className="mt-5">
            QR login is locked until {dateTime(locked)} because a different number was scanned several times. Scan only with {prettyMobile(user.mobile)}.
          </Alert>
        )}

        {status === "mismatch" && !locked && (
          <Alert type="warning" className="mt-5">
            A different WhatsApp number was scanned, so it was unlinked. Scan again using the phone with {prettyMobile(user.mobile)}.
          </Alert>
        )}

        {status === "pairing" && (
          <div className="mt-6 grid items-center gap-8 border-t border-slate-100 pt-6 md:grid-cols-2">
            <div className="flex flex-col items-center">
              {s.qr ? (
                <>
                  <img src={s.qr} alt="WhatsApp QR code" className="h-64 w-64 rounded-lg border border-slate-200 p-2" />
                  {s.qrExpiresAt && <p className="mt-3 text-sm text-slate-500">Expires in <Countdown until={s.qrExpiresAt} /></p>}
                </>
              ) : (
                <div className="flex h-64 w-64 items-center justify-center rounded-lg border border-dashed border-slate-300 text-sm text-slate-500">
                  Preparing QR code…
                </div>
              )}
            </div>
            <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-700">
              <li>Open WhatsApp on the phone with <b>{prettyMobile(user.mobile)}</b>.</li>
              <li>Tap <b>⋮ Menu</b> (Android) or <b>Settings</b> (iPhone) → <b>Linked devices</b>.</li>
              <li>Tap <b>Link a device</b> and point the camera at this QR code.</li>
              <li>Keep this page open. It updates by itself once connected.</li>
              <li className="list-none pt-2 text-amber-700">Scanning with any other number will be rejected and that device unlinked.</li>
            </ol>
          </div>
        )}
      </Card>

      <Card title="Tips to keep your number safe" className="mt-6">
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-600">
          <li>Keep the phone connected to the internet at least once every few days. WhatsApp unlinks devices after about 14 days offline.</li>
          <li>Message only people who expect your messages. Blocks and spam reports are the main reason numbers get banned.</li>
          <li>New numbers get lower daily limits for the first week. This is normal and protects your number.</li>
        </ul>
      </Card>

      <Modal open={confirm} title="Disconnect WhatsApp?" onClose={() => setConfirm(false)}>
        <p className="text-sm text-slate-600">
          This unlinks the device from your WhatsApp and deletes the saved login. Queued messages wait until you connect again. You can reconnect any time by scanning a new QR code.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setConfirm(false)}>Cancel</Button>
          <Button variant="danger" onClick={disconnect} loading={busy === "disconnect"}>Disconnect</Button>
        </div>
      </Modal>
    </>
  );
}
