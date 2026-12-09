const bcrypt = require("bcryptjs");

const COST = 12;

// A real hash of a random value: compared against when the user does not
// exist, so login takes the same time either way (no user enumeration).
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing", COST);

async function hashPassword(plain) {
  return bcrypt.hash(plain, COST);
}

async function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash || DUMMY_HASH);
}

module.exports = { hashPassword, verifyPassword, DUMMY_HASH };
