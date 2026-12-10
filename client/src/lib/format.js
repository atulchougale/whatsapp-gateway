const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

export const rupees = (n) => inr.format(Number(n || 0));
export const paise = (p) => inr.format(Number(p || 0) / 100);

export function date(d) {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function dateTime(d) {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function maskMobile(m) {
  if (!m) return "";
  const s = String(m);
  return s.length > 6 ? `+${s.slice(0, 2)} ${s.slice(2, 4)}••••${s.slice(-3)}` : s;
}

export function prettyMobile(m) {
  if (!m) return "";
  const s = String(m);
  return s.startsWith("91") && s.length === 12 ? `+91 ${s.slice(2, 7)} ${s.slice(7)}` : `+${s}`;
}

export const DURATION_LABEL = {
  trial: "Trial",
  monthly: "1 month",
  quarterly: "3 months",
  half_yearly: "6 months",
  yearly: "1 year",
  two_years: "2 years",
};
