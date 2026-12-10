import { DURATION_LABEL, rupees } from "../lib/format";
import { Badge } from "./ui";

export function planFeatures(plan) {
  const l = plan.limits || {};
  const list = [];
  if (l.messagesTotal) list.push(`${l.messagesTotal} messages in total`);
  if (l.textPerDay) list.push(`${l.textPerDay.toLocaleString("en-IN")} text messages / day`);
  list.push(l.mediaAllowed ? `Images, video, documents (${l.mediaPerDay || "∞"}/day, up to ${l.maxMediaMB} MB)` : "Text messages only");
  list.push(l.webhooksAllowed ? "Webhooks: delivery, read & incoming" : "No webhooks");
  list.push("REST API + dashboard");
  // Features written by the admin replace the generated list.
  return plan.features?.length ? [...new Set(plan.features)] : list;
}

export default function PlanCard({ plan, highlight, action }) {
  return (
    <div className={`flex flex-col rounded-2xl border bg-white p-6 shadow-sm ${highlight ? "border-brand-600 ring-2 ring-brand-600" : "border-slate-200"}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold text-slate-900">{plan.name}</h3>
          <p className="text-sm text-slate-500">{plan.isTrial ? `${plan.durationDays} days free` : DURATION_LABEL[plan.durationType] || `${plan.durationDays} days`}</p>
        </div>
        {plan.discountPercent > 0 && <Badge color="green">Save {plan.discountPercent}%</Badge>}
      </div>

      <div className="mt-5">
        {plan.isTrial ? (
          <>
            <p className="text-3xl font-bold text-slate-900">Free</p>
            {plan.renewable && <p className="text-xs text-slate-500">Renew free when it ends</p>}
          </>
        ) : (
          <>
            {plan.discountPercent > 0 && <p className="text-sm text-slate-400 line-through">{rupees(plan.originalPrice)}</p>}
            <p className="text-3xl font-bold text-slate-900">{rupees(plan.price)}</p>
            <p className="text-xs text-slate-500">+ GST if applicable</p>
          </>
        )}
      </div>

      {plan.description && <p className="mt-3 text-sm text-slate-600">{plan.description}</p>}

      <ul className="mt-5 flex-1 space-y-2 text-sm text-slate-700">
        {planFeatures(plan).map((f, i) => (
          <li key={i} className="flex gap-2">
            <span className="text-brand-600" aria-hidden="true">✓</span>
            {f}
          </li>
        ))}
      </ul>

      <div className="mt-6">{action}</div>
    </div>
  );
}
