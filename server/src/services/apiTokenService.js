const env = require("../config/env");
const ApiToken = require("../models/ApiToken");
const AppError = require("../utils/AppError");
const { sha256, randomToken } = require("../utils/crypto");

/*
 API tokens: 256 random bits, prefix "wgk_". Only the SHA-256 hash is
 stored (a high-entropy token needs no slow hash). The plain token is
 returned once, by create().
*/
const PREFIX = "wgk_";

async function create(userId, name) {
  const active = await ApiToken.countDocuments({ userId, revokedAt: null });

  if (active >= env.WA_MAX_TOKENS_PER_USER) {
    throw AppError.conflict(
      `You can have at most ${env.WA_MAX_TOKENS_PER_USER} active tokens. Delete one to create a new one.`,
      "TOKEN_LIMIT",
    );
  }

  const token = PREFIX + randomToken(32);
  const doc = await ApiToken.create({ userId, name, prefix: token.slice(0, 12), tokenHash: sha256(token) });

  return { token, doc };
}

async function findActive(token) {
  if (typeof token !== "string" || !token.startsWith(PREFIX) || token.length > 100) return null;
  return ApiToken.findOne({ tokenHash: sha256(token), revokedAt: null });
}

async function revoke(userId, tokenId) {
  return ApiToken.findOneAndUpdate({ _id: tokenId, userId, revokedAt: null }, { revokedAt: new Date() }, { returnDocument: "after" });
}

function listActive(userId) {
  return ApiToken.find({ userId, revokedAt: null }).sort({ createdAt: -1 });
}

module.exports = { create, findActive, revoke, listActive, PREFIX };
