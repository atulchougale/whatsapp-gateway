const path = require("path");

/*
 Decides the WhatsApp media type from the file's own bytes (magic numbers),
 never from the client's Content-Type or file name alone. Anything not on
 this list (executables, scripts, archives, HTML, SVG...) is refused.
*/
const OFFICE = {
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

function sniff(buf, fileName = "") {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  const ascii = (a, b) => buf.toString("latin1", a, b);

  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { type: "image", mime: "image/jpeg", ext: ".jpg" };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { type: "image", mime: "image/png", ext: ".png" };
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { type: "image", mime: "image/webp", ext: ".webp" };
  if (ascii(0, 5) === "%PDF-") return { type: "document", mime: "application/pdf", ext: ".pdf" };
  if (ascii(4, 8) === "ftyp") return { type: "video", mime: "video/mp4", ext: ".mp4" };
  if (ascii(0, 4) === "OggS") return { type: "audio", mime: "audio/ogg; codecs=opus", ext: ".ogg" };
  if (ascii(0, 3) === "ID3" || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return { type: "audio", mime: "audio/mpeg", ext: ".mp3" };

  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    const ext = path.extname(String(fileName)).toLowerCase();
    if (OFFICE[ext]) return { type: "document", mime: OFFICE[ext], ext };
  }

  return null;
}

// Keeps a readable, harmless file name for documents.
function safeFileName(name, ext) {
  const base = path
    .basename(String(name || "file"))
    .replace(/[^\w.\- ()]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 80) || "file";
  return path.extname(base).toLowerCase() === ext ? base : `${base}${ext}`;
}

module.exports = { sniff, safeFileName };
