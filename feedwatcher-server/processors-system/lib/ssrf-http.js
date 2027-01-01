// Shared SSRF-safe HTTP client for processors and URL previews.
// Plain CommonJS so bundled processors can require it directly; this file is
// not a processor itself (the processor scan only looks at top-level .js files).
const dns = require("dns");
const http = require("http");
const https = require("https");
const net = require("net");

const axiosModule = require("axios");
const axios = axiosModule.get ? axiosModule : axiosModule.default;

const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_MAX_CONTENT_LENGTH = 2 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 3;
const MAX_CACHED_AGENTS = 128;
const USER_AGENT =
  "Mozilla/5.0 (compatible; FeedWatcher/1.0; +https://github.com/didierhoarau/feedwatcher)";

// Keep-alive agents keyed by validated protocol/address/family. Reusing the
// socket avoids a fresh DNS/TCP/TLS handshake per fetch while the pinned
// lookup keeps the connection bound to the address validated for that key.
const agentCache = new Map();

function getAgent(validated) {
  const key = `${validated.url.protocol}//${validated.address}:${validated.family}`;
  let agent = agentCache.get(key);
  if (agent) {
    return agent;
  }
  const Agent = validated.url.protocol === "https:" ? https.Agent : http.Agent;
  agent = new Agent({
    keepAlive: true,
    keepAliveMsecs: 1000,
    maxSockets: 8,
    maxFreeSockets: 2,
    timeout: 30000,
    lookup: createPinnedLookup(validated.address, validated.family),
  });
  if (agentCache.size >= MAX_CACHED_AGENTS) {
    const oldestKey = agentCache.keys().next().value;
    const oldestAgent = agentCache.get(oldestKey);
    agentCache.delete(oldestKey);
    oldestAgent.destroy();
  }
  agentCache.set(key, agent);
  return agent;
}

function closeAgents() {
  for (const agent of agentCache.values()) {
    agent.destroy();
  }
  agentCache.clear();
}

const blockedIPv4 = new net.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["192.88.99.0", 24],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
]) {
  blockedIPv4.addSubnet(network, prefix, "ipv4");
}

const blockedIPv6 = new net.BlockList();
for (const [network, prefix] of [
  // ::, ::1 and IPv4-compatible forms such as ::127.0.0.1
  ["::", 96],
  // IPv4-mapped (::ffff:a.b.c.d) is validated via ipv4FromMapped() first;
  // this range blocks the SIIT IPv4-translated form ::ffff:0:a.b.c.d.
  ["::ffff:0:0:0", 96],
  // NAT64 well-known and local-use prefixes
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  // 6to4
  ["2002::", 16],
  // Documentation, benchmarking, ORCHID and discard-only ranges
  ["2001:db8::", 32],
  ["2001:2::", 48],
  ["2001:10::", 28],
  ["2001:20::", 28],
  ["100::", 64],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
]) {
  blockedIPv6.addSubnet(network, prefix, "ipv6");
}

function normalizeHeaders(headers) {
  const normalized = {};
  const source =
    headers && typeof headers.toJSON === "function"
      ? headers.toJSON()
      : headers && typeof headers === "object"
        ? headers
        : {};
  for (const [key, value] of Object.entries(source)) {
    normalized[String(key).toLowerCase()] = value;
  }
  return normalized;
}

let allowPrivateNetwork = false;

class SsrfHttpError extends Error {
  constructor(message, statusCode = 400, details = {}) {
    super(message);
    this.name = "SsrfHttpError";
    this.statusCode = statusCode;
    if (details.response) {
      this.response = details.response;
    }
    if (details.cause) {
      this.cause = details.cause;
    }
    if (details.code) {
      this.code = details.code;
    }
  }
}

function configure(options) {
  allowPrivateNetwork = !!(options && options.allowPrivateNetwork === true);
}

// Per-call override: `false` forces public-only even when the module-global
// flag allows private networks, `true` allows them for this call only, and an
// absent value keeps the module-global default.
function isPrivateNetworkAllowed(options) {
  if (options && options.allowPrivateNetwork === false) {
    return false;
  }
  if (options && options.allowPrivateNetwork === true) {
    return true;
  }
  return allowPrivateNetwork;
}

// Normalizes the per-call trusted origins to exact `URL.origin` values
// (scheme + host + port). Invalid entries are ignored.
function trustedOriginSet(trustedOrigins) {
  const origins = new Set();
  if (!Array.isArray(trustedOrigins)) {
    return origins;
  }
  for (const candidate of trustedOrigins) {
    try {
      origins.add(new URL(String(candidate)).origin);
    } catch {
      // Ignore malformed trusted origins.
    }
  }
  return origins;
}

function safeOrigin(urlRaw) {
  try {
    return new URL(String(urlRaw)).origin;
  } catch {
    return null;
  }
}

function ipv4FromMapped(ip) {
  // ::ffff:a.b.c.d
  const lower = ip.toLowerCase();
  if (!lower.startsWith("::ffff:")) {
    return null;
  }
  const rest = lower.slice("::ffff:".length);
  if (rest.includes(".")) {
    return net.isIP(rest) === 4 ? rest : null;
  }
  const match = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(rest);
  if (!match) {
    return null;
  }
  const high = parseInt(match[1], 16);
  const low = parseInt(match[2], 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

function isPrivateAddress(ip) {
  if (!ip || typeof ip !== "string") {
    return true;
  }
  const version = net.isIP(ip);
  if (version === 4) {
    return blockedIPv4.check(ip, "ipv4");
  }
  if (version === 6) {
    const mapped = ipv4FromMapped(ip);
    if (mapped) {
      return blockedIPv4.check(mapped, "ipv4");
    }
    return blockedIPv6.check(ip, "ipv6");
  }
  return true;
}

// Resolves a URL and returns the validated address to pin for the connection.
// A private/reserved address is accepted only for a URL whose exact origin is
// listed in `options.trustedOrigins`; DNS is still resolved and pinned.
async function validateUrl(urlRaw, options = {}) {
  let url;
  try {
    url = new URL(String(urlRaw));
  } catch {
    throw new SsrfHttpError("Invalid URL", 400);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SsrfHttpError("Invalid URL", 400);
  }
  if (url.username || url.password) {
    throw new SsrfHttpError("Invalid URL", 400);
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (!hostname || hostname.includes("%")) {
    throw new SsrfHttpError("Invalid URL", 400);
  }
  const trusted = trustedOriginSet(options.trustedOrigins).has(url.origin);
  const privateAllowed = isPrivateNetworkAllowed(options);
  if (net.isIP(hostname)) {
    if (!privateAllowed && !trusted && isPrivateAddress(hostname)) {
      throw new SsrfHttpError("URL not allowed", 400);
    }
    return { url, address: hostname, family: net.isIP(hostname) };
  }
  let addresses;
  try {
    addresses = await dns.promises.lookup(hostname, { all: true });
  } catch {
    throw new SsrfHttpError("Unable to resolve hostname", 502);
  }
  if (!addresses || addresses.length === 0) {
    throw new SsrfHttpError("Unable to resolve hostname", 502);
  }
  if (!privateAllowed && !trusted) {
    for (const address of addresses) {
      if (isPrivateAddress(address.address)) {
        throw new SsrfHttpError("URL not allowed", 400);
      }
    }
  }
  const pinned = addresses.find((item) => item.family === 4) || addresses[0];
  return { url, address: pinned.address, family: pinned.family };
}

// Agent lookup that ignores DNS and always returns the address validated for
// this request, so a second resolution cannot swap in a private target.
function createPinnedLookup(address, family) {
  return (hostname, options, callback) => {
    if (typeof options === "function") {
      callback = options;
      options = {};
    }
    if (options && options.all) {
      callback(null, [{ address, family }]);
    } else {
      callback(null, address, family);
    }
  };
}

async function fetchText(urlRaw, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const maxContentLength =
    options.maxContentLength || DEFAULT_MAX_CONTENT_LENGTH;
  const maxRedirects =
    options.maxRedirects === undefined
      ? DEFAULT_MAX_REDIRECTS
      : options.maxRedirects;
  const allowedContentTypes = options.allowedContentTypes;
  const signal = options.signal;
  const trustedOrigins = options.trustedOrigins;
  const allowPrivateNetworkOverride = options.allowPrivateNetwork;
  const headers = Object.assign(
    { "User-Agent": USER_AGENT },
    options.headers || {},
  );
  // A trusted fetch keeps private-network access scoped to the initial origin
  // and must not follow a redirect to any other origin.
  const trustedFetch = trustedOriginSet(trustedOrigins).has(
    safeOrigin(urlRaw),
  );
  let currentUrl = String(urlRaw);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validated = await validateUrl(currentUrl, {
      trustedOrigins,
      allowPrivateNetwork: allowPrivateNetworkOverride,
    });
    const isHttps = validated.url.protocol === "https:";
    const agent = getAgent(validated);
    let response;
    try {
      response = await axios.get(validated.url.toString(), {
        timeout: timeoutMs,
        maxRedirects: 0,
        responseType: "text",
        maxContentLength,
        validateStatus: () => true,
        proxy: false,
        httpAgent: isHttps ? undefined : agent,
        httpsAgent: isHttps ? agent : undefined,
        headers,
        signal,
      });
    } catch (err) {
      if (err && err.code === "ERR_FR_MAX_CONTENT_LENGTH_EXCEEDED") {
        throw new SsrfHttpError("Response too large", 413);
      }
      throw new SsrfHttpError("Failed to fetch URL", 502, {
        cause: err,
        code: err && err.code,
      });
    }
    if (response.status === 304) {
      return {
        status: 304,
        headers: response.headers,
        data: response.data || "",
      };
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers && response.headers.location;
      if (!location) {
        throw new SsrfHttpError("Failed to fetch URL", 502);
      }
      const nextUrl = new URL(String(location), validated.url);
      if (trustedFetch && nextUrl.origin !== safeOrigin(urlRaw)) {
        throw new SsrfHttpError("URL not allowed", 400);
      }
      currentUrl = nextUrl.toString();
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      throw new SsrfHttpError(
        `Failed to fetch URL (HTTP ${response.status})`,
        502,
        {
          response: {
            status: response.status,
            headers: normalizeHeaders(response.headers),
          },
        },
      );
    }
    if (Array.isArray(allowedContentTypes)) {
      const contentType = String(
        (response.headers && response.headers["content-type"]) || "",
      )
        .split(";")[0]
        .trim()
        .toLowerCase();
      if (!allowedContentTypes.includes(contentType)) {
        throw new SsrfHttpError("Unsupported content type", 415);
      }
    }
    return {
      status: response.status,
      headers: response.headers,
      data: response.data,
    };
  }
  throw new SsrfHttpError("Too many redirects", 502);
}

module.exports = {
  SsrfHttpError,
  configure,
  createPinnedLookup,
  isPrivateAddress,
  validateUrl,
  fetchText,
  closeAgents,
};
