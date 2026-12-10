const PDFDocument = require("pdfkit");
const env = require("../config/env");

/*
 Receipt / tax invoice PDF for a paid payment.
 "Tax Invoice" only when GST was charged and a GSTIN is set; otherwise a
 "Payment Receipt" (no GST registration yet).

 The built-in PDF fonts have no ₹ glyph, so amounts use "Rs.", the usual
 form on Indian invoices.
*/

const BRAND = "#0f766e";
const BRAND_LIGHT = "#f0fdfa";
const INK = "#0f172a";
const MUTED = "#64748b";
const LINE = "#e2e8f0";

const money = (paise) =>
  (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rs = (paise) => `Rs. ${money(paise)}`;
// 918600809017 -> +91 86008 09017
const phone = (m) => (/^91\d{10}$/.test(m) ? `+91 ${m.slice(2, 7)} ${m.slice(7)}` : `+${m}`);
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "-");

// Indian numbering in words: 269730 paise -> "Two Thousand Six Hundred Ninety-Seven Rupees and Thirty Paise Only"
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function twoDigits(n) {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "");
}

function threeDigits(n) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", r ? twoDigits(r) : ""].filter(Boolean).join(" ");
}

function numberToWords(n) {
  if (n === 0) return "Zero";
  const parts = [];
  for (const [size, name] of [[10000000, "Crore"], [100000, "Lakh"], [1000, "Thousand"]]) {
    const q = Math.floor(n / size);
    if (q) parts.push(`${numberToWords(q)} ${name}`);
    n %= size;
  }
  if (n) parts.push(threeDigits(n));
  return parts.join(" ");
}

function amountInWords(paise) {
  const r = Math.floor(paise / 100);
  const p = paise % 100;
  return `${numberToWords(r)} Rupee${r === 1 ? "" : "s"}${p ? ` and ${twoDigits(p)} Paise` : ""} Only`;
}

function streamReceipt(res, { payment, user, subscription, settings }) {
  const a = payment.amounts;
  const isTaxInvoice = a.gst > 0 && !!settings.gstin;
  const title = isTaxInvoice ? "TAX INVOICE" : "PAYMENT RECEIPT";
  const brand = settings.brandName || env.APP_NAME;
  const business = settings.businessName || brand;

  const doc = new PDFDocument({ size: "A4", margin: 0, info: { Title: `${title} ${payment.receiptNumber}`, Author: business } });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${payment.receiptNumber}.pdf"`);
  doc.pipe(res);

  const W = doc.page.width;
  const M = 48;
  const CW = W - M * 2;
  const text = (str, x, y, o = {}) => {
    doc.font(o.bold ? "Helvetica-Bold" : "Helvetica").fontSize(o.size || 9.5).fillColor(o.color || INK);
    doc.text(str, x, y, { width: o.width, align: o.align || "left", lineGap: 1.5 });
    return doc.y;
  };

  /* ── Header band ── */
  doc.rect(0, 0, W, 112).fill(BRAND);
  text(brand, M, 34, { size: 22, bold: true, color: "#ffffff", width: CW / 2 });
  if (business !== brand) text(business, M, 64, { size: 9.5, color: "#ccfbf1", width: CW / 2 });
  text(title, M + CW / 2, 34, { size: 18, bold: true, color: "#ffffff", width: CW / 2, align: "right" });
  text(`No. ${payment.receiptNumber}`, M + CW / 2, 60, { size: 10, color: "#ccfbf1", width: CW / 2, align: "right" });
  text(`Date: ${fmtDate(payment.paidAt)}`, M + CW / 2, 75, { size: 10, color: "#ccfbf1", width: CW / 2, align: "right" });

  /* ── From / Billed to / Payment ── */
  let y = 140;
  const col = CW / 3;
  const block = (x, label, lines) => {
    text(label.toUpperCase(), x, y, { size: 8, bold: true, color: MUTED, width: col - 12 });
    let yy = y + 14;
    lines.filter(Boolean).forEach((l, i) => {
      yy = text(l, x, yy, { size: i === 0 ? 10.5 : 9, bold: i === 0, color: i === 0 ? INK : MUTED, width: col - 12 }) + 1;
    });
    return yy;
  };
  const yFrom = block(M, "From", [
    business,
    settings.businessAddress,
    isTaxInvoice ? `GSTIN: ${settings.gstin}` : null,
    settings.supportEmail,
    settings.supportPhone,
  ]);
  const yTo = block(M + col, "Billed to", [user.name, phone(user.mobile), user.email]);
  const yPay = block(M + col * 2, "Payment", [
    "Paid",
    `Paid on ${fmtDate(payment.paidAt)}`,
    payment.provider === "razorpay" ? "Via Razorpay" : "Free activation",
    payment.razorpayPaymentId ? `Payment ID: ${payment.razorpayPaymentId}` : null,
    payment.razorpayOrderId ? `Order ID: ${payment.razorpayOrderId}` : null,
  ]);

  // PAID stamp next to the payment block
  doc.roundedRect(M + col * 3 - 58, y - 4, 52, 18, 9).fill("#dcfce7");
  text("PAID", M + col * 3 - 58, y + 1, { size: 8.5, bold: true, color: "#15803d", width: 52, align: "center" });

  /* ── Items table ── */
  y = Math.max(yFrom, yTo, yPay) + 24;
  const cDesc = M + 12;
  const cPeriod = M + CW * 0.52;
  const cAmt = M + CW * 0.78;
  const wAmt = CW * 0.22 - 12;

  doc.rect(M, y, CW, 24).fill(BRAND_LIGHT);
  text("DESCRIPTION", cDesc, y + 8, { size: 8, bold: true, color: BRAND });
  text("PERIOD", cPeriod, y + 8, { size: 8, bold: true, color: BRAND });
  text("AMOUNT", cAmt, y + 8, { size: 8, bold: true, color: BRAND, width: wAmt, align: "right" });
  y += 34;

  const plan = payment.planSnapshot || {};
  const yDesc = text(`${plan.name} plan`, cDesc, y, { size: 10.5, bold: true, width: cPeriod - cDesc - 10 });
  const yDesc2 = text(`Prepaid ${plan.durationDays}-day plan · WhatsApp messaging API`, cDesc, yDesc + 1, { size: 8.5, color: MUTED, width: cPeriod - cDesc - 10 });
  text(subscription ? `${fmtDate(subscription.startAt)} –\n${fmtDate(subscription.endAt)}` : `${plan.durationDays} days`, cPeriod, y, { size: 9.5, width: cAmt - cPeriod - 10 });
  text(rs(a.base), cAmt, y, { size: 10.5, width: wAmt, align: "right" });
  y = Math.max(yDesc2, y + 26) + 12;
  doc.moveTo(M, y).lineTo(M + CW, y).lineWidth(0.8).strokeColor(LINE).stroke();

  /* ── Totals ── */
  y += 14;
  const tX = M + CW * 0.5;
  const tW = CW * 0.5;
  const rows = [
    ["Plan price", rs(a.base)],
    ...(a.planDiscount ? [["Plan discount", `- ${rs(a.planDiscount)}`]] : []),
    ...(a.coupon ? [[`Coupon ${payment.couponCode || ""}`.trim(), `- ${rs(a.coupon)}`]] : []),
    [isTaxInvoice ? "Taxable value" : "Subtotal", rs(a.taxable)],
    ...(a.gst ? [[`GST @ ${a.gstRate}%`, rs(a.gst)]] : []),
  ];
  for (const [label, value] of rows) {
    text(label, tX + 12, y, { size: 9.5, color: MUTED, width: tW / 2 });
    text(value, tX + tW / 2, y, { size: 9.5, width: tW / 2 - 12, align: "right" });
    y += 18;
  }
  y += 4;
  doc.roundedRect(tX, y, tW, 32, 6).fill(BRAND);
  text("Total paid", tX + 12, y + 10, { size: 11, bold: true, color: "#ffffff", width: tW / 2 });
  text(rs(a.total), tX + tW / 2, y + 9, { size: 13, bold: true, color: "#ffffff", width: tW / 2 - 12, align: "right" });
  y += 44;
  text(`Amount in words: ${amountInWords(a.total)}`, tX, y, { size: 8.5, color: MUTED, width: tW, align: "right" });

  /* ── Notes ── */
  y = Math.max(y + 36, doc.y + 24);
  doc.moveTo(M, y).lineTo(M + CW, y).lineWidth(0.8).strokeColor(LINE).stroke();
  y += 14;
  text("NOTES", M, y, { size: 8, bold: true, color: MUTED });
  const notes = [
    isTaxInvoice ? null : "GST is not charged; this is a payment receipt, not a tax invoice.",
    "Prices are for a prepaid plan; it does not renew automatically.",
    "Keep this receipt for your records. Refunds follow our Refund & Cancellation Policy.",
  ].filter(Boolean);
  y = text(notes.map((n) => `•  ${n}`).join("\n"), M, y + 14, { size: 8.5, color: MUTED, width: CW });

  /* ── Footer ── */
  const fy = doc.page.height - 70;
  doc.moveTo(M, fy).lineTo(M + CW, fy).lineWidth(0.8).strokeColor(LINE).stroke();
  text("Thank you for your business!", M, fy + 14, { size: 10, bold: true, color: BRAND, width: CW, align: "center" });
  const contact = [settings.supportEmail, settings.supportPhone].filter(Boolean).join("   |   ");
  text(
    `${contact ? `Questions? ${contact}   ·   ` : ""}This is a computer-generated ${isTaxInvoice ? "invoice" : "receipt"} and needs no signature.`,
    M, fy + 30, { size: 8, color: MUTED, width: CW, align: "center" },
  );

  doc.end();
}

module.exports = { streamReceipt, amountInWords };
