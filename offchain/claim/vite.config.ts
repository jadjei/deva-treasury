import { defineConfig } from "vite";
import wasm from "vite-plugin-wasm";
import { nodePolyfills } from "vite-plugin-node-polyfills";

// Mesh ships wasm-bindgen "bundler" modules and expects Node globals.
// Target es2022 so the wasm modules' top-level await needs no transform.
export default defineConfig({
  root: __dirname,
  base: "./",
  plugins: [wasm(), nodePolyfills({ include: ["buffer", "process", "stream", "util", "crypto", "events"], globals: { Buffer: true, global: true, process: true } })],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: { input: { index: __dirname + "/index.html", sign: __dirname + "/sign.html" } },
  },
  publicDir: false,
});
