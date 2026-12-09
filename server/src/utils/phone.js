/*
 Phone numbers are stored as digits only, with country code
 (e.g. "918308038343"). A bare 10-digit number is taken as Indian (+91).
*/
function normalizeMobile(input) {
  let digits = String(input || "").replace(/\D/g, "");

  if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }

  if (digits.length === 10) {
    digits = `91${digits}`;
  }

  return digits;
}

function isValidMobile(digits) {
  return /^[1-9]\d{9,14}$/.test(digits);
}

// "918308038343" -> "91830****343" (for logs and admin lists)
function maskMobile(digits) {
  const s = String(digits || "");

  if (s.length < 8) {
    return "****";
  }

  return `${s.slice(0, 5)}****${s.slice(-3)}`;
}

module.exports = { normalizeMobile, isValidMobile, maskMobile };
