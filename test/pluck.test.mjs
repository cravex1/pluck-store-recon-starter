// Offline tests: fetch is mocked, nothing touches the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { preview, decodePaymentRequired, quote, withRetry, PluckMcp, PluckError } from "../src/pluck.mjs";
import { recon, toMarkdown } from "../src/recon.mjs";

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

test("preview builds the right URL and parses JSON", async () => {
  let seen;
  const fetchImpl = async (u) => ((seen = String(u)), json({ platform: "Shopify" }));
  const r = await preview("store-tech-stack", "https://shop.example/p?a=1", { fetchImpl });
  assert.equal(r.platform, "Shopify");
  assert.equal(seen, "https://plucklive.com/api/v1/store-tech-stack?url=https%3A%2F%2Fshop.example%2Fp%3Fa%3D1");
});

test("preview rejects unknown routes before any request", async () => {
  await assert.rejects(preview("nope", "x", { fetchImpl: () => assert.fail("no fetch") }), PluckError);
});

test("preview surfaces HTTP errors with status and body", async () => {
  const fetchImpl = async () => json({ error: "bad url" }, 400);
  await assert.rejects(preview("url-markdown", "x", { fetchImpl }), (e) => e.status === 400 && e.body.error === "bad url");
});

test("withRetry waits on 429 (Retry-After) and then succeeds", async () => {
  const waits = [];
  const seq = [json({}, 429, { "retry-after": "3" }), json({}, 429), json({ ok: 1 })];
  const res = await withRetry(async () => seq.shift(), { sleep: async (ms) => waits.push(ms) });
  assert.equal(res.status, 200);
  assert.deepEqual(waits, [3000, 4000]);
});

test("withRetry gives up after the retry budget", async () => {
  const res = await withRetry(async () => json({}, 429), { retries: 1, sleep: async () => {} });
  assert.equal(res.status, 429);
});

const challenge = {
  x402Version: 2,
  resource: { url: "https://plucklive.com/api/x402/url-markdown?url=x", description: "Markdown ($0.002 Base USDC)" },
  accepts: [{ scheme: "exact", network: "eip155:8453", amount: "2000", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", payTo: "0xabc", maxTimeoutSeconds: 300, extra: { name: "USD Coin", version: "2" } }],
};
const header = Buffer.from(JSON.stringify(challenge)).toString("base64");

test("decodePaymentRequired turns the x402 header into a price", () => {
  const q = decodePaymentRequired(header);
  assert.equal(q.x402Version, 2);
  assert.equal(q.offers[0].network, "eip155:8453");
  assert.equal(q.offers[0].amount, 0.002);
});

test("quote reads a 402 and never sends a payment header", async () => {
  const fetchImpl = async (u, init) => {
    assert.ok(!Object.keys(init.headers).some((h) => /payment|x-pluck-key/i.test(h)));
    return new Response("{}", { status: 402, headers: { "payment-required": header } });
  };
  const q = await quote("url-markdown", { url: "x" }, { fetchImpl });
  assert.equal(q.offers[0].amountBaseUnits, "2000");
});

test("quote refuses a non-402 answer", async () => {
  await assert.rejects(quote("url-markdown", {}, { fetchImpl: async () => json({}) }), /Expected HTTP 402/);
});

test("MCP client keeps the session id and unwraps text content", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const msg = JSON.parse(init.body);
    calls.push({ method: msg.method, sid: init.headers["mcp-session-id"] });
    if (msg.method === "initialize") return json({ jsonrpc: "2.0", id: msg.id, result: { serverInfo: { name: "pluck-mcp" } } }, 200, { "mcp-session-id": "s1" });
    return json({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: '{"platform":"Shopify"}' }] } });
  };
  const m = new PluckMcp({ fetchImpl });
  await m.initialize();
  assert.deepEqual(await m.call("detect_store_tech_stack", { url: "x" }), { platform: "Shopify" });
  assert.deepEqual(calls, [{ method: "initialize", sid: undefined }, { method: "tools/call", sid: "s1" }]);
});

test("MCP client reads single-event SSE answers and raises JSON-RPC errors", async () => {
  const sse = (obj) => new Response(`event: message\ndata: ${JSON.stringify(obj)}\n\n`, { headers: { "content-type": "text/event-stream" } });
  const m = new PluckMcp({ fetchImpl: async (u, i) => sse({ jsonrpc: "2.0", id: JSON.parse(i.body).id, result: { tools: [{ name: "a" }] } }) });
  assert.equal((await m.listTools())[0].name, "a");
  const bad = new PluckMcp({ fetchImpl: async (u, i) => json({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: "no such tool" } }) });
  await assert.rejects(bad.call("x", {}), /no such tool/);
});

test("recon keeps the other lookups when one fails, and the brief lists the failure", async () => {
  const fetchImpl = async (u) => {
    const route = new URL(u).pathname.split("/").pop();
    if (route === "shopify-extract") return json({ error: "blocked" }, 502);
    if (route === "store-tech-stack") return json({ platform: "Shopify", payments: ["Shop Pay"] });
    if (route === "seo-meta-audit") return json({ seoGeoScore: 70, grade: "B", title: { ok: true }, description: { ok: false }, h1Count: 1, fixes: ["Add JSON-LD"] });
    return json({ wordCount: 10, headings: [], links: [] });
  };
  const r = await recon("https://shop.example/p", { fetchImpl });
  assert.equal(r.stack.platform, "Shopify");
  assert.match(r.errors.product, /HTTP 502/);
  const md = toMarkdown(r);
  assert.match(md, /Platform: Shopify/);
  assert.match(md, /Score: 70\/100 \(grade B\)/);
  assert.match(md, /product: shopify-extract failed with HTTP 502/);
});
