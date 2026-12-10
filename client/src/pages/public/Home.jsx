import { useEffect } from "react";
import { Link, useLocation } from "react-router";
import PlanCard from "../../components/PlanCard";
import { Alert, Loading } from "../../components/ui";
import { useApi } from "../../lib/useApi";

const FEATURES = [
  ["Your own number", "Link the WhatsApp number you registered with by scanning a QR code. Only that number can be linked."],
  ["Simple REST API", "Send text, images and documents with one HTTP call. Messages are queued and sent for you."],
  ["Built to avoid bans", "Human-like pacing, typing indicator, warm-up limits for new numbers and checks that a number is on WhatsApp."],
  ["Webhooks", "Get notified when a message is sent, delivered or read, and when someone replies."],
  ["Private by design", "Message text and files are encrypted while queued and deleted right after sending."],
  ["Pay as you go", "Plans from one month to two years. Start with a free trial, no card needed."],
];

export default function Home() {
  const { data, error, loading } = useApi("/plans");
  const { hash } = useLocation();

  useEffect(() => {
    if (hash === "#pricing" && data) document.getElementById("pricing")?.scrollIntoView({ behavior: "smooth" });
  }, [hash, data]);

  const plans = data?.plans || [];
  const popular = plans.find((p) => p.durationType === "yearly")?.id;

  return (
    <>
      <section className="bg-gradient-to-b from-brand-50 to-slate-50">
        <div className="mx-auto max-w-6xl px-4 py-20 text-center">
          <h1 className="mx-auto max-w-3xl text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
            Send WhatsApp messages from your app with a simple API
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-slate-600">
            Link your own WhatsApp number, get an API token and start sending OTPs, alerts and updates in minutes.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link to="/register" className="rounded-lg bg-brand-700 px-5 py-3 font-medium text-white hover:bg-brand-800">Start free trial</Link>
            <Link to="/docs" className="rounded-lg bg-white px-5 py-3 font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">Read the API docs</Link>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-16">
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(([t, d]) => (
            <div key={t} className="rounded-xl border border-slate-200 bg-white p-5">
              <h3 className="font-semibold text-slate-900">{t}</h3>
              <p className="mt-2 text-sm text-slate-600">{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="pricing" className="mx-auto max-w-6xl scroll-mt-8 px-4 pb-20">
        <h2 className="text-center text-3xl font-bold text-slate-900">Pricing</h2>
        <p className="mt-2 text-center text-slate-600">
          {data?.demoMode
            ? "Demo: try it free. The free plan can be renewed when it ends; paid plans are coming soon."
            : "Prices exclude GST. Longer plans cost less per month."}
        </p>
        <div className="mt-10">
          {loading && <Loading />}
          {error && <Alert type="error">Could not load plans. Please try again.</Alert>}
          <div className={plans.length === 1 ? "mx-auto grid max-w-sm" : "grid gap-6 sm:grid-cols-2 lg:grid-cols-3"}>
            {plans.map((p) => (
              <PlanCard
                key={p.id}
                plan={p}
                highlight={p.id === popular}
                action={
                  <Link
                    to="/register"
                    className={`block rounded-lg px-4 py-2.5 text-center text-sm font-medium ${
                      p.id === popular ? "bg-brand-700 text-white hover:bg-brand-800" : "bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    {p.isTrial ? (data?.demoMode ? "Start free" : "Start free trial") : "Get started"}
                  </Link>
                }
              />
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
