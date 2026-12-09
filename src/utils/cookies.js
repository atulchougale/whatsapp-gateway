/*
 --------------------------------------------------------------------------
 Cookie helpers
 --------------------------------------------------------------------------
 parseCookies("clientId=abc; theme=dark") -> { clientId: "abc", theme: "dark" }
 --------------------------------------------------------------------------
 */

const CLIENT_ID_PATTERN = /^cli_[0-9a-f-]{36}$/;

// One year: the browser keeps access to its session after it is closed.
const CLIENT_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

function parseCookies(cookieHeader = "") {
  const cookies = {};

  for (const part of cookieHeader.split(";")) {
    const pair = part.trim();
    const index = pair.indexOf("=");

    if (index <= 0) {
      continue;
    }

    try {
      cookies[decodeURIComponent(pair.slice(0, index))] = decodeURIComponent(
        pair.slice(index + 1),
      );
    } catch {
      // Ignore malformed cookie values.
    }
  }

  return cookies;
}

/*
 Returns the request's clientId cookie, or null when it is missing or not
 in the format this gateway issues.
*/
function getClientId(req) {
  const clientId = parseCookies(req.headers.cookie || "").clientId;

  return clientId && CLIENT_ID_PATTERN.test(clientId) ? clientId : null;
}

function buildClientCookie(req, clientId, maxAge = CLIENT_COOKIE_MAX_AGE) {
  const secure = req.secure ? "; Secure" : "";

  return `clientId=${clientId}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}

module.exports = {
  parseCookies,
  getClientId,
  buildClientCookie,
};
