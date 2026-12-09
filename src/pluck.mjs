// Minimal, dependency-free client for Pluck (https://plucklive.com/agents).
// Three ways in: the free /api/v1 preview mirrors, the MCP server, and the paid x402 routes
// (this client only reads their 402 price quote; it never signs or pays anything).

export const BASE = process.env.PLUCK_BASE_URL || "https://plucklive.com";

// Preview route name -> query parameter it takes. Same names as the paid /api/x402/* routes.
export const PREVIEW = {
  "url-markdown": "url",
  "store-tech-stack": "url",
  "seo-meta-audit": "url",
  "shopify-extract": "url",
  "domain-intel": "domain",
  "email-verify": "email",
  "github-repo": "repo",
  "reddit-thread": "url",
  "tiktok-compliance": "script",
};

export class PluckError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function readJson(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new PluckError(`Expected JSON from ${res.url}, got: ${text.slice(0, 120)}`, { status: res.status, body: text });
  }
}

/** Call a free preview route, e.g. preview("store-tech-stack", "https://shop.example"). */
export async function preview(route, value, { fetchImpl = fetch, extra = {}, timeoutMs = 45000, sleep = defaultSleep } = {}) {
  const param = PREVIEW[route];
  if (!param) throw new PluckError(`Unknown preview route "${route}". Known: ${Object.keys(PREVIEW).join(", ")}`);
  const u = new URL(`/api/v1/${route}`, BASE);
  u.searchParams.set(param, value);
  for (const [k, v] of Object.entries(extra)) if (v != null) u.searchParams.set(k, v);
  const res = await withRetry(() => fetchImpl(u, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) }), { sleep });
  const body = await readJson(res);
  if (!res.ok) throw new PluckError(`${route} failed with HTTP ${res.status}`, { status: res.status, body });
  return body;
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The preview routes are rate-limited: on HTTP 429 wait (Retry-After, else 2 s, 4 s) and try again, at most twice. */
export async function withRetry(doFetch, { retries = 2, sleep = defaultSleep } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await doFetch();
    if (res.status !== 429 || attempt >= retries) return res;
    const ra = Number(res.headers.get("retry-after"));
    await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 30) * 1000 : 2000 * 2 ** attempt);
  }
}

/** Score a TikTok opening hook (free preview). */
export function scoreHook(hook, product, opts = {}) {
  const u = new URL("/api/v1/score-hook", BASE);
  u.searchParams.set("hook", hook);
  if (product) u.searchParams.set("product", product);
  return (opts.fetchImpl || fetch)(u, { headers: { accept: "application/json" } }).then(async (res) => {
    const body = await readJson(res);
    if (!res.ok) throw new PluckError(`score-hook failed with HTTP ${res.status}`, { status: res.status, body });
    return body;
  });
}

/** Decode an x402 v2 PAYMENT-REQUIRED header (base64 JSON) into a readable price quote. */
export function decodePaymentRequired(header) {
  const json = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
  const offers = (json.accepts || []).map((a) => ({
    scheme: a.scheme,
    network: a.network, // CAIP-2, e.g. eip155:8453 = Base
    asset: a.asset,
    amountBaseUnits: a.amount,
    amount: a.extra?.name === "USD Coin" || /usdc/i.test(a.extra?.name || "") ? Number(a.amount) / 1e6 : undefined,
    payTo: a.payTo,
    maxTimeoutSeconds: a.maxTimeoutSeconds,
  }));
  return { x402Version: json.x402Version, resource: json.resource?.url, description: json.resource?.description, offers };
}

/** Ask a paid route for its price without paying: returns the decoded 402 challenge. */
export async function quote(route, params = {}, { fetchImpl = fetch } = {}) {
  const u = new URL(`/api/x402/${route}`, BASE);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const res = await fetchImpl(u, { headers: { accept: "application/json" } });
  if (res.status !== 402) throw new PluckError(`Expected HTTP 402 from ${route}, got ${res.status}`, { status: res.status });
  const header = res.headers.get("payment-required");
  if (!header) throw new PluckError("402 without a PAYMENT-REQUIRED header", { status: 402 });
  return decodePaymentRequired(header);
}

/** Tiny Streamable-HTTP MCP client (JSON responses), enough for initialize / tools/list / tools/call. */
export class PluckMcp {
  constructor({ url = `${BASE}/api/mcp`, fetchImpl = fetch } = {}) {
    this.url = url;
    this.fetchImpl = fetchImpl;
    this.id = 0;
    this.session = null;
  }
  async rpc(method, params = {}) {
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
    if (this.session) headers["mcp-session-id"] = this.session;
    const res = await this.fetchImpl(this.url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method, params }) });
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.session = sid;
    let text = await res.text();
    // Some servers answer with a single SSE event; take its data line.
    if ((res.headers.get("content-type") || "").includes("text/event-stream")) {
      text = text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).join("");
    }
    const msg = JSON.parse(text);
    if (msg.error) throw new PluckError(`MCP ${method}: ${msg.error.message}`, { body: msg.error });
    return msg.result;
  }
  initialize() {
    return this.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "pluck-store-recon-starter", version: "0.1.0" } });
  }
  async listTools() {
    return (await this.rpc("tools/list")).tools;
  }
  async call(name, args) {
    const r = await this.rpc("tools/call", { name, arguments: args });
    const text = (r.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
}
