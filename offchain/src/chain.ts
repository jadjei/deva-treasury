// Chain reads via Koios (no API key). Works in the browser and in Bun.

import type { UTxO } from "@meshsdk/core";
import { matchesCommitment, type Network } from "./contract.ts";

const KOIOS: Record<Network, string> = {
  mainnet: "https://api.koios.rest/api/v1",
  preprod: "https://preprod.koios.rest/api/v1",
};

// Koios sends no Access-Control-Allow-Origin on real responses, so a browser must
// go through a same-origin proxy (`koios/<network>/...`, see claim/serve.ts).
let proxyBase: string | undefined;
/** In a browser, route Koios through a same-origin proxy at `${base}/<network>/<endpoint>`. */
export const useKoiosProxy = (base = "koios") => {
  proxyBase = base.replace(/\/$/, "");
};
const base = (network: Network) => (proxyBase !== undefined ? `${proxyBase}/${network}` : KOIOS[network]);

export class ChainBusyError extends Error {}

// Public Koios is rate limited per IP. A 429 arrives without CORS headers, so in a
// browser it surfaces as a network error ("Failed to fetch"). Both are retried
// with backoff; anything else fails at once.
async function koios<T>(network: Network, path: string, body?: unknown): Promise<T> {
  const delays = [1000, 2500, 5000, 10000];
  for (let attempt = 0; ; attempt++) {
    let status = 0;
    try {
      const r = await fetch(`${base(network)}/${path}`, {
        method: body ? "POST" : "GET",
        headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (r.ok) return (await r.json()) as T;
      status = r.status;
      if (status !== 429 && status < 500) throw new Error(`Koios ${path}: HTTP ${status}`);
    } catch (e) {
      if (status && status !== 429 && status < 500) throw e;
      // network error or CORS-masked 429: fall through to retry
    }
    if (attempt >= delays.length) throw new ChainBusyError(`Koios ${path}: busy after ${attempt + 1} attempts`);
    await new Promise((res) => setTimeout(res, delays[attempt]));
  }
}

interface KoiosUtxo {
  tx_hash: string;
  tx_index: number;
  address: string;
  value: string;
  asset_list: { policy_id: string; asset_name: string; quantity: string }[] | null;
  inline_datum: { bytes: string; value: any } | null;
  reference_script: { hash: string } | null;
}

export function toMeshUtxo(u: KoiosUtxo): UTxO {
  return {
    input: { txHash: u.tx_hash, outputIndex: u.tx_index },
    output: {
      address: u.address,
      amount: [
        { unit: "lovelace", quantity: u.value },
        ...(u.asset_list ?? []).map((a) => ({ unit: a.policy_id + a.asset_name, quantity: a.quantity })),
      ],
      plutusData: u.inline_datum?.bytes,
      scriptHash: u.reference_script?.hash,
    },
  };
}

/** Unspent outputs currently holding an asset, with inline datums decoded. */
export async function assetUtxos(network: Network, policy: string, name: string) {
  return koios<KoiosUtxo[]>(network, "asset_utxos", { _asset_list: [[policy, name]], _extended: true });
}

/** The single genuine treasury UTxO: the one holding the thread token. */
export async function treasuryUtxo(network: Network, nftPolicy: string, nftName: string) {
  const us = await assetUtxos(network, nftPolicy, nftName);
  if (us.length !== 1) throw new Error(`expected exactly one treasury UTxO, found ${us.length}`);
  const u = us[0];
  const claimed: string[] = (u.inline_datum?.value?.fields?.[0]?.list ?? []).map((x: any) => x.bytes);
  return { koios: u, utxo: toMeshUtxo(u), claimed };
}

/** The learner's Andamio global state (g<alias>) and the commitment for one course. */
export async function globalState(network: Network, accessPolicy: string, aliasHex: string, coursePolicy: string) {
  const us = await assetUtxos(network, accessPolicy, "67" + aliasHex);
  if (us.length !== 1) throw new Error(`global state for alias not found (${us.length} UTxOs)`);
  const u = us[0];
  const pairs: { k: { bytes: string }; v: { bytes: string } }[] = u.inline_datum?.value?.fields?.[1]?.map ?? [];
  const committed = pairs.find((p) => p.k.bytes === coursePolicy)?.v.bytes;
  return { koios: u, utxo: toMeshUtxo(u), committed };
}

interface KoiosTx {
  tx_hash: string;
  tx_timestamp: number;
  inputs: KoiosUtxo[];
  outputs: KoiosUtxo[];
  assets_minted: { policy_id: string; asset_name: string; quantity: string }[] | null;
}

const acceptedIn = (us: KoiosUtxo[], policy: string, name: string): string[] | undefined => {
  for (const u of us) {
    if (!(u.asset_list ?? []).some((a) => a.policy_id === policy && a.asset_name === name)) continue;
    const d = u.inline_datum?.value;
    if (!d) return undefined;
    const list = d.constructor === 0 ? d.fields[0].list : d.fields[2].list;
    return list.map((x: any) => x.bytes);
  }
  return undefined;
};

/**
 * Rebuild the credential list Andamio committed to the learner's global state.
 * Candidates come from the learner's course state history (the list held by the
 * state token when it was last burned by a claim, and its current list); the one
 * that reproduces the on-chain commitment wins. Returns undefined if none does.
 */
export async function claimedCredentials(
  network: Network,
  statePolicy: string,
  aliasHex: string,
  committed: string,
): Promise<string[] | undefined> {
  const hist = await koios<{ tx_hash: string }[]>(
    network,
    `asset_txs?_asset_policy=${statePolicy}&_asset_name=${aliasHex}&_history=true`,
  );
  if (hist.length === 0) return undefined;
  const txs = await koios<KoiosTx[]>(network, "tx_info", {
    _tx_hashes: hist.map((h) => h.tx_hash),
    _inputs: true,
    _assets: true,
    _scripts: true,
    _bytecode: false,
  });
  const candidates: string[][] = [];
  for (const t of txs.sort((a, b) => b.tx_timestamp - a.tx_timestamp)) {
    const burned = (t.assets_minted ?? []).some(
      (m) => m.policy_id === statePolicy && m.asset_name === aliasHex && BigInt(m.quantity) < 0n,
    );
    const list = burned ? acceptedIn(t.inputs, statePolicy, aliasHex) : acceptedIn(t.outputs, statePolicy, aliasHex);
    if (list) candidates.push(list, [...list].reverse());
  }
  return candidates.find((c) => matchesCommitment(c, statePolicy, committed));
}

/**
 * Live Plutus cost models [V1, V2, V3]. Mesh falls back to bundled defaults when a
 * fetcher cannot supply them, and those defaults lag the protocol (preprod V3 has
 * 350 parameters, Mesh's default 297), which breaks the script integrity hash.
 */
export async function costModels(network: Network): Promise<number[][]> {
  const [p] = await koios<{ cost_models: Record<string, number[]> }[]>(network, "epoch_params?order=epoch_no.desc&limit=1");
  const cm = p.cost_models;
  return [cm.PlutusV1, cm.PlutusV2, cm.PlutusV3];
}

/** Make a Mesh fetcher report the live cost models. */
export function withCostModels<F extends object>(fetcher: F, models: number[][]): F {
  (fetcher as any).fetchCostModels = async () => models;
  return fetcher;
}

/**
 * Script evaluation by Ogmios through Koios. Used in the browser, where the local
 * WebAssembly evaluator fails to initialise. Maps results the way Mesh's providers do.
 */
export class OgmiosEvaluator {
  private network: Network;
  constructor(network: Network) {
    this.network = network;
  }
  async evaluateTx(tx: string) {
    // Ogmios reports a failing script as HTTP 400 with a JSON-RPC error body, so read
    // the body rather than treating every non-2xx as a transport failure.
    const resp = await fetch(`${base(this.network)}/ogmios`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "evaluateTransaction", params: { transaction: { cbor: tx } } }),
    });
    if (resp.status === 429 || resp.status >= 500) throw new ChainBusyError(`Ogmios: HTTP ${resp.status}`);
    const r = (await resp.json()) as { result?: any[]; error?: { message: string; data?: unknown } };
    if (r.error) throw new Error(`script evaluation failed: ${r.error.message} ${JSON.stringify(r.error.data ?? "")}`);
    return (r.result ?? []).map((v: any) => ({
      index: v.validator.index,
      tag: v.validator.purpose.toUpperCase() === "PUBLISH" ? "CERT" : v.validator.purpose.toUpperCase(),
      budget: { mem: v.budget.memory, steps: v.budget.cpu },
    }));
  }
}
