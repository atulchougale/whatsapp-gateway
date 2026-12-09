const { authenticator } = require("otplib");
const QRCode = require("qrcode");
const env = require("../config/env");
const { encrypt, decrypt } = require("../utils/crypto");

// Accept the previous/next 30 s code too, for small clock differences.
authenticator.options = { window: 1, step: 30 };

function generateSecret() {
  return authenticator.generateSecret(20);
}

async function buildEnrollment(accountLabel, secret) {
  const otpauthUrl = authenticator.keyuri(accountLabel, `${env.APP_NAME} Admin`, secret);
  const qrDataUrl = await QRCode.toDataURL(otpauthUrl);

  return { secret, otpauthUrl, qrDataUrl };
}

/*
 Returns the accepted time step, or null when the code is wrong or was
 already used (step <= lastStep).
*/
function verifyCode(encSecret, code, lastStep = 0) {
  const secret = decrypt(encSecret);
  const delta = authenticator.checkDelta(String(code), secret);

  if (delta === null) {
    return null;
  }

  const step = Math.floor(Date.now() / 1000 / 30) + delta;

  return step > lastStep ? step : null;
}

module.exports = { generateSecret, buildEnrollment, verifyCode, encrypt };
