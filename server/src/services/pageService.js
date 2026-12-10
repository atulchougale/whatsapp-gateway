const env = require("../config/env");
const Page = require("../models/Page");

/*
 {{tokens}} usable in legal page text; filled from Settings when the page
 is shown, so business details are changed in one place.
*/
const TOKENS = {
  appName: { label: "Brand name", get: (s) => s.brandName || env.APP_NAME },
  businessName: { label: "Business name", get: (s) => s.businessName },
  businessAddress: { label: "Business address", get: (s) => s.businessAddress },
  supportEmail: { label: "Support email", get: (s) => s.supportEmail },
  supportPhone: { label: "Support phone", get: (s) => s.supportPhone },
  supportHours: { label: "Support hours", get: (s) => s.supportHours },
  jurisdiction: { label: "Courts at (city, state)", get: (s) => s.jurisdiction },
  grievanceOfficerName: { label: "Grievance officer name", get: (s) => s.grievanceOfficerName },
  grievanceOfficerEmail: { label: "Grievance officer email", get: (s) => s.grievanceOfficerEmail },
  refundWindowDays: { label: "Refund window (days)", get: (s) => (s.refundWindowDays ?? "").toString() },
};

const TOKEN_RE = /\{\{\s*([a-zA-Z]+)\s*\}\}/g;

function tokenValues(settings) {
  return Object.entries(TOKENS).map(([key, t]) => ({ key, label: t.label, value: t.get(settings) || "" }));
}

// Unknown tokens are left as typed; empty ones show "[label]" so a gap is visible.
function fill(text, settings) {
  return (text || "").replace(TOKEN_RE, (whole, key) => {
    const t = TOKENS[key];
    if (!t) return whole;
    return t.get(settings) || `[${t.label.toLowerCase()}]`;
  });
}

const DEFAULT_TITLES = {
  terms: "Terms of Service",
  privacy: "Privacy Policy",
  refund: "Refund & Cancellation Policy",
  contact: "Contact us",
};

const toAdmin = (p) => ({
  slug: p.slug,
  title: p.title,
  content: p.content,
  sections: p.sections.map((s) => ({ id: s._id.toString(), heading: s.heading, body: s.body })),
  updatedAt: p.updatedAt,
});

const toPublic = (p, settings) => ({
  slug: p.slug,
  title: fill(p.title, settings),
  content: fill(p.content, settings),
  sections: p.sections.map((s) => ({ heading: fill(s.heading, settings), body: fill(s.body, settings) })),
  updatedAt: p.updatedAt,
});

async function getOrCreate(slug) {
  return (await Page.findOne({ slug })) || new Page({ slug, title: DEFAULT_TITLES[slug], content: "", sections: [] });
}

module.exports = { TOKENS, tokenValues, fill, toAdmin, toPublic, getOrCreate, DEFAULT_TITLES };
