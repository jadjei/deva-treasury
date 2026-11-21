// Local server for the claim page: serves claim/dist and proxies koios/<network>/*
// to Koios, which sends no CORS headers on real responses. Production needs the
// same rule (a rewrite or ProxyPass) on whichever site hosts the page.
//
//   node claim/serve.ts [port]

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const ROOT = join(import.meta.dirname, "dist");
const UPSTREAM: Record<string, string> = {
  mainnet: "https://api.koios.rest/api/v1",
  preprod: "https://preprod.koios.rest/api/v1",
};
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".wasm": "application/wasm",
  ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml",
};
// Only the read endpoints the page uses.
const ALLOWED = new Set(["asset_utxos", "asset_txs", "tx_info", "epoch_params", "ogmios"]);

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const m = url.pathname.match(/^\/koios\/(mainnet|preprod)\/([a-z_]+)$/);
  if (m) {
    if (!ALLOWED.has(m[2])) return res.writeHead(404).end();
    const body = req.method === "POST" ? await new Promise<Buffer>((ok) => {
      const parts: Buffer[] = []; req.on("data", (c) => parts.push(c)); req.on("end", () => ok(Buffer.concat(parts)));
    }) : undefined;
    // Ogmios: evaluation only. Submission goes through the learner's own wallet.
    if (m[2] === "ogmios") {
      let method = "";
      try { method = JSON.parse(String(body ?? "{}")).method; } catch {}
      if (method !== "evaluateTransaction") return res.writeHead(403).end();
    }
    const up = await fetch(`${UPSTREAM[m[1]]}/${m[2]}${url.search}`, {
      method: req.method, body, headers: { accept: "application/json", "content-type": "application/json" },
    });
    res.writeHead(up.status, { "content-type": up.headers.get("content-type") ?? "application/json" });
    return res.end(Buffer.from(await up.arrayBuffer()));
  }
  // Development signer: serve only the prepared preprod transactions.
  const tx = url.pathname.match(/^\/tx\/(preprod-mock|preprod-deploy|preprod-recover)$/);
  if (tx) {
    try {
      const body = await readFile(join(import.meta.dirname, "..", "out", `${tx[1]}.tx.json`));
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(body);
    } catch {
      return res.writeHead(404).end();
    }
  }
  const rel = normalize(url.pathname === "/" ? "/index.html" : url.pathname).replace(/^(\.\.[/\\])+/, "");
  try {
    const data = await readFile(join(ROOT, rel));
    res.writeHead(200, { "content-type": TYPES[extname(rel)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(data);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(Number(process.argv[2] ?? 8765), "127.0.0.1", () => console.log("claim page on http://127.0.0.1:" + (process.argv[2] ?? 8765)));
