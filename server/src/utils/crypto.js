const crypto = require("crypto");
const env = require("../config/env");

const KEY = Buffer.from(env.ENCRYPTION_KEY, "hex");

/*
 AES-256-GCM. Output: "v1:<iv b64>:<tag b64>:<ciphertext b64>".
 Used for secrets that must be read back (TOTP secrets, WhatsApp
 credentials, webhook secrets). Passwords and tokens are hashed instead.
*/
function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const data = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${data.toString("base64")}`;
}

function decrypt(payload) {
  const [version, ivB64, tagB64, dataB64] = String(payload).split(":");

  if (version !== "v1") {
    throw new Error("Unsupported ciphertext version.");
  }

  const decipher = crypto.createDecipheriv("aes-256-gcm", KEY, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));

  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function hmac(secret, value) {
  return crypto.createHmac("sha256", secret).update(String(value)).digest("hex");
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));

  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

module.exports = { encrypt, decrypt, sha256, hmac, randomToken, safeEqual };
