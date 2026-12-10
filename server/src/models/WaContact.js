const mongoose = require("mongoose");

/*
 Cache of "is this number on WhatsApp?" lookups (7 days), so the same
 number is not looked up again and again (frequent lookups are a ban signal).
*/
const waContactSchema = new mongoose.Schema({
  number: { type: String, required: true, unique: true },
  exists: { type: Boolean, required: true },
  jid: String,
  checkedAt: { type: Date, default: Date.now, expires: 7 * 24 * 3600 },
});

module.exports = mongoose.model("WaContact", waContactSchema);
