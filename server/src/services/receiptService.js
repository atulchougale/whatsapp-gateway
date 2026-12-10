const PDFDocument = require("pdfkit");
const env = require("../config/env");

const rupees = (paise) => `Rs. ${(paise / 100).toFixed(2)}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "-");

/*
 Streams a receipt PDF for a paid payment.
 "Tax Invoice" only when GST was charged and a GSTIN is set; otherwise a
 plain "Payment Receipt" (no GST registration yet).
*/
function streamReceipt(res, { payment, user, subscription, settings }) {
  const isTaxInvoice = payment.amounts.gst > 0 && !!settings.gstin;
  const title = isTaxInvoice ? "TAX INVOICE" : "PAYMENT RECEIPT";
  const business = settings.businessName || env.APP_NAME;

  const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `${title} ${payment.receiptNumber}`, Author: business } });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${payment.receiptNumber}.pdf"`);
  doc.pipe(res);

  doc.fontSize(20).text(business, { continued: false });
  if (settings.businessAddress) doc.fontSize(9).fillColor("#555").text(settings.businessAddress);
  if (isTaxInvoice) doc.fontSize(9).text(`GSTIN: ${settings.gstin}`);
  if (settings.supportEmail || settings.supportPhone) {
    doc.fontSize(9).text([settings.supportEmail, settings.supportPhone].filter(Boolean).join("  |  "));
  }

  doc.moveDown(1.2).fillColor("#000").fontSize(14).text(title);
  doc.fontSize(10)
    .text(`Receipt No: ${payment.receiptNumber}`)
    .text(`Date: ${fmtDate(payment.paidAt)}`)
    .text(`Payment ID: ${payment.razorpayPaymentId || "-"}`);

  doc.moveDown().fontSize(11).text("Billed To", { underline: true });
  doc.fontSize(10).text(user.name).text(`+${user.mobile}`).text(user.email);

  doc.moveDown().fontSize(11).text("Plan", { underline: true });
  doc.fontSize(10).text(`${payment.planSnapshot.name} (${payment.planSnapshot.durationDays} days)`);
  if (subscription) doc.text(`Validity: ${fmtDate(subscription.startAt)} to ${fmtDate(subscription.endAt)}`);

  const a = payment.amounts;
  const rows = [
    ["Plan price", rupees(a.base)],
    ...(a.planDiscount ? [["Plan discount", `- ${rupees(a.planDiscount)}`]] : []),
    ...(a.coupon ? [[`Coupon (${payment.couponCode})`, `- ${rupees(a.coupon)}`]] : []),
    ["Taxable amount", rupees(a.taxable)],
    ...(a.gst ? [[`GST @ ${a.gstRate}%`, rupees(a.gst)]] : []),
    ["Total paid", rupees(a.total)],
  ];

  doc.moveDown();
  const x1 = 50;
  const x2 = 400;
  for (const [label, value] of rows) {
    const y = doc.y;
    const bold = label === "Total paid";
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").text(label, x1, y).text(value, x2, y, { width: 145, align: "right" });
    doc.moveDown(0.4);
  }

  doc.font("Helvetica").moveDown(2).fontSize(8).fillColor("#777").text(
    isTaxInvoice ? "This is a computer generated invoice." : "This is a computer generated receipt. GST not applicable.",
    x1,
  );

  doc.end();
}

module.exports = { streamReceipt };
