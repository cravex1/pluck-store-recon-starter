#!/usr/bin/env node
// Usage:
//   pluck recon <url> [--mcp] [--json]      store brief from 4 lookups (free preview, or MCP with --mcp)
//   pluck get <route> <value>              any free preview route, e.g. get domain-intel example.com
//   pluck hook "<hook text>" [product]     score a TikTok opening hook
//   pluck tools                            list the MCP server's tools
//   pluck quote <route> key=value ...      show what a paid x402 call would cost (never pays)
import { preview, scoreHook, quote, PluckMcp, PREVIEW } from "../src/pluck.mjs";
import { recon, toMarkdown } from "../src/recon.mjs";

const [cmd, ...rest] = process.argv.slice(2);
const flags = new Set(rest.filter((a) => a.startsWith("--")));
const args = rest.filter((a) => !a.startsWith("--"));
const print = (x) => console.log(typeof x === "string" ? x : JSON.stringify(x, null, 2));

async function main() {
  switch (cmd) {
    case "recon": {
      if (!args[0]) throw new Error("usage: pluck recon <url> [--mcp] [--json]");
      const r = await recon(args[0], { via: flags.has("--mcp") ? "mcp" : "preview" });
      return print(flags.has("--json") ? r : toMarkdown(r));
    }
    case "get":
      if (!args[1]) throw new Error(`usage: pluck get <route> <value>; routes: ${Object.keys(PREVIEW).join(", ")}`);
      return print(await preview(args[0], args[1]));
    case "hook":
      if (!args[0]) throw new Error('usage: pluck hook "<hook text>" [product]');
      return print(await scoreHook(args[0], args[1]));
    case "tools": {
      const m = new PluckMcp();
      await m.initialize();
      return print((await m.listTools()).map((t) => `${t.name}  (${Object.keys(t.inputSchema?.properties || {}).join(", ")})`).join("\n"));
    }
    case "quote": {
      const params = Object.fromEntries(args.slice(1).map((kv) => kv.split(/=(.*)/s).slice(0, 2)));
      return print(await quote(args[0], params));
    }
    default:
      console.log("commands: recon, get, hook, tools, quote  (see README.md)");
      process.exitCode = cmd ? 1 : 0;
  }
}
main().catch((e) => {
  console.error(`error: ${e.message}`);
  process.exitCode = 1;
});
