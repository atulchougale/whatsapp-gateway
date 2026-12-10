const mongoose = require("mongoose");

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    mobile: { type: String, required: true, unique: true, index: true },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },

    // select:false — never loaded unless a query asks for it explicitly.
    passwordHash: { type: String, required: true, select: false },

    role: { type: String, enum: ["user", "admin"], default: "user", index: true },

    // pending: registered, mobile not verified yet.
    status: { type: String, enum: ["pending", "active", "blocked"], default: "pending", index: true },
    mobileVerified: { type: Boolean, default: false },

    // Admin second factor (Google Authenticator), AES-GCM encrypted.
    totpSecretEnc: { type: String, select: false },
    totpEnabled: { type: Boolean, default: false },
    // New secret waiting to be confirmed with a code before it replaces the old one.
    totpPendingEnc: { type: String, select: false },
    // Last accepted 30-second step: the same code cannot be used twice.
    totpLastStep: { type: Number, default: 0 },

    // Incremented on password change/reset and "logout everywhere":
    // invalidates every access token issued before.
    tokenVersion: { type: Number, default: 0 },

    failedLogins: { type: Number, default: 0 },
    lockUntil: { type: Date, default: null },

    trialUsed: { type: Boolean, default: false },
    // Demo mode: short lock so two clicks at once start only one free plan.
    demoTrialClaimAt: { type: Date, default: null },
    lastLoginAt: { type: Date },
    lastLoginIp: { type: String },
  },
  { timestamps: true },
);

userSchema.methods.isLocked = function isLocked() {
  return !!(this.lockUntil && this.lockUntil > new Date());
};

userSchema.methods.registerFailedLogin = async function registerFailedLogin() {
  this.failedLogins += 1;

  if (this.failedLogins >= MAX_FAILED_LOGINS) {
    this.lockUntil = new Date(Date.now() + LOCK_MINUTES * 60 * 1000);
    this.failedLogins = 0;
  }

  await this.save();
};

userSchema.methods.registerSuccessfulLogin = async function registerSuccessfulLogin(ip) {
  this.failedLogins = 0;
  this.lockUntil = null;
  this.lastLoginAt = new Date();
  this.lastLoginIp = ip;
  await this.save();
};

// Shape returned to the client: never includes hashes or secrets.
userSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    name: this.name,
    mobile: this.mobile,
    email: this.email,
    role: this.role,
    status: this.status,
    mobileVerified: this.mobileVerified,
    totpEnabled: this.role === "admin" ? this.totpEnabled : undefined,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model("User", userSchema);
module.exports.MAX_FAILED_LOGINS = MAX_FAILED_LOGINS;
module.exports.LOCK_MINUTES = LOCK_MINUTES;
