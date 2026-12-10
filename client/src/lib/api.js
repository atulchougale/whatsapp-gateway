/*
 API client.
 - The access token lives only in memory (never localStorage), so a script
   injected into the page cannot read a long-lived credential.
 - The refresh token is an httpOnly, SameSite=Strict cookie on /api/auth;
   on a 401 the client refreshes once and retries.
*/
let accessToken = null;
let refreshing = null;
let onSessionLost = () => {};

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || `Request failed (${status})`);
    this.status = status;
    this.code = body?.code;
    this.details = body?.details;
  }
}

export function setAccessToken(token) {
  accessToken = token || null;
}

export function onLogout(fn) {
  onSessionLost = fn;
}

async function raw(path, { method = "GET", body, headers = {}, auth = true, signal } = {}) {
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    method,
    signal,
    credentials: "same-origin",
    headers: {
      ...(body && !isForm ? { "Content-Type": "application/json" } : {}),
      ...(auth && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...headers,
    },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  return res;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Only a 4xx means "no valid session". Server restarts (5xx) and network
// errors are retried so users are not logged out by a blip.
async function tryRefresh() {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await sleep(1000 * 2 ** (attempt - 1));
    try {
      const res = await raw("/auth/refresh", { method: "POST", auth: false });
      if (res.ok) {
        const json = await res.json();
        setAccessToken(json.data.accessToken);
        return json.data;
      }
      if (res.status < 500) return null;
    } catch {
      /* network error: retry */
    }
  }
  return null;
}

// Single-flight refresh: parallel 401s share one refresh call.
export function refreshSession() {
  if (!refreshing) {
    refreshing = tryRefresh().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

export async function api(path, opts = {}) {
  let res = await raw(path, opts);

  if (res.status === 401 && opts.auth !== false && !opts._retried) {
    const session = await refreshSession();
    if (!session) {
      setAccessToken(null);
      onSessionLost();
      throw new ApiError(401, { message: "Your session has ended. Please log in again.", code: "SESSION_EXPIRED" });
    }
    res = await raw(path, { ...opts, _retried: true });
  }

  const type = res.headers.get("content-type") || "";
  if (!type.includes("application/json")) {
    if (!res.ok) throw new ApiError(res.status, null);
    return res;
  }

  const json = await res.json();
  if (!res.ok || json.success === false) throw new ApiError(res.status, json);
  return json;
}

// Downloads an authenticated file (e.g. receipt PDF) without exposing the token in a URL.
export async function download(path, fileName) {
  const res = await api(path);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// First error message for a form field from a VALIDATION_ERROR response.
export function fieldError(err, field) {
  return err?.details?.find((d) => d.field === field)?.message;
}
