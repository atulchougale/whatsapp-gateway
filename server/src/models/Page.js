const mongoose = require("mongoose");

const PAGE_SLUGS = ["terms", "privacy", "refund", "contact"];

/*
 Legal / info pages edited by the admin. Content is plain text or
 Markdown; the client must render it as text (never as raw HTML).
*/
const pageSchema = new mongoose.Schema(
  {
    slug: { type: String, enum: PAGE_SLUGS, required: true, unique: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    content: { type: String, default: "", maxlength: 50000 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Page", pageSchema);
module.exports.PAGE_SLUGS = PAGE_SLUGS;
