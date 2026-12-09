# pluck-store-recon-starter

A small, zero-dependency Node.js starter for [Pluck](https://plucklive.com)'s agent APIs ([plucklive.com/agents](https://plucklive.com/agents)). It shows the three ways in, and wires them into one useful command:

- **Free preview routes** (`/api/v1/*`): no key, no wallet.
- **The MCP server** (`https://plucklive.com/api/mcp`, Streamable HTTP, 16 tools): for Claude Code, Cursor, or your own agent.
- **Paid x402 routes** (`/api/x402/*`, Base USDC): this repo only reads the HTTP 402 price quote. It never signs or pays anything.

The workflow is **store recon**: give it a product or store URL and it runs four lookups in parallel (tech stack, SEO/AI-search audit, product extract, page Markdown) and prints a short brief. If one lookup fails, you still get the other three and the brief says which one failed.

> Built as an open-source example for a Pluck Taskmarket bounty.

## Quick start

Needs Node.js 18.17 or newer. Nothing to install.

```bash
git clone https://github.com/cravex1/pluck-store-recon-starter
cd pluck-store-recon-starter
node bin/pluck.mjs recon https://www.allbirds.com/products/mens-tree-runners
```

Output (live, 2026-12-09, full file in [samples/recon-allbirds.md](samples/recon-allbirds.md)):

```
## Stack
- Platform: Shopify
- Payments: Apple Pay
- Analytics/pixels: Google Tag Manager, Hotjar / Clarity
- Marketing apps: Yotpo, Attentive SMS
- Live-shopping widget: no

## SEO / AI-search readiness
- Score: 88/100 (grade A)
- JSON-LD: none; llms.txt: yes
- Top fixes:
  - Add Schema.org JSON-LD (Product, Offer, FAQPage) for AI search citations.
```

Add `--json` for the raw results, or `--mcp` to run the same four lookups through the MCP server instead of the preview routes.

## Use Pluck from Claude Code or Cursor (MCP)

```bash
claude mcp add --transport http pluck https://plucklive.com/api/mcp
```

For Cursor, add this to `.cursor/mcp.json`:

```json
{ "mcpServers": { "pluck": { "url": "https://plucklive.com/api/mcp" } } }
```

To see the tools from a script (uses the tiny MCP client in `src/pluck.mjs`):

```bash
node bin/pluck.mjs tools
```

[samples/mcp-tools.txt](samples/mcp-tools.txt) has the list as of today: 16 tools, from `extract_url_markdown` to `score_tiktok_hook`.

## All commands

| Command | What it does |
|---|---|
| `recon <url> [--mcp] [--json]` | Store brief from 4 parallel lookups |
| `get <route> <value>` | Any free preview route: `url-markdown`, `store-tech-stack`, `seo-meta-audit`, `shopify-extract`, `domain-intel`, `email-verify`, `github-repo`, `reddit-thread`, `tiktok-compliance` |
| `hook "<text>" [product]` | Score a TikTok Shop opening hook (0-3 scale) |
| `tools` | List the MCP server's tools |
| `quote <route> key=value` | Decode the x402 402 challenge: price, network, asset. Never pays |

Examples:

```bash
node bin/pluck.mjs hook "I wore these for 30 days straight and my feet stopped hurting" "wool running shoes"
# {"score": 1.97, "verdict": "strong", ...}   samples/hook.json

node bin/pluck.mjs quote url-markdown url=https://example.com
# offers[0]: exact, eip155:8453 (Base), 2000 base units of USDC = $0.002   samples/quote-url-markdown.json
```

## Use it as a library

```js
import { preview, PluckMcp, quote } from "./src/pluck.mjs";
import { recon, toMarkdown } from "./src/recon.mjs";

const stack = await preview("store-tech-stack", "https://www.allbirds.com");
const brief = toMarkdown(await recon("https://www.allbirds.com/products/mens-tree-runners"));

const mcp = new PluckMcp();
await mcp.initialize();
const seo = await mcp.call("audit_seo_geo_meta", { url: "https://plucklive.com" });
```

Every function takes an optional `fetchImpl`, so you can mock the network (that is how the tests work).

## Tests

```bash
npm test     # or: node --test test/
```

11 offline tests with a mocked `fetch`: URL building, HTTP errors, 429 retry with `Retry-After`, x402 header decoding, "quote never sends a payment header", MCP session handling, SSE answers, JSON-RPC errors, and recon keeping partial results.

## Samples

All files in [samples/](samples/) were captured live from plucklive.com on 2026-12-09:
`recon-allbirds.preview.json`, `recon-allbirds.mcp.json`, `recon-allbirds.md`, `hook.json`, `quote-url-markdown.json`, `mcp-tools.txt`.

## Notes from testing (honest rough edges)

- **The preview routes are rate-limited.** After about 15 calls in a few minutes they answered HTTP 429, with no `Retry-After` header. The client retries twice with backoff (2 s, 4 s); for real volume, use the MCP server or the paid x402 routes.
- **`shopify-extract` missed the price on the Allbirds page** (`priceUsd: 0`, one "Standard" variant) and took the page title from the collection meta tag. Check product fields before you rely on them.
- The x402 routes advertise Base USDC in the 402 challenge; a `x-pluck-key` header is the other way to pay. This repo handles neither on purpose.

## Links

- Pluck: https://plucklive.com
- Agent docs: https://plucklive.com/agents
- OpenAPI: https://plucklive.com/openapi.json

## License

MIT, see [LICENSE](LICENSE).
