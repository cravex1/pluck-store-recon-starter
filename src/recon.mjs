// "Store recon": one product or store URL in, one short brief out.
// Runs four Pluck lookups in parallel (tech stack, SEO/GEO audit, product extract, page Markdown)
// through either the free preview routes or the MCP server, and keeps going if one of them fails.
import { preview, PluckMcp } from "./pluck.mjs";

const STEPS = [
  { key: "stack", route: "store-tech-stack", tool: "detect_store_tech_stack" },
  { key: "seo", route: "seo-meta-audit", tool: "audit_seo_geo_meta" },
  { key: "product", route: "shopify-extract", tool: "extract_shopify_product" },
  { key: "page", route: "url-markdown", tool: "extract_url_markdown" },
];

export async function recon(url, { via = "preview", fetchImpl = fetch } = {}) {
  let mcp;
  if (via === "mcp") {
    mcp = new PluckMcp({ fetchImpl });
    await mcp.initialize();
  }
  const started = Date.now();
  const settled = await Promise.allSettled(
    STEPS.map((s) => (mcp ? mcp.call(s.tool, { url }) : preview(s.route, url, { fetchImpl }))),
  );
  const out = { url, via, fetchedAt: new Date().toISOString(), ms: 0, errors: {} };
  settled.forEach((r, i) => {
    const k = STEPS[i].key;
    if (r.status === "fulfilled") out[k] = r.value;
    else out.errors[k] = r.reason?.message || String(r.reason);
  });
  out.ms = Date.now() - started;
  return out;
}

const yes = (b) => (b ? "yes" : "no");

export function toMarkdown(r) {
  const L = [`# Store recon: ${r.url}`, "", `Fetched ${r.fetchedAt} via ${r.via} in ${r.ms} ms.`, ""];
  if (r.stack) {
    L.push("## Stack");
    L.push(`- Platform: ${r.stack.platform || "unknown"}`);
    L.push(`- Payments: ${(r.stack.payments || []).join(", ") || "none detected"}`);
    L.push(`- Analytics/pixels: ${(r.stack.pixelsAndAnalytics || []).join(", ") || "none detected"}`);
    L.push(`- Marketing apps: ${(r.stack.marketingAndCommerceApps || []).join(", ") || "none detected"}`);
    L.push(`- Live-shopping widget: ${yes(r.stack.hasLiveShoppingWidget)}`, "");
  }
  if (r.product) {
    const p = r.product;
    const price = p.priceUsd ? `$${p.priceUsd}` : "not found in page data";
    L.push("## Product");
    L.push(`- Title: ${p.title || "?"}`);
    L.push(`- Brand: ${p.brand || "?"}`);
    L.push(`- Price: ${price}`);
    L.push(`- Variants: ${(p.variants || []).length}`, "");
  }
  if (r.seo) {
    const s = r.seo;
    L.push("## SEO / AI-search readiness");
    L.push(`- Score: ${s.seoGeoScore}/100 (grade ${s.grade})`);
    L.push(`- Title ok: ${yes(s.title?.ok)}, description ok: ${yes(s.description?.ok)}, H1 count: ${s.h1Count}`);
    L.push(`- JSON-LD: ${(s.jsonLdTypes || []).join(", ") || "none"}; llms.txt: ${yes(s.hasLlmsTxt)}`);
    const fixes = (s.fixes || []).slice(0, 5);
    if (fixes.length) L.push("- Top fixes:", ...fixes.map((f) => `  - ${f}`));
    L.push("");
  }
  if (r.page) L.push("## Page", `- ${r.page.wordCount} words, ${(r.page.headings || []).length} headings, ${(r.page.links || []).length} links`, "");
  const errs = Object.entries(r.errors || {});
  if (errs.length) L.push("## Lookups that failed", ...errs.map(([k, e]) => `- ${k}: ${e}`), "");
  return L.join("\n");
}
