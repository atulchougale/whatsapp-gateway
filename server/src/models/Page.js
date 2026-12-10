const mongoose = require("mongoose");

const PAGE_SLUGS = ["terms", "privacy", "refund", "contact"];

const MAX_SECTIONS = 100;

/*
 Legal / info pages edited by the admin: an intro (content) and numbered
 sections (one per clause), each added, edited, deleted and reordered on
 its own. Plain text; the client renders it as text, never as HTML.
 {{tokens}} are filled from Settings when the page is shown.
*/
const sectionSchema = new mongoose.Schema({
  heading: { type: String, required: true, trim: true, maxlength: 200 },
  body: { type: String, required: true, trim: true, maxlength: 10000 },
});

const pageSchema = new mongoose.Schema(
  {
    slug: { type: String, enum: PAGE_SLUGS, required: true, unique: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    content: { type: String, default: "", maxlength: 20000 },
    sections: {
      type: [sectionSchema],
      default: [],
      validate: [(v) => v.length <= MAX_SECTIONS, `At most ${MAX_SECTIONS} sections.`],
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Page", pageSchema);
module.exports.PAGE_SLUGS = PAGE_SLUGS;
module.exports.MAX_SECTIONS = MAX_SECTIONS;
