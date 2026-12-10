const { z } = require("zod");
const { normalizeMobile, isValidMobile } = require("../utils/phone");

const mobile = z
  .string({ error: (iss) => (iss.input === undefined ? "Mobile number is required." : "Enter a valid mobile number.") })
  .max(20)
  .transform(normalizeMobile)
  .refine(isValidMobile, "Enter a valid mobile number with country code.");

const password = z
  .string({ error: (iss) => (iss.input === undefined ? "Password is required." : "Enter a valid password.") })
  .min(8, "Password must be at least 8 characters.")
  .max(72, "Password must be at most 72 characters.") // bcrypt limit
  .regex(/[A-Za-z]/, "Password must contain a letter.")
  .regex(/\d/, "Password must contain a number.");

// For login: any non-empty string (policy is checked when it is set).
const loginPassword = z.string().min(1, "Password is required.").max(72);

const otpCode = z.string().regex(/^\d{6}$/, "Enter the 6-digit code.");

const name = z.string().trim().min(2, "Name is too short.").max(80);

const email = z.string().trim().toLowerCase().max(254).pipe(z.email("Enter a valid email address."));

const objectId = z.string().regex(/^[0-9a-f]{24}$/i, "Invalid id.");

module.exports = { mobile, password, loginPassword, otpCode, name, email, objectId };
