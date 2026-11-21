import { defineConfig } from "vite";
import wasm from "vite-plugin-wasm";
import { nodePolyfills } from "vite-plugin-node-polyfills";

// The claim script as a plain ES module for a host site (edifysystemsgroup.com/refund).
// The host renders the page and loads /refund/claim.js; nothing here touches its build.
export default defineConfig({
  root: __dirname,
  base: "/refund/",
  plugins: [wasm(), nodePolyfills({ include: ["buffer", "process", "stream", "util", "crypto", "events"], globals: { Buffer: true, global: true, process: true } })],
  publicDir: false,
  build: {
    outDir: "dist-site",
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: {
      input: { claim: __dirname + "/claim.ts" },
      output: { entryFileNames: "claim.js", chunkFileNames: "chunks/[name]-[hash].js", assetFileNames: "chunks/[name]-[hash][extname]" },
    },
  },
});
