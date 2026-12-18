import { createHash } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import {
  cp,
  mkdir,
  readFile,
  readdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { isIP } from "node:net";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { dirname, join, relative, resolve } from "node:path";
import { connect as tlsConnect } from "node:tls";
import {
  brotliDecompressSync,
  constants as zlibConstants,
  gunzipSync,
  gzipSync,
  inflateRawSync,
  inflateSync,
  zstdCompressSync,
  zstdDecompressSync,
} from "node:zlib";
import { writeJson } from "./files.mjs";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 5;
const MAX_ATTEMPTS_IN_MANIFEST = 100;
const MIN_USABLE_TEXT_LENGTH = 300;
const ZSTD_COMPRESSION_LEVEL = 9;
const WAYBACK_FALLBACK_STATUSES = new Set(["access-blocked", "transient-failure", "blocked-destination", "unusable-extraction"]);
const USABLE_CAPTURE_STATUSES = new Set(["captured-html", "captured-document", "captured-text"]);
const WAYBACK_MIN_SPACING_MS = 2_500;
const WAYBACK_RATE_LIMIT_COOLDOWN_MS = 15_000;

function isPublicWaybackCandidate(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = normalizedHost(parsed.hostname);
    if (!host || !host.includes(".") || isIP(host)) return false;
    return !host.endsWith(".localhost") && !host.endsWith(".local") && !host.endsWith(".internal");
  } catch {
    return false;
  }
}
let waybackTail = Promise.resolve();
let lastWaybackAt = 0;

function scheduleWayback(task, spacingMs = WAYBACK_MIN_SPACING_MS) {
  const run = async () => {
    const waitMs = Math.max(0, lastWaybackAt + spacingMs - Date.now());
    if (waitMs > 0) await new Promise((resolvePromise) => setTimeout(resolvePromise, waitMs));
    lastWaybackAt = Date.now();
    const result = await task();
    if (spacingMs > 0 && (result?.httpStatus === 429 || result?.httpStatus === 503)) {
      lastWaybackAt = Math.max(lastWaybackAt, Date.now() + WAYBACK_RATE_LIMIT_COOLDOWN_MS);
    }
    return result;
  };
  const next = waybackTail.then(run, run);
  waybackTail = next.then(() => {}, () => {});
  return next;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function textEncoding(contentTypeHeader, body) {
  const header = String(contentTypeHeader || "");
  const declared = header.match(/charset\s*=\s*["']?([^;"'\s]+)/iu)?.[1];
  if (declared) return declared.toLowerCase();
  const head = body.subarray(0, Math.min(body.length, 4096)).toString("latin1");
  const meta = head.match(/<meta\b[^>]*(?:charset\s*=\s*["']?([^"'\s/>]+)|content\s*=\s*["'][^"']*charset=([^"';\s]+))/iu);
  return String(meta?.[1] || meta?.[2] || "utf-8").toLowerCase();
}

function decodeTextBody(body, contentTypeHeader) {
  const encoding = textEncoding(contentTypeHeader, body);
  try {
    return { text: new TextDecoder(encoding).decode(body), encoding };
  } catch {
    return { text: new TextDecoder("utf-8").decode(body), encoding: "utf-8" };
  }
}

function decodeContentBody(body, contentEncodingHeader, maxBytes) {
  let encodings = String(contentEncodingHeader || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value && value !== "identity");
  if (!encodings.length && body.length >= 2 && body[0] === 0x1f && body[1] === 0x8b) {
    encodings = ["gzip"];
  }
  let decoded = body;
  const appliedEncodings = [];
  const decodeOne = (encoding) => {
    if (encoding === "gzip" || encoding === "x-gzip") {
      return gunzipSync(decoded, { maxOutputLength: maxBytes });
    } else if (encoding === "br") {
      return brotliDecompressSync(decoded, { maxOutputLength: maxBytes });
    } else if (encoding === "deflate") {
      try {
        return inflateSync(decoded, { maxOutputLength: maxBytes });
      } catch (error) {
        if (String(error?.code || "") === "ERR_BUFFER_TOO_LARGE") throw error;
        return inflateRawSync(decoded, { maxOutputLength: maxBytes });
      }
    } else {
      throw new Error(`unsupported content encoding: ${encoding}`);
    }
  };
  for (const encoding of encodings.reverse()) {
    decoded = decodeOne(encoding);
    appliedEncodings.push(encoding);
    if (decoded.length > maxBytes) throw new Error(`decoded response exceeds ${maxBytes} byte capture limit`);
  }
  for (let layer = 0; layer < 2 && decoded.length >= 2 && decoded[0] === 0x1f && decoded[1] === 0x8b; layer += 1) {
    decoded = decodeOne("gzip");
    appliedEncodings.push("gzip");
    if (decoded.length > maxBytes) throw new Error(`decoded response exceeds ${maxBytes} byte capture limit`);
  }
  return {
    body: decoded,
    contentEncoding: appliedEncodings.join(", "),
  };
}

function normalizedHost(value) {
  return String(value || "").toLowerCase().replace(/^www\./u, "");
}

function samePublisherHost(left, right) {
  const a = normalizedHost(left);
  const b = normalizedHost(right);
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

function privateIpv4(address) {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b, c] = parts;
  return (
    a === 0
    || a === 10
    || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && c === 0)
    || (a === 192 && b === 0 && c === 2)
    || (a === 198 && (b === 18 || b === 19))
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113)
    || a >= 224
  );
}

function expandIpv6(address) {
  let value = address.toLowerCase().split("%")[0];
  const v4Tail = value.match(/:(\d+\.\d+\.\d+\.\d+)$/u);
  if (v4Tail) {
    const octets = v4Tail[1].split(".").map(Number);
    if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    value = value.slice(0, value.length - v4Tail[1].length) + `${hi}:${lo}`;
  }
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...left, ...Array(missing).fill("0"), ...right];
  const hextets = groups.map((g) => (/^[0-9a-f]{1,4}$/u.test(g) ? Number.parseInt(g, 16) : -1));
  return hextets.some((h) => h < 0) ? null : hextets;
}

function privateIpv6(address) {
  const h = expandIpv6(address);
  if (!h) return true;
  const firstFiveZero = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0;
  if (firstFiveZero && h[5] === 0) return true; // ::, ::1, and deprecated IPv4-compatible ::/96
  if (firstFiveZero && h[5] === 0xffff) {
    return privateIpv4(`${h[6] >> 8}.${h[6] & 0xff}.${h[7] >> 8}.${h[7] & 0xff}`);
  }
  if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((h[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (h[0] === 0x0064 && h[1] === 0xff9b) return true; // 64:ff9b:: NAT64
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true; // 100::/64 discard
  if (h[0] === 0x2001 && (h[1] === 0x0db8 || h[1] === 0x0000)) return true; // documentation & Teredo
  if (h[0] === 0x2002) {
    return privateIpv4(`${h[1] >> 8}.${h[1] & 0xff}.${h[2] >> 8}.${h[2] & 0xff}`); // 6to4
  }
  return false;
}

export function isPublicAddress(address) {
  const family = isIP(address);
  if (family === 4) return !privateIpv4(address);
  if (family === 6) return !privateIpv6(address);
  return false;
}

function parsePublicHttpUrl(value) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("only public HTTP(S) evidence URLs are supported");
  if (url.username || url.password) throw new Error("evidence URLs must not contain credentials");
  const host = normalizedHost(url.hostname);
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("evidence destination is not public");
  }
  const literalHost = url.hostname.replace(/^\[|\]$/gu, "");
  const literalFamily = isIP(literalHost);
  if (literalFamily && !isPublicAddress(literalHost)) {
    throw new Error("evidence destination resolves to a non-public address");
  }
  return { url, host, literalHost, literalFamily };
}

function matchesNoProxy(host) {
  const raw = process.env.NO_PROXY || process.env.no_proxy || "";
  for (const token of raw.split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean)) {
    if (token === "*") return true;
    const clean = token.startsWith(".") ? token.slice(1) : token;
    if (host === clean || host.endsWith(`.${clean}`)) return true;
  }
  return false;
}

function resolveLoopbackProxy(url) {
  const raw = url.protocol === "https:"
    ? (process.env.HTTPS_PROXY || process.env.https_proxy || "")
    : (process.env.HTTP_PROXY || process.env.http_proxy || "");
  if (!raw.trim()) return null;
  const targetHost = normalizedHost(url.hostname);
  if (matchesNoProxy(targetHost)) return null;
  let proxy;
  try {
    proxy = new URL(raw.trim());
  } catch {
    return null;
  }
  if (proxy.protocol !== "http:") return null;
  const proxyHost = proxy.hostname.replace(/^\[|\]$/gu, "").toLowerCase();
  if (!["127.0.0.1", "::1", "localhost"].includes(proxyHost)) return null;
  return proxy;
}

async function resolvePublicHttpUrl(value, { lookupImpl = dnsLookup } = {}) {
  const { url, literalHost, literalFamily } = parsePublicHttpUrl(value);
  const addresses = literalFamily
    ? [{ address: literalHost, family: literalFamily }]
    : await lookupImpl(literalHost, { all: true, verbatim: true });
  if (!Array.isArray(addresses) || addresses.length === 0 || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error("evidence destination resolves to a non-public address");
  }
  return { url, addresses };
}

async function resolveEvidenceDestination(value, { lookupImpl = dnsLookup, allowLoopbackProxy = false } = {}) {
  const parsed = parsePublicHttpUrl(value);
  try {
    const resolved = await resolvePublicHttpUrl(value, { lookupImpl });
    return { ...resolved, proxy: null };
  } catch (error) {
    if (allowLoopbackProxy && !parsed.literalFamily && destinationFailureStatus(error) === "transient-failure") {
      const proxy = resolveLoopbackProxy(parsed.url);
      if (proxy) return { url: parsed.url, addresses: null, proxy };
    }
    throw error;
  }
}

export async function assertPublicHttpUrl(value, options = {}) {
  return (await resolvePublicHttpUrl(value, options)).url;
}

function decodeHtmlEntities(value) {
  const named = new Map([
    ["amp", "&"],
    ["lt", "<"],
    ["gt", ">"],
    ["quot", '"'],
    ["apos", "'"],
    ["nbsp", " "],
    ["ndash", "–"],
    ["mdash", "—"],
    ["hellip", "…"],
  ]);
  return String(value).replace(/&(#x[\da-f]+|#\d+|[a-z]+);/giu, (match, entity) => {
    const key = entity.toLowerCase();
    if (key.startsWith("#x")) {
      const code = Number.parseInt(key.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (key.startsWith("#")) {
      const code = Number.parseInt(key.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return named.get(key) ?? match;
  });
}

function findArticleBodies(value, out = []) {
  if (Array.isArray(value)) {
    for (const item of value) findArticleBodies(item, out);
    return out;
  }
  if (!value || typeof value !== "object") return out;
  if (typeof value.articleBody === "string") out.push(value.articleBody);
  for (const child of Object.values(value)) findArticleBodies(child, out);
  return out;
}

function jsonLdText(html) {
  const candidates = [];
  const pattern = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/giu;
  for (const match of html.matchAll(pattern)) {
    try {
      candidates.push(...findArticleBodies(JSON.parse(match[1].trim())));
    } catch {
      // Malformed publisher metadata is ignored; visible HTML is still available.
    }
  }
  return candidates.sort((a, b) => b.length - a.length)[0] || "";
}

function htmlFragmentText(value) {
  const stripped = String(value || "")
    .replace(/<!--[\s\S]*?-->/gu, " ")
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/giu, " ")
    .replace(/<(?:script|style|noscript|svg|nav|header|footer|form|aside)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript|svg|nav|header|footer|form|aside)>/giu, " ")
    .replace(/<(?:br|p|div|li|h[1-6]|section)\b[^>]*>/giu, "\n")
    .replace(/<[^>]+>/gu, " ");
  return decodeHtmlEntities(stripped)
    .replace(/[ \t\f\v]+/gu, " ")
    .replace(/ *\n */gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

function visibleHtmlText(html) {
  const candidates = [
    ...[...html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/giu)].map((match) => match[1]),
    ...[...html.matchAll(
      /<(?:div|main|section)\b[^>]*class\s*=\s*["'][^"']*(?:article-content|article-body|article__body|story-body|entry-content|post-content|m-c-font-article)[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|main|section)>/giu,
    )].map((match) => match[1]),
  ].filter(Boolean);
  const bestCandidate = candidates
    .map(htmlFragmentText)
    .sort((a, b) => b.length - a.length)[0] || "";
  if (bestCandidate.length >= MIN_USABLE_TEXT_LENGTH) return bestCandidate;
  const fullBody = htmlFragmentText(html);
  return fullBody.length > bestCandidate.length ? fullBody : bestCandidate;
}

export function extractReadableHtml(html) {
  const structured = decodeHtmlEntities(jsonLdText(html)).replace(/\s+/gu, " ").trim();
  const visible = visibleHtmlText(html);
  return structured.length >= MIN_USABLE_TEXT_LENGTH ? structured : visible;
}

function tagAttributes(tag) {
  const attributes = new Map();
  for (const match of tag.matchAll(/([:\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gu)) {
    attributes.set(match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attributes;
}

export function extractCanonicalUrl(html, finalUrl) {
  const final = new URL(finalUrl);
  for (const match of html.matchAll(/<link\b[^>]*>/giu)) {
    const attributes = tagAttributes(match[0]);
    const rel = String(attributes.get("rel") || "").toLowerCase().split(/\s+/u);
    const href = attributes.get("href");
    if (!href || !rel.includes("canonical")) continue;
    try {
      const candidate = new URL(href, final);
      if (["http:", "https:"].includes(candidate.protocol) && samePublisherHost(candidate.hostname, final.hostname)) {
        return candidate.href;
      }
    } catch {
      // Ignore malformed publisher canonical links.
    }
  }
  return "";
}

export function extractOgImageUrl(html, finalUrl) {
  const final = finalUrl ? new URL(finalUrl) : null;
  for (const match of String(html || "").matchAll(/<meta\b[^>]*>/giu)) {
    const attributes = tagAttributes(match[0]);
    const key = String(attributes.get("property") || attributes.get("name") || "").toLowerCase();
    if (key !== "og:image" && key !== "twitter:image") continue;
    const content = String(attributes.get("content") || "").trim();
    if (!content) continue;
    try {
      const resolved = final ? new URL(content, final) : new URL(content);
      if (["http:", "https:"].includes(resolved.protocol)) return resolved.href;
    } catch {}
  }
  return "";
}

function parsePublishedAtValue(value, source) {
  const raw = String(value || "").trim();
  const dateMatch = raw.match(/^(\d{4}-\d{2}-\d{2})(?:$|T)/u);
  if (!dateMatch) return null;
  if (raw === dateMatch[1]) {
    return {
      raw,
      source,
      date: dateMatch[1],
      precision: "date",
      publishedAt: Date.parse(`${dateMatch[1]}T00:00:00Z`),
    };
  }
  const publishedAt = Date.parse(raw);
  if (!Number.isFinite(publishedAt)) return null;
  return { raw, source, date: dateMatch[1], precision: "datetime", publishedAt };
}

function findPublishedDates(value, out = []) {
  if (Array.isArray(value)) {
    for (const item of value) findPublishedDates(item, out);
    return out;
  }
  if (!value || typeof value !== "object") return out;
  if (typeof value.datePublished === "string") out.push(value.datePublished);
  for (const child of Object.values(value)) findPublishedDates(child, out);
  return out;
}

export function extractPublishedAtHint(html) {
  for (const match of String(html || "").matchAll(/<meta\b[^>]*>/giu)) {
    const attributes = tagAttributes(match[0]);
    const key = String(attributes.get("property") || attributes.get("name") || "").toLowerCase();
    if (!["article:published_time", "datepublished", "pubdate", "publishdate"].includes(key)) continue;
    const parsed = parsePublishedAtValue(attributes.get("content"), `meta:${key}`);
    if (parsed) return parsed;
  }
  for (const match of String(html || "").matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/giu)) {
    try {
      for (const value of findPublishedDates(JSON.parse(match[1].trim()))) {
        const parsed = parsePublishedAtValue(value, "jsonld:datePublished");
        if (parsed) return parsed;
      }
    } catch {
      // Ignore malformed publisher metadata and continue to visible time tags.
    }
  }
  for (const match of String(html || "").matchAll(/<time\b[^>]*>/giu)) {
    const attributes = tagAttributes(match[0]);
    if (String(attributes.get("itemprop") || "").toLowerCase() !== "datepublished") continue;
    const parsed = parsePublishedAtValue(attributes.get("datetime"), "time:datePublished");
    if (parsed) return parsed;
  }
  return null;
}

async function readBoundedBody(response, maxBytes) {
  if (Buffer.isBuffer(response.body)) {
    if (response.body.length > maxBytes) throw new Error(`response exceeds ${maxBytes} byte capture limit`);
    return response.body;
  }
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maxBytes) throw new Error(`response exceeds ${maxBytes} byte capture limit`);
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error(`response exceeds ${maxBytes} byte capture limit`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function pinnedLookup(addresses) {
  return (_hostname, options, callback) => {
    const family = typeof options === "number" ? options : Number(options?.family || 0);
    const compatible = family ? addresses.filter((entry) => Number(entry.family) === family) : addresses;
    const list = compatible.length ? compatible : addresses;
    if (typeof options === "object" && options?.all) {
      callback(null, list.map(({ address, family: itemFamily }) => ({ address, family: Number(itemFamily) })));
      return;
    }
    callback(null, list[0].address, Number(list[0].family));
  };
}

const EVIDENCE_REQUEST_HEADERS = {
  "user-agent": "BorderClashEvidence/1.0 (+research archive)",
  accept: "text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.2",
  "accept-encoding": "identity",
};

function collectNodeResponse(request, { timeoutMs, maxBytes }, resolvePromise, rejectPromise) {
  request.setTimeout(timeoutMs, () => {
    request.destroy(new Error("capture timeout"));
  });
  request.on("error", rejectPromise);
  request.on("response", (response) => {
    const chunks = [];
    let total = 0;
    response.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        response.destroy(new Error(`response exceeds ${maxBytes} byte capture limit`));
        return;
      }
      chunks.push(Buffer.from(chunk));
    });
    response.on("error", rejectPromise);
    response.on("end", () => {
      const body = Buffer.concat(chunks);
      resolvePromise({
        status: Number(response.statusCode || 0),
        ok: Number(response.statusCode || 0) >= 200 && Number(response.statusCode || 0) < 300,
        headers: {
          get(name) {
            const value = response.headers[String(name).toLowerCase()];
            return Array.isArray(value) ? value.join(", ") : value == null ? null : String(value);
          },
        },
        body,
      });
    });
  });
  request.end();
}

function nativePublicRequest(url, addresses, { timeoutMs, maxBytes }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const requestImpl = url.protocol === "https:" ? httpsRequest : httpRequest;
    const request = requestImpl(url, {
      method: "GET",
      lookup: pinnedLookup(addresses),
      headers: EVIDENCE_REQUEST_HEADERS,
    });
    collectNodeResponse(request, { timeoutMs, maxBytes }, resolvePromise, rejectPromise);
  });
}

function proxiedPublicRequest(url, proxy, { timeoutMs, maxBytes }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const proxyPort = Number(proxy.port) || 80;
    if (url.protocol === "http:") {
      const request = httpRequest({
        host: proxy.hostname.replace(/^\[|\]$/gu, ""),
        port: proxyPort,
        method: "GET",
        path: url.href,
        headers: { host: url.host, ...EVIDENCE_REQUEST_HEADERS },
      });
      collectNodeResponse(request, { timeoutMs, maxBytes }, resolvePromise, rejectPromise);
      return;
    }
    const targetPort = Number(url.port) || 443;
    const authority = `${url.hostname}:${targetPort}`;
    const connectReq = httpRequest({
      host: proxy.hostname.replace(/^\[|\]$/gu, ""),
      port: proxyPort,
      method: "CONNECT",
      path: authority,
      headers: { host: authority },
    });
    connectReq.setTimeout(timeoutMs, () => connectReq.destroy(new Error("capture timeout")));
    connectReq.on("error", rejectPromise);
    connectReq.on("connect", (connectRes, socket) => {
      if (connectRes.statusCode !== 200) {
        socket.destroy();
        rejectPromise(new Error(`proxy CONNECT failed with HTTP ${connectRes.statusCode}`));
        return;
      }
      const tlsSocket = tlsConnect({ socket, servername: url.hostname });
      const request = httpsRequest({
        hostname: url.hostname,
        port: targetPort,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        agent: false,
        createConnection: () => tlsSocket,
        headers: { host: url.host, ...EVIDENCE_REQUEST_HEADERS },
      });
      collectNodeResponse(request, { timeoutMs, maxBytes }, resolvePromise, rejectPromise);
    });
    connectReq.end();
  });
}

function statusForHttp(code) {
  if ([408, 425, 429].includes(code) || code >= 500) return "transient-failure";
  if (code === 401 || code === 403 || code === 404 || code === 410 || code === 451) return "access-blocked";
  return "access-blocked";
}

function destinationFailureStatus(error) {
  const code = String(error?.code || "").toUpperCase();
  const message = String(error?.message || error || "");
  if (["EAI_AGAIN", "ENOTFOUND", "ETIMEOUT", "ECONNRESET", "ECONNREFUSED"].includes(code)) {
    return "transient-failure";
  }
  if (/\b(?:EAI_AGAIN|ENOTFOUND|DNS|lookup timed out)\b/iu.test(message)) {
    return "transient-failure";
  }
  return "blocked-destination";
}

async function fetchWaybackSnapshot(requestedUrl, options = {}) {
  const spacingMs = options.fetchImpl ? 0 : (options.waybackSpacingMs ?? WAYBACK_MIN_SPACING_MS);
  const timeoutMs = Math.min(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 12_000);
  const availUrl = new URL("https://archive.org/wayback/available");
  availUrl.searchParams.set("url", requestedUrl);
  const availFetched = await scheduleWayback(
    () => fetchEvidence(availUrl.href, { ...options, timeoutMs, maxBytes: 64 * 1024, waybackFallback: false }),
    spacingMs,
  );
  if (!Buffer.isBuffer(availFetched?.body)) return null;
  let timestamp = "";
  try {
    const closest = JSON.parse(availFetched.body.toString("utf8"))?.archived_snapshots?.closest;
    if (closest?.available && String(closest.status || "") === "200" && /^\d{14}$/u.test(String(closest.timestamp || ""))) {
      timestamp = String(closest.timestamp);
    }
  } catch {
    return null;
  }
  if (!timestamp) return null;

  const waybackUrl = `https://web.archive.org/web/${timestamp}id_/${requestedUrl}`;
  const snapshot = await scheduleWayback(
    () => fetchEvidence(waybackUrl, { ...options, waybackFallback: false }),
    spacingMs,
  );
  if (!USABLE_CAPTURE_STATUSES.has(snapshot.status)) return null;
  return {
    ...snapshot,
    requestedUrl,
    finalUrl: requestedUrl,
    captureSource: "wayback",
    waybackTimestamp: timestamp,
    waybackUrl,
  };
}

function compressOriginalText(body) {
  if (typeof zstdCompressSync === "function") {
    return {
      filename: "original.zst",
      compression: "zstd",
      data: zstdCompressSync(body, { params: { [zlibConstants.ZSTD_c_compressionLevel]: ZSTD_COMPRESSION_LEVEL } }),
    };
  }
  return { filename: "original.gz", compression: "gzip", data: gzipSync(body) };
}

export async function fetchEvidence(
  requestedUrl,
  {
    fetchImpl,
    lookupImpl = dnsLookup,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BYTES,
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    waybackFallback = false,
  } = {},
) {
  const maybeWayback = async (failure) => {
    if (!waybackFallback || !WAYBACK_FALLBACK_STATUSES.has(failure.status)) return failure;
    if (!isPublicWaybackCandidate(requestedUrl)) return failure;
    const recovered = await fetchWaybackSnapshot(requestedUrl, { fetchImpl, lookupImpl, timeoutMs, maxBytes, maxRedirects });
    return recovered || failure;
  };

  let current;
  let addresses;
  let proxy = null;
  const allowLoopbackProxy = !fetchImpl;
  try {
    ({ url: current, addresses, proxy } = await resolveEvidenceDestination(requestedUrl, { lookupImpl, allowLoopbackProxy }));
  } catch (error) {
    return maybeWayback({
      status: destinationFailureStatus(error),
      requestedUrl,
      error: String(error?.message || error),
      redirectChain: [],
    });
  }
  const redirectChain = [];
  for (let redirect = 0; redirect <= maxRedirects; redirect += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = fetchImpl
        ? await fetchImpl(current.href, {
          redirect: "manual",
          signal: controller.signal,
          headers: {
            "user-agent": "BorderClashEvidence/1.0 (+research archive)",
            accept: "text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.2",
            "accept-encoding": "identity",
          },
        })
        : proxy
          ? await proxiedPublicRequest(current, proxy, { timeoutMs, maxBytes })
          : await nativePublicRequest(current, addresses, { timeoutMs, maxBytes });
    } catch (error) {
      clearTimeout(timer);
      const message = String(error?.name === "AbortError" ? "capture timeout" : error?.message || error);
      return maybeWayback({
        status: message.includes("capture limit") ? "too-large" : "transient-failure",
        requestedUrl,
        finalUrl: current.href,
        redirectChain,
        error: message,
      });
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      clearTimeout(timer);
      const location = response.headers.get("location");
      if (!location) {
        return { status: "access-blocked", requestedUrl, finalUrl: current.href, redirectChain, error: "redirect has no location" };
      }
      if (redirect === maxRedirects) {
        return { status: "transient-failure", requestedUrl, finalUrl: current.href, redirectChain, error: "too many redirects" };
      }
      let next;
      try {
        const resolved = await resolveEvidenceDestination(new URL(location, current).href, { lookupImpl, allowLoopbackProxy });
        next = resolved.url;
        addresses = resolved.addresses;
        proxy = resolved.proxy;
      } catch (error) {
        return maybeWayback({
          status: destinationFailureStatus(error),
          requestedUrl,
          finalUrl: current.href,
          redirectChain,
          error: String(error?.message || error),
        });
      }
      redirectChain.push({ from: current.href, to: next.href, status: response.status });
      current = next;
      continue;
    }
    if (!response.ok) {
      clearTimeout(timer);
      return maybeWayback({
        status: statusForHttp(response.status),
        requestedUrl,
        finalUrl: current.href,
        redirectChain,
        httpStatus: response.status,
        error: `HTTP ${response.status}`,
      });
    }
    let body;
    try {
      body = await readBoundedBody(response, maxBytes);
    } catch (error) {
      clearTimeout(timer);
      const message = String(error?.message || error);
      return {
        status: message.includes("capture limit") ? "too-large" : "transient-failure",
        requestedUrl,
        finalUrl: current.href,
        redirectChain,
        error: message,
      };
    }
    clearTimeout(timer);
    const contentTypeHeader = String(response.headers.get("content-type") || "application/octet-stream");
    const contentType = contentTypeHeader
      .split(";")[0].trim().toLowerCase();
    const contentEncodingHeader = String(response.headers.get("content-encoding") || "");
    const result = {
      status: "unsupported-format",
      requestedUrl,
      finalUrl: current.href,
      redirectChain,
      contentType,
      contentEncoding: contentEncodingHeader,
      body,
      sha256: sha256(body),
      byteLength: body.length,
    };
    let decodedBody = body;
    if (contentType === "text/html" || contentType === "application/xhtml+xml" || contentType.startsWith("text/")) {
      try {
        const decoded = decodeContentBody(body, contentEncodingHeader, maxBytes);
        decodedBody = decoded.body;
        result.contentEncoding = decoded.contentEncoding || contentEncodingHeader;
      } catch (error) {
        const message = String(error?.message || error);
        return {
          ...result,
          status: message.includes("capture limit") || String(error?.code || "") === "ERR_BUFFER_TOO_LARGE"
            ? "too-large"
            : "unusable-extraction",
          error: message,
        };
      }
    }
    if (contentType === "text/html" || contentType === "application/xhtml+xml") {
      const decoded = decodeTextBody(decodedBody, contentTypeHeader);
      const html = decoded.text;
      const text = extractReadableHtml(html);
      const htmlResult = {
        ...result,
        status: text.length >= MIN_USABLE_TEXT_LENGTH ? "captured-html" : "unusable-extraction",
        canonicalUrl: extractCanonicalUrl(html, current.href),
        publishedAtHint: extractPublishedAtHint(html),
        ogImageUrl: extractOgImageUrl(html, current.href),
        encoding: decoded.encoding,
        text,
      };
      return htmlResult.status === "unusable-extraction" ? maybeWayback(htmlResult) : htmlResult;
    }
    if (contentType === "application/pdf") return { ...result, status: "captured-document" };
    if (contentType.startsWith("text/")) {
      const decoded = decodeTextBody(decodedBody, contentTypeHeader);
      const text = decoded.text.trim();
      return { ...result, status: text ? "captured-text" : "unusable-extraction", encoding: decoded.encoding, text };
    }
    return result;
  }
  return { status: "transient-failure", requestedUrl, redirectChain, error: "capture ended unexpectedly" };
}

function archiveRoots({ archiveRoot, backupRoot } = {}) {
  const home = process.env.USERPROFILE || process.env.HOME || process.cwd();
  return {
    archiveRoot: resolve(archiveRoot || process.env.BORDERCLASH_EVIDENCE_ARCHIVE || join(home, ".borderclash", "evidence")),
    backupRoot: resolve(backupRoot || process.env.BORDERCLASH_EVIDENCE_BACKUP || join(home, ".borderclash", "evidence-backup")),
  };
}

export function evidenceArchiveRoots(options = {}) {
  return archiveRoots(options);
}

async function readManifest(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function pathExists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

function safeArticleId(articleId) {
  const id = String(articleId || "").trim();
  if (!/^[a-zA-Z0-9_-]{8,80}$/u.test(id)) throw new Error("invalid article id for evidence archive");
  return id;
}

async function syncBackup(articleRoot, backupArticleRoot, captureFiles) {
  await mkdir(backupArticleRoot, { recursive: true });
  for (const relativePath of captureFiles) {
    const destination = join(backupArticleRoot, relativePath);
    await mkdir(dirname(destination), { recursive: true });
    await cp(join(articleRoot, relativePath), destination, { force: true });
  }
}

export async function storeEvidenceAttempt(articleId, fetched, options = {}) {
  const id = safeArticleId(articleId);
  const { archiveRoot, backupRoot } = archiveRoots(options);
  const articleRoot = join(archiveRoot, id);
  const backupArticleRoot = join(backupRoot, id);
  const manifestPath = join(articleRoot, "manifest.json");
  await mkdir(join(articleRoot, "captures"), { recursive: true });
  const now = Number(options.now ?? Date.now());
  const prior = await readManifest(manifestPath);
  const manifest = prior || {
    schemaVersion: 1,
    articleId: id,
    createdAt: now,
    attempts: [],
  };
  const attempt = {
    attemptedAt: now,
    status: fetched.status,
    requestedUrl: fetched.requestedUrl || "",
    finalUrl: fetched.finalUrl || "",
    canonicalUrl: fetched.canonicalUrl || "",
    captureSource: fetched.captureSource || "direct",
    httpStatus: fetched.httpStatus ?? null,
    error: fetched.error || "",
  };
  const captureFiles = [];
  if (Buffer.isBuffer(fetched.body)) {
    const actualSha256 = sha256(fetched.body);
    if (!fetched.sha256 || fetched.sha256 !== actualSha256) {
      throw new Error("evidence body SHA-256 does not match capture metadata");
    }
    if (Number(fetched.byteLength) !== fetched.body.length) {
      throw new Error("evidence body length does not match capture metadata");
    }
  }
  if (Buffer.isBuffer(fetched.body) && fetched.sha256) {
    const key = fetched.sha256;
    const captureRoot = join(articleRoot, "captures", key);
    await mkdir(captureRoot, { recursive: true });
    const metadata = {
      schemaVersion: 1,
      articleId: id,
      capturedAt: now,
      status: fetched.status,
      requestedUrl: fetched.requestedUrl || "",
      finalUrl: fetched.finalUrl || "",
      canonicalUrl: fetched.canonicalUrl || "",
      captureSource: fetched.captureSource || "direct",
      ...(fetched.waybackTimestamp ? { waybackTimestamp: fetched.waybackTimestamp, waybackUrl: fetched.waybackUrl || "" } : {}),
      ...(fetched.ogImageUrl ? { ogImageUrl: fetched.ogImageUrl } : {}),
      redirectChain: fetched.redirectChain || [],
      contentType: fetched.contentType || "",
      contentEncoding: fetched.contentEncoding || "",
      encoding: fetched.encoding || "",
      byteLength: fetched.byteLength,
      sha256: fetched.sha256,
      publishedAtHint: fetched.publishedAtHint || null,
      textLength: typeof fetched.text === "string" ? fetched.text.length : 0,
    };
    if (fetched.contentType === "application/pdf") {
      const originalPath = join(captureRoot, "original.pdf");
      if (!(await pathExists(originalPath))) await writeFile(originalPath, fetched.body);
      captureFiles.push(relative(articleRoot, originalPath));
    } else if (fetched.contentType?.startsWith("text/") || ["text/html", "application/xhtml+xml"].includes(fetched.contentType)) {
      const existingGz = join(captureRoot, "original.gz");
      const existingZst = join(captureRoot, "original.zst");
      let originalPath = existingZst;
      if (await pathExists(existingZst)) {
        metadata.compression = "zstd";
      } else if (await pathExists(existingGz)) {
        originalPath = existingGz;
        metadata.compression = "gzip";
      } else {
        const compressed = compressOriginalText(fetched.body);
        originalPath = join(captureRoot, compressed.filename);
        metadata.compression = compressed.compression;
        await writeFile(originalPath, compressed.data);
      }
      captureFiles.push(relative(articleRoot, originalPath));
    } else {
      const originalPath = join(captureRoot, "original.bin");
      if (!(await pathExists(originalPath))) await writeFile(originalPath, fetched.body);
      captureFiles.push(relative(articleRoot, originalPath));
    }
    const metadataPath = join(captureRoot, "metadata.json");
    if (!(await pathExists(metadataPath))) await writeJson(metadataPath, metadata);
    captureFiles.push(relative(articleRoot, metadataPath));
    if (typeof fetched.text === "string" && fetched.text) {
      const textPath = join(captureRoot, "text.txt");
      await writeFile(textPath, fetched.text + "\n", "utf8");
      captureFiles.push(relative(articleRoot, textPath));
    }
    attempt.captureKey = key;
    manifest.latestCapture = key;
  }
  const preserveUsable = Boolean(
    manifest.latestCapture
    && USABLE_CAPTURE_STATUSES.has(manifest.latestStatus)
    && !USABLE_CAPTURE_STATUSES.has(fetched.status),
  );
  if (!preserveUsable) manifest.latestStatus = fetched.status;
  manifest.updatedAt = now;
  manifest.attempts = [...(manifest.attempts || []), attempt].slice(-MAX_ATTEMPTS_IN_MANIFEST);
  await writeJson(manifestPath, manifest);
  await syncBackup(articleRoot, backupArticleRoot, captureFiles);
  await writeJson(join(backupArticleRoot, "manifest.json"), manifest);
  return {
    articleId: id,
    status: fetched.status,
    captureSource: fetched.captureSource || "direct",
    latestCapture: manifest.latestCapture || "",
    archiveRoot,
    backupRoot,
  };
}

export async function captureArticle(article, options = {}) {
  const id = safeArticleId(article?.id);
  const { archiveRoot } = archiveRoots(options);
  const manifestPath = join(archiveRoot, id, "manifest.json");
  const existing = await readManifest(manifestPath);
  if (!options.force && existing && USABLE_CAPTURE_STATUSES.has(existing.latestStatus) && existing.latestCapture) {
    return { articleId: id, status: existing.latestStatus, latestCapture: existing.latestCapture, reused: true };
  }
  const fetched = await fetchEvidence(article.sourceUrl, options);
  return storeEvidenceAttempt(id, fetched, options);
}

async function fileHashes(root) {
  const output = new Map();
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else output.set(relative(root, path).replaceAll("\\", "/"), sha256(await readFile(path)));
    }
  }
  await walk(root);
  return output;
}

export async function verifyArchiveCopy(articleId, options = {}) {
  const id = safeArticleId(articleId);
  const { archiveRoot, backupRoot } = archiveRoots(options);
  const primary = join(archiveRoot, id);
  const backup = join(backupRoot, id);
  const [left, right] = await Promise.all([fileHashes(primary), fileHashes(backup)]);
  const keys = [...new Set([...left.keys(), ...right.keys()])].sort();
  const mismatches = keys.filter((key) => left.get(key) !== right.get(key));
  return { articleId: id, ok: mismatches.length === 0, mismatches, files: keys.length };
}

export async function restoreArchiveCopy(articleId, destinationRoot, options = {}) {
  const id = safeArticleId(articleId);
  const { backupRoot } = archiveRoots(options);
  const source = join(backupRoot, id);
  const destination = join(resolve(destinationRoot), id);
  await cp(source, destination, { recursive: true, force: false, errorOnExist: true });
  const sourceHashes = await fileHashes(source);
  const restoredHashes = await fileHashes(destination);
  const keys = [...new Set([...sourceHashes.keys(), ...restoredHashes.keys()])].sort();
  const mismatches = keys.filter((key) => sourceHashes.get(key) !== restoredHashes.get(key));
  return { articleId: id, destination, ok: mismatches.length === 0, mismatches, files: keys.length };
}

export async function readCapturedOriginal(articleId, captureKey, options = {}) {
  const id = safeArticleId(articleId);
  const { archiveRoot } = archiveRoots(options);
  const root = join(archiveRoot, id, "captures", captureKey);
  const metadata = JSON.parse(await readFile(join(root, "metadata.json"), "utf8"));
  if (metadata.contentType === "application/pdf") return readFile(join(root, "original.pdf"));
  if (metadata.contentType?.startsWith("text/") || ["text/html", "application/xhtml+xml"].includes(metadata.contentType)) {
    const zstPath = join(root, "original.zst");
    if (await pathExists(zstPath)) {
      return zstdDecompressSync(await readFile(zstPath));
    }
    return gunzipSync(await readFile(join(root, "original.gz")));
  }
  return readFile(join(root, "original.bin"));
}

export async function readEvidenceSnapshot(articleId, options = {}) {
  const id = safeArticleId(articleId);
  const { archiveRoot, backupRoot } = archiveRoots(options);
  const manifestPath = join(archiveRoot, id, "manifest.json");
  const manifest = await readManifest(manifestPath);
  if (!manifest) {
    return {
      articleId: id,
      found: false,
      archiveRoot,
      backupRoot,
      manifest: null,
      metadata: null,
    };
  }
  let metadata = null;
  if (manifest.latestCapture) {
    try {
      metadata = JSON.parse(await readFile(
        join(archiveRoot, id, "captures", manifest.latestCapture, "metadata.json"),
        "utf8",
      ));
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  return {
    articleId: id,
    found: true,
    archiveRoot,
    backupRoot,
    manifest,
    metadata,
  };
}

async function forEachConcurrent(items, limit, worker) {
  let cursor = 0;
  const count = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: count }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      await worker(items[index], index);
    }
  }));
}

async function directoryStats(root) {
  const stats = { totalBytes: 0, files: 0, byExt: {} };
  if (!(await pathExists(root))) return stats;
  async function walkDir(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    await Promise.all(entries.map(async (entry) => {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walkDir(fullPath);
      } else {
        const { size } = await stat(fullPath);
        stats.totalBytes += size;
        stats.files += 1;
        const ext = entry.name.includes(".") ? entry.name.slice(entry.name.lastIndexOf(".")) : "other";
        stats.byExt[ext] = (stats.byExt[ext] || 0) + size;
      }
    }));
  }
  const topEntries = await readdir(root, { withFileTypes: true });
  await forEachConcurrent(topEntries, 32, async (entry) => {
    const fullPath = join(root, entry.name);
    if (entry.isDirectory()) await walkDir(fullPath);
    else {
      const { size } = await stat(fullPath);
      stats.totalBytes += size;
      stats.files += 1;
      const ext = entry.name.includes(".") ? entry.name.slice(entry.name.lastIndexOf(".")) : "other";
      stats.byExt[ext] = (stats.byExt[ext] || 0) + size;
    }
  });
  return stats;
}

export async function getArchiveStatus(articles, options = {}) {
  const { archiveRoot, backupRoot } = archiveRoots(options);
  const canonicalIds = new Set(articles.map((article) => article.id));
  const entries = (await pathExists(archiveRoot))
    ? (await readdir(archiveRoot, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name)
    : [];
  const statusCounts = {};
  const captureSourceCounts = {};
  const failingDomains = new Map();
  const recentFailures = [];
  let usableCanonical = 0, archivedCanonical = 0, orphanArchives = 0;

  const [primaryStorage, backupStorage] = await Promise.all([
    directoryStats(archiveRoot),
    directoryStats(backupRoot),
    forEachConcurrent(entries, 32, async (id) => {
      const isCanonical = canonicalIds.has(id);
      if (isCanonical) archivedCanonical += 1; else orphanArchives += 1;
      const manifest = await readManifest(join(archiveRoot, id, "manifest.json"));
      const status = manifest?.latestStatus || "missing-manifest";
      statusCounts[status] = (statusCounts[status] || 0) + 1;
      const lastAttempt = (manifest?.attempts || []).at(-1);
      const sourceKind = lastAttempt?.captureSource || "direct";
      captureSourceCounts[sourceKind] = (captureSourceCounts[sourceKind] || 0) + 1;
      if (isCanonical && USABLE_CAPTURE_STATUSES.has(status) && manifest?.latestCapture) {
        usableCanonical += 1;
      } else if (isCanonical) {
        const url = lastAttempt?.finalUrl || lastAttempt?.requestedUrl || "";
        let host = "";
        try {
          host = normalizedHost(new URL(url).hostname);
        } catch {}
        if (host) {
          const entry = failingDomains.get(host) || { host, count: 0, statuses: {}, sampleError: "", sampleId: id };
          entry.count += 1;
          entry.statuses[status] = (entry.statuses[status] || 0) + 1;
          if (!entry.sampleError && lastAttempt?.error) entry.sampleError = lastAttempt.error;
          failingDomains.set(host, entry);
        }
        recentFailures.push({
          id,
          updatedAt: manifest?.updatedAt || lastAttempt?.attemptedAt || 0,
          status,
          httpStatus: lastAttempt?.httpStatus ?? null,
          error: lastAttempt?.error || "",
          url,
        });
      }
    }),
  ]);
  return {
    archiveRoot,
    backupRoot,
    backupInSync: primaryStorage.totalBytes === backupStorage.totalBytes && primaryStorage.files === backupStorage.files,
    canonicalArticles: articles.length,
    archivedCanonical,
    usableCanonical,
    usablePercent: articles.length ? Math.round((usableCanonical / articles.length) * 1000) / 10 : 0,
    unarchivedCanonical: canonicalIds.size - archivedCanonical,
    orphanArchives,
    statusCounts,
    captureSourceCounts,
    primaryStorage,
    backupStorage,
    topFailingDomains: [...failingDomains.values()].sort((a, b) => b.count - a.count).slice(0, 12),
    recentFailures: recentFailures.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 15),
  };
}

export async function repairArchiveText(options = {}) {
  const { archiveRoot, backupRoot } = archiveRoots(options);
  const dryRun = Boolean(options.dryRun);
  const entries = (await pathExists(archiveRoot))
    ? (await readdir(archiveRoot, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name)
    : [];
  let scanned = 0, upgradedToCaptured = 0, textRefreshed = 0, errors = 0;

  await forEachConcurrent(entries, 16, async (id) => {
    const articleRoot = join(archiveRoot, id);
    const manifestPath = join(articleRoot, "manifest.json");
    const manifest = await readManifest(manifestPath);
    if (!manifest?.latestCapture) return;
    const captureRoot = join(articleRoot, "captures", manifest.latestCapture);
    const metadataPath = join(captureRoot, "metadata.json");
    const metadata = await readManifest(metadataPath);
    if (!metadata || !["text/html", "application/xhtml+xml"].includes(metadata.contentType)) return;
    scanned += 1;
    try {
      const rawBody = await readCapturedOriginal(id, manifest.latestCapture, options);
      const { body: decodedBody } = decodeContentBody(rawBody, metadata.contentEncoding || "", DEFAULT_MAX_BYTES);
      const html = decodeTextBody(decodedBody, metadata.contentType + (metadata.encoding ? `; charset=${metadata.encoding}` : "")).text;
      const nextText = extractReadableHtml(html);
      const nextStatus = nextText.length >= MIN_USABLE_TEXT_LENGTH ? "captured-html" : "unusable-extraction";
      const textPath = join(captureRoot, "text.txt");
      const priorText = (await pathExists(textPath)) ? (await readFile(textPath, "utf8")).trimEnd() : "";
      const nextOgImage = metadata.ogImageUrl || extractOgImageUrl(html, metadata.finalUrl || metadata.requestedUrl || "");
      const statusChanged = !USABLE_CAPTURE_STATUSES.has(manifest.latestStatus) && nextStatus === "captured-html";
      const textChanged = Boolean(nextText) && nextText !== priorText;
      const ogChanged = Boolean(nextOgImage && nextOgImage !== metadata.ogImageUrl);
      if (!statusChanged && !textChanged && !ogChanged) return;
      if (statusChanged) upgradedToCaptured += 1;
      if (textChanged) textRefreshed += 1;
      if (dryRun) return;

      const changedFiles = [relative(articleRoot, metadataPath)];
      if (textChanged) {
        await writeFile(textPath, nextText + "\n", "utf8");
        changedFiles.push(relative(articleRoot, textPath));
      }
      await writeJson(metadataPath, {
        ...metadata,
        ...(statusChanged ? { status: nextStatus } : {}),
        ...(nextOgImage ? { ogImageUrl: nextOgImage } : {}),
        textLength: nextText.length,
      });
      if (statusChanged) {
        manifest.latestStatus = nextStatus;
        manifest.updatedAt = Number(options.now ?? Date.now());
        await writeJson(manifestPath, manifest);
        changedFiles.push("manifest.json");
      }
      await syncBackup(articleRoot, join(backupRoot, id), changedFiles);
    } catch {
      errors += 1;
    }
  });
  return { archiveRoot, dryRun, scanned, upgradedToCaptured, textRefreshed, errors };
}

export async function backfillArchive(articles, options = {}) {
  const { archiveRoot } = archiveRoots(options);
  const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0 ? Number(options.limit) : articles.length;
  const concurrency = Math.max(1, Math.min(16, Number(options.concurrency) || 6));
  const hostDelayMs = Math.max(0, Number(options.hostDelayMs ?? 400));
  const retryFailed = Boolean(options.retryFailed);
  const waybackFallback = Boolean(options.waybackFallback);
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;

  const queue = [];
  for (const article of articles) {
    const manifest = await readManifest(join(archiveRoot, article.id, "manifest.json"));
    if (manifest && ((USABLE_CAPTURE_STATUSES.has(manifest.latestStatus) && manifest.latestCapture) || !retryFailed)) continue;
    queue.push(article);
    if (queue.length >= limit) break;
  }

  const hostBusy = new Set();
  const hostReadyAt = new Map();
  const summary = { selected: queue.length, completed: 0, captured: 0, waybackRecovered: 0, failed: 0, statusCounts: {} };
  let remaining = queue.length;

  const pickNext = () => {
    const now = Date.now();
    for (let i = 0; i < queue.length; i += 1) {
      const item = queue[i];
      if (!item) continue;
      let host = "default";
      try { host = normalizedHost(new URL(item.sourceUrl).hostname) || "default"; } catch {}
      if (hostBusy.has(host) || (hostReadyAt.get(host) || 0) > now) continue;
      queue[i] = null;
      remaining -= 1;
      return { article: item, host };
    }
    return null;
  };

  async function worker() {
    while (remaining > 0) {
      const picked = pickNext();
      if (!picked) { await new Promise((r) => setTimeout(r, 150)); continue; }
      const { article, host } = picked;
      hostBusy.add(host);
      let lastStatus = "error";
      try {
        const result = await captureArticle(article, { ...options, force: retryFailed, waybackFallback });
        lastStatus = result.status;
        summary.statusCounts[result.status] = (summary.statusCounts[result.status] || 0) + 1;
        if (USABLE_CAPTURE_STATUSES.has(result.status)) {
          summary.captured += 1;
          if (result.captureSource === "wayback") summary.waybackRecovered += 1;
        } else {
          summary.failed += 1;
        }
      } catch {
        summary.failed += 1;
        summary.statusCounts["error"] = (summary.statusCounts["error"] || 0) + 1;
      } finally {
        summary.completed += 1;
        hostBusy.delete(host);
        hostReadyAt.set(host, Date.now() + hostDelayMs);
        if (onProgress) onProgress({ index: summary.completed, total: summary.selected, articleId: article.id, status: lastStatus, summary });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, queue.length)) }, () => worker()));
  return summary;
}
