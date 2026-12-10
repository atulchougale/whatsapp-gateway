const dns = require("dns").promises;
const http = require("http");
const https = require("https");
const net = require("net");
const env = require("../config/env");

/*
 Outgoing HTTP for user-supplied webhook URLs, protected against SSRF:
 - http(s) only, no credentials in the URL, standard ports only;
 - the host is resolved once and EVERY address must be public (no
   localhost, private, link-local / cloud-metadata, CGNAT, multicast,
   reserved, IPv4-mapped tricks);
 - the connection is pinned to that checked address (no DNS rebinding);
 - redirects are not followed; short timeout; response body ignored.
*/
const blocked = new net.BlockList();
for (const [ip, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
]) blocked.addSubnet(ip, bits, "ipv4");
for (const [ip, bits] of [
  ["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96],
  ["2001:db8::", 32], ["2001::", 23], ["100::", 64],
]) blocked.addSubnet(ip, bits, "ipv6");

const ALLOWED_PORTS = new Set(["", "80", "443", "8080", "8443"]);

function allowPrivate() {
  return env.WEBHOOK_ALLOW_PRIVATE === "true" && !env.isProd;
}

function isPublicAddress(address) {
  const family = net.isIP(address);
  if (!family) return false;

  if (family === 6) {
    // IPv4-mapped / compatible forms: check the embedded IPv4 address.
    const mapped = address.toLowerCase().match(/^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicAddress(mapped[1]);
    if (/^::ffff:/i.test(address)) return false;
    return !blocked.check(address, "ipv6");
  }
  return !blocked.check(address, "ipv4");
}

class UnsafeUrlError extends Error {}

function parseUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError("Invalid URL.");
  }

  if (!["https:", "http:"].includes(url.protocol)) throw new UnsafeUrlError("Only http(s) URLs are allowed.");
  if (env.isProd && url.protocol !== "https:") throw new UnsafeUrlError("Webhook URLs must use https.");
  if (url.username || url.password) throw new UnsafeUrlError("URLs with credentials are not allowed.");
  if (!ALLOWED_PORTS.has(url.port)) throw new UnsafeUrlError("Only ports 80, 443, 8080 and 8443 are allowed.");
  if (raw.length > 500) throw new UnsafeUrlError("URL is too long.");

  return url;
}

// Resolves the host and returns one checked address.
async function resolveSafe(url) {
  const host = url.hostname.replace(/^\[|\]$/g, "");

  if (!allowPrivate() && /^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i.test(host)) {
    throw new UnsafeUrlError("This host is not allowed.");
  }

  let records;
  if (net.isIP(host)) {
    records = [{ address: host, family: net.isIP(host) }];
  } else {
    try {
      records = await dns.lookup(host, { all: true, verbatim: true });
    } catch {
      throw new UnsafeUrlError("The host name could not be resolved.");
    }
  }

  if (!records.length) throw new UnsafeUrlError("The host name could not be resolved.");
  if (!allowPrivate() && records.some((r) => !isPublicAddress(r.address))) {
    throw new UnsafeUrlError("The URL points to a private or reserved network address.");
  }

  return records[0];
}

async function validateUrl(raw) {
  const url = parseUrl(raw);
  await resolveSafe(url);
  return url.toString();
}

// POSTs JSON; resolves { status } (no redirects followed) or throws.
async function postJson(raw, body, headers = {}) {
  const url = parseUrl(raw);
  const target = await resolveSafe(url);
  const lib = url.protocol === "https:" ? https : http;

  return new Promise((resolve, reject) => {
    const req = lib.request(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          "User-Agent": `${env.APP_NAME}-Webhooks/1.0`,
          ...headers,
        },
        lookup: (hostname, options, cb) => {
          if (options && options.all) return cb(null, [{ address: target.address, family: target.family }]);
          return cb(null, target.address, target.family);
        },
        timeout: env.WEBHOOK_TIMEOUT_MS,
      },
      (res) => {
        let size = 0;
        res.on("data", (c) => {
          size += c.length;
          if (size > 64 * 1024) res.destroy();
        });
        res.on("end", () => resolve({ status: res.statusCode }));
        res.on("error", () => resolve({ status: res.statusCode }));
      },
    );

    req.on("timeout", () => req.destroy(new Error(`Timed out after ${env.WEBHOOK_TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(body);
  });
}

module.exports = { postJson, validateUrl, isPublicAddress, UnsafeUrlError };
