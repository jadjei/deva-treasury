// Contract parameters, script application and Plutus data shapes for the DEVA treasury.
// Everything here is pure: no network, no keys.

import {
  applyParamsToScript,
  resolveDataHash,
  resolveScriptHash,
  serializePlutusScript,
} from "@meshsdk/core";
import { blake2b } from "@noble/hashes/blake2b";
import blueprint from "../../plutus.json" with { type: "json" };

export type Network = "mainnet" | "preprod";

export interface TreasuryParams {
  network: Network;
  seed: { txHash: string; outputIndex: number }; // UTxO consumed by the one-shot NFT mint
  nftName: string; // hex
  coursePolicy: string;
  statePolicy: string;
  accessPolicy: string;
  globalStateScript: string;
  moduleHashes: string[];
  required: number;
  refund: bigint; // lovelace
  closeMs: bigint; // POSIX ms
  admins: string[]; // payment key hashes
  quorum: number;
  recoveryKey: string; // payment key hash allowed to sweep after recoverAfterMs
  recoverAfterMs: bigint; // POSIX ms
}

// The nine DEVA module SLT hashes, as minted in 5fc25c42.
export const DEVA_MODULES = [
  "3eca72cb353075b57a901f812731b473517cacff576e3ac44adffcdcc1350835", // 000
  "045b40e8256615816e7ecb0f8993e5d7c80e5e848de7fa4ebd51ef1a6ccb73c2", // 100
  "41b73cc7218926a6cc40a0f0d6526971bca9933f754873b2a1f4c4fff750e0bf", // 200
  "16776e0d7ba524430ac1d5023c0e6715a26e7f9dda24ff1ffcbb76d70d6b0dfd", // 300
  "9d8d35c31d5b67ddfee710ab164494bd49f866865b065b1b6dc0537c3bf96621", // 400
  "0293f89f2983fbb407cf34bbbe2c538a7b93a3acf9b56ec6096ee7806f367bb8", // 500
  "8a8c3857d88941adbdeb8058487d46f060092516bb6b4d192e9e184297d55419", // 600
  "9ec3220894789dca6e5dd95f3aa060829deaa982dae7389468deacf3fb001f29", // 700
  "b4b03462b513f0b829206828fc8b9e1c2b7fbcc6a312930e5999342296593b4c", // 800
];

export const MAINNET_ANDAMIO = {
  coursePolicy: "0d597fc9606dcc2dbe2b4ad355fe5d2b84d748a9389ae262a85c354c",
  statePolicy: "571ba17b95fc172fa84a7da67ee22be0847cfd74c6dbff24d101d0e3",
  accessPolicy: "ff5d0640b5a2717646d3f3151d100d57d194fdfa88cacf03f9edc568",
  globalStateScript: "950517fd5e55d0a377fb598916dfb979db56a2ddda3d59bd205fb578",
};

export const NFT_NAME = Buffer.from("devatreasury").toString("hex");
export const REFUND = 20_000_000n;
export const CLOSE_MS = 1_806_537_599_000n; // 31 Mar 2027 23:59:59 UTC
export const RECOVER_AFTER_MS = 1_814_313_600_000n; // 30 Jun 2027 00:00:00 UTC

const compiled = (title: string) => {
  const v = blueprint.validators.find((x) => x.title === title);
  if (!v) throw new Error(`validator ${title} missing from plutus.json; run aiken build`);
  return v.compiledCode;
};

const bytes = (hex: string) => ({ bytes: hex });
// Every integer here is far below 2^53, so a JS number is exact.
const int = (n: number | bigint) => {
  if (BigInt(n) > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`integer too large: ${n}`);
  return { int: Number(n) };
};

export function outputReference(seed: { txHash: string; outputIndex: number }) {
  return { constructor: 0, fields: [bytes(seed.txHash), int(seed.outputIndex)] };
}

export function nftScript(p: Pick<TreasuryParams, "seed">) {
  const code = applyParamsToScript(compiled("treasury_nft.treasury_nft.mint"), [outputReference(p.seed)], "JSON");
  return { code, version: "V3" as const, policyId: resolveScriptHash(code, "V3") };
}

export function treasuryScript(p: TreasuryParams) {
  const nft = nftScript(p);
  const params = [
    bytes(nft.policyId),
    bytes(p.nftName),
    bytes(p.coursePolicy),
    bytes(p.statePolicy),
    bytes(p.accessPolicy),
    bytes(p.globalStateScript),
    { list: p.moduleHashes.map(bytes) },
    int(p.required),
    int(p.refund),
    int(p.closeMs),
    { list: p.admins.map(bytes) },
    int(p.quorum),
    bytes(p.recoveryKey),
    int(p.recoverAfterMs),
  ];
  const code = applyParamsToScript(compiled("treasury.treasury.spend"), params, "JSON");
  const hash = resolveScriptHash(code, "V3");
  const { address } = serializePlutusScript(
    { code, version: "V3" },
    undefined,
    p.network === "mainnet" ? 1 : 0,
  );
  return { code, version: "V3" as const, hash, address, nft };
}

// --- Plutus data ---------------------------------------------------------

export const treasuryDatum = (claimed: string[]) => ({ constructor: 0, fields: [{ list: claimed.map(bytes) }] });

export const claimRedeemer = (aliasHex: string, credentials: string[]) => ({
  constructor: 0,
  fields: [bytes(aliasHex), { list: credentials.map(bytes) }],
});

export const adminRedeemer = () => ({ constructor: 1, fields: [] });

export const recoverRedeemer = () => ({ constructor: 2, fields: [] });

export const globalStateDatum = (aliasHex: string, states: [string, string][]) => ({
  constructor: 0,
  fields: [bytes(aliasHex), { map: states.map(([k, v]) => ({ k: bytes(k), v: bytes(v) })) }],
});

// --- Andamio global-state commitment (plumbline-global-state hash_local_state) ---

const hex = (u: Uint8Array) => Buffer.from(u).toString("hex");
const b2b = (h: string) => hex(blake2b(Buffer.from(h, "hex"), { dkLen: 32 }));

/** blake2b_256(blake2b_256(serialise(credentials)) ++ cs), cs = "" while the state token is burned. */
export function commitment(credentials: string[], stateCs: string): string {
  const dataHash = resolveDataHash({ list: credentials.map(bytes) }, "JSON");
  return b2b(dataHash + stateCs);
}

export function matchesCommitment(credentials: string[], statePolicy: string, committed: string): boolean {
  return commitment(credentials, "") === committed || commitment(credentials, statePolicy) === committed;
}

/** Andamio's value for a learner enrolled on the course who has claimed nothing yet. */
export const neverClaimed = (statePolicy: string, committed: string) => b2b(statePolicy) === committed;

export const countProgrammeModules = (credentials: string[], modules: string[]) =>
  new Set(credentials.filter((c) => modules.includes(c))).size;
