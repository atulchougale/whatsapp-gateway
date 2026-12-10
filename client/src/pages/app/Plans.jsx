import { useState } from "react";
import { useNavigate } from "react-router";
import PlanCard from "../../components/PlanCard";
import { Alert, Button, Field, Input, Loading, Modal, PageHeader } from "../../components/ui";
import { api } from "../../lib/api";
import { date, rupees } from "../../lib/format";
import { useApi } from "../../lib/useApi";

const RAZORPAY_SRC = "https://checkout.razorpay.com/v1/checkout.js";

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = RAZORPAY_SRC;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.body.appendChild(s);
  });
}

export default function Plans() {
  const navigate = useNavigate();
  const plans = useApi("/plans");
  const sub = useApi("/subscription");
  const [selected, setSelected] = useState(null);
  const [coupon, setCoupon] = useState("");
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [success, setSuccess] = useState(null);

  if (plans.loading || sub.loading) return <Loading />;

  const current = sub.data?.current;
  const trialAvailable = sub.data?.trialAvailable;
  const demo = !!plans.data?.demoMode;
  const renewal = !!sub.data?.trialRenewal;
  const freeLabel = demo ? (renewal ? "Renew free plan" : "Start free plan") : "Start free trial";
  const list = (plans.data?.plans || []).filter((p) => !p.isTrial || trialAvailable);

  async function open(plan) {
    setSelected(plan);
    setCoupon("");
    setError(null);
    setQuote(null);
    if (!plan.isTrial) await getQuote(plan, "");
  }

  async function getQuote(plan, code) {
    setBusy("quote");
    setError(null);
    try {
      const r = await api("/checkout/quote", { method: "POST", body: { planId: plan.id, ...(code ? { couponCode: code } : {}) } });
      setQuote(r.data);
    } catch (err) {
      setError(err);
      if (code) await getQuote(plan, "");
    } finally {
      setBusy(null);
    }
  }

  function done(message) {
    setSelected(null);
    setSuccess(message);
    sub.reload(true);
    setTimeout(() => navigate("/app/whatsapp"), 1800);
  }

  async function pay() {
    setBusy("pay");
    setError(null);
    try {
      const r = await api("/checkout/order", {
        method: "POST",
        body: { planId: selected.id, ...(quote?.couponApplied ? { couponCode: quote.couponApplied } : {}) },
      });
      const d = r.data;
      if (d.type === "trial") return done(demo ? `Your free plan is active for ${selected.durationDays} days.${renewal ? "" : " Now connect your WhatsApp."}` : "Your free trial has started. Now connect your WhatsApp.");
      if (d.type === "free") return done("Your plan is active. Now connect your WhatsApp.");

      if (!(await loadRazorpay())) throw new Error("Could not load the payment window. Check your connection and try again.");

      const rz = new window.Razorpay({
        key: d.razorpay.keyId,
        order_id: d.razorpay.orderId,
        amount: d.razorpay.amount,
        currency: d.razorpay.currency,
        name: d.razorpay.name || "MsgBridge",
        description: d.razorpay.description,
        prefill: d.razorpay.prefill,
        theme: { color: "#0f766e" },
        modal: { ondismiss: () => setBusy(null) },
        handler: async (resp) => {
          setBusy("verify");
          try {
            const v = await api("/checkout/verify", {
              method: "POST",
              body: {
                razorpayOrderId: resp.razorpay_order_id,
                razorpayPaymentId: resp.razorpay_payment_id,
                razorpaySignature: resp.razorpay_signature,
              },
            });
            done(v.message || "Payment successful. Your plan is active.");
          } catch (err) {
            setError(err);
            setBusy(null);
          }
        },
      });
      rz.on("payment.failed", (resp) => {
        setError(new Error(resp.error?.description || "Payment failed. No money was taken; please try again."));
        setBusy(null);
      });
      rz.open();
    } catch (err) {
      setError(err);
      setBusy(null);
    }
  }

  const a = quote?.amounts;

  return (
    <>
      <PageHeader
        title="Plans"
        subtitle={current ? `Current plan: ${current.plan.name}, valid until ${date(current.endAt)}. Buying now adds the new plan after it ends.` : "Choose a plan to start sending messages."}
      />
      <Alert type="success" className="mb-6">{success}</Alert>
      {demo && (
        <Alert type="info" className="mb-6">
          Demo: only the free plan is available. It lasts {plans.data.plans[0]?.durationDays || 7} days and you can renew it here for free when it ends. Paid plans are coming soon.
        </Alert>
      )}
      {demo && !list.length && current && (
        <p className="mb-6 text-sm text-slate-600">Your plan is active until <b>{date(current.endAt)}</b>. You can renew the free plan after that.</p>
      )}
      {plans.error && <Alert type="error">Could not load plans.</Alert>}

      <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
        {list.map((p) => (
          <PlanCard
            key={p.id}
            plan={p}
            highlight={p.durationType === "yearly"}
            action={
              <Button className="w-full" variant={p.durationType === "yearly" ? "primary" : "secondary"} onClick={() => open(p)}>
                {p.isTrial ? freeLabel : current ? "Buy / renew" : "Buy now"}
              </Button>
            }
          />
        ))}
      </div>
      <p className="mt-6 text-xs text-slate-500">Payments are processed securely by Razorpay. We never see or store your card or UPI details.</p>

      <Modal open={!!selected} title={selected?.isTrial ? freeLabel : `Buy ${selected?.name}`} onClose={() => busy !== "verify" && setSelected(null)}>
        {selected?.isTrial ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              {selected.durationDays} days,{" "}
              {selected.limits?.messagesTotal
                ? `${selected.limits.messagesTotal} text messages in total.`
                : `${(selected.limits?.textPerDay || 0).toLocaleString("en-IN")} text messages a day${selected.limits?.mediaAllowed ? ", media" : ""}${selected.limits?.webhooksAllowed ? " and webhooks" : ""}.`}{" "}
              {demo ? "When it ends you can renew it here again for free." : "The trial can be used once per mobile number."}
            </p>
            <Alert type="error">{error?.message}</Alert>
            <Button className="w-full" onClick={pay} loading={busy === "pay"}>{freeLabel}</Button>
          </div>
        ) : (
          <div className="space-y-4">
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                getQuote(selected, coupon.trim());
              }}
            >
              <div className="flex-1">
                <Field label="Coupon code (optional)">
                  <Input value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} maxLength={30} />
                </Field>
              </div>
              <Button type="submit" variant="secondary" loading={busy === "quote"} disabled={!coupon.trim()}>Apply</Button>
            </form>

            <Alert type="error">{error?.message}</Alert>

            {a ? (
              <dl className="space-y-2 rounded-lg bg-slate-50 p-4 text-sm">
                <div className="flex justify-between"><dt className="text-slate-600">Plan price</dt><dd>{rupees(a.base)}</dd></div>
                {a.planDiscount > 0 && <div className="flex justify-between text-emerald-700"><dt>Plan discount</dt><dd>− {rupees(a.planDiscount)}</dd></div>}
                {a.coupon > 0 && <div className="flex justify-between text-emerald-700"><dt>Coupon {quote.couponApplied}</dt><dd>− {rupees(a.coupon)}</dd></div>}
                {quote.gstEnabled && <div className="flex justify-between"><dt className="text-slate-600">GST ({a.gstRate}%)</dt><dd>{rupees(a.gst)}</dd></div>}
                <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold"><dt>Total</dt><dd>{rupees(a.total)}</dd></div>
              </dl>
            ) : (
              busy === "quote" && <Loading />
            )}

            <Button className="w-full" onClick={pay} loading={busy === "pay" || busy === "verify"} disabled={!a}>
              {busy === "verify" ? "Confirming payment…" : a ? `Pay ${rupees(a.total)}` : "Pay"}
            </Button>
          </div>
        )}
      </Modal>
    </>
  );
}
