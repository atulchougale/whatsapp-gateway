/*
 Publishes the legal pages from docs/legal/<slug>.txt:
   first line        = title
   text before "1."  = intro
   "N. Heading" line = starts a section; the lines after it are its text
 {{tokens}} are filled from Settings when a page is shown.

 Pages that already have sections (edited in the admin panel) are kept
 unless --force is given. Edit pages later in Admin → Legal pages.

   npm run seed:pages
   npm run seed:pages -- --force
*/
const fs = require("fs");
const path = require("path");
const env = require("../src/config/env");
const { connectDB, disconnectDB } = require("../src/config/db");
const Page = require("../src/models/Page");

const DIR = path.join(__dirname, "..", "..", "docs", "legal");
const force = process.argv.includes("--force");
const HEADING = /^\d+\.\s+(.+)$/;

function parse(raw) {
  const [title, ...lines] = raw.replace(/\r\n/g, "\n").split("\n");
  const intro = [];
  const sections = [];
  for (const line of lines) {
    const m = line.match(HEADING);
    if (m) sections.push({ heading: m[1].trim(), body: [] });
    else (sections.length ? sections[sections.length - 1].body : intro).push(line);
  }
  return {
    title: title.trim(),
    content: intro.join("\n").trim(),
    sections: sections.map((s) => ({ heading: s.heading, body: s.body.join("\n").trim() })),
  };
}

async function main() {
  const pages = Page.PAGE_SLUGS.map((slug) => ({ slug, ...parse(fs.readFileSync(path.join(DIR, `${slug}.txt`), "utf8")) }));

  const empty = pages.flatMap((p) => p.sections.filter((s) => !s.body).map((s) => `${p.slug}: "${s.heading}"`));
  if (empty.length) {
    console.error(`These sections have no text:\n  ${empty.join("\n  ")}`);
    process.exitCode = 1;
    return;
  }

  await connectDB(env.mongoUri);
  try {
    for (const p of pages) {
      const existing = await Page.findOne({ slug: p.slug });
      if (!force && existing?.sections?.length) {
        console.log(`skip    ${p.slug} (already has ${existing.sections.length} sections; use --force to replace)`);
        continue;
      }
      await Page.findOneAndUpdate(
        { slug: p.slug },
        { $set: { title: p.title, content: p.content, sections: p.sections } },
        { upsert: true, runValidators: true },
      );
      console.log(`publish ${p.slug} (${p.sections.length} sections)`);
    }
  } finally {
    await disconnectDB();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
