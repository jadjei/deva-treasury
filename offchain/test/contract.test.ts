import { test } from "node:test";
import assert from "node:assert/strict";
import { MAINNET_ANDAMIO, neverClaimed, commitment, matchesCommitment, treasuryScript, nftScript, DEVA_MODULES, NFT_NAME, REFUND, CLOSE_MS } from "../src/contract.ts";

const m000 = DEVA_MODULES[0];

test("commitment matches mainnet: Musa after claiming 000 (state token burned)", () => {
  assert.equal(commitment([m000], ""), "2f4280ba000fa1ec05f764eb4d49fb6a4e8b3abab4b2e7db7ad3056306a5bcaf");
});

test("commitment matches mainnet: Musa after re-enrolling (state token minted)", () => {
  assert.equal(commitment([m000], MAINNET_ANDAMIO.statePolicy), "b458ef5495044667d8426bd7e4122018d433e8c50a0d49ece19221d5aee754ff");
});

test("matchesCommitment rejects an inflated list", () => {
  assert.equal(matchesCommitment([m000, DEVA_MODULES[1]], MAINNET_ANDAMIO.statePolicy,
    "2f4280ba000fa1ec05f764eb4d49fb6a4e8b3abab4b2e7db7ad3056306a5bcaf"), false);
});

test("scripts apply parameters and produce stable hashes", () => {
  const p = {
    network: "mainnet" as const,
    seed: { txHash: "00".repeat(32), outputIndex: 0 },
    nftName: NFT_NAME, ...MAINNET_ANDAMIO, moduleHashes: DEVA_MODULES, required: 4,
    refund: REFUND, closeMs: CLOSE_MS, admins: ["aa".repeat(28), "bb".repeat(28), "cc".repeat(28)], quorum: 2,
    recoveryKey: "dd".repeat(28), recoverAfterMs: 1_814_313_600_000n,
  };
  const t = treasuryScript(p);
  assert.match(t.hash, /^[0-9a-f]{56}$/);
  assert.equal(t.address.startsWith("addr1w"), true);
  assert.equal(treasuryScript(p).hash, t.hash);
  assert.notEqual(nftScript({ seed: { txHash: "11".repeat(32), outputIndex: 0 } }).policyId, t.nft.policyId);
});

import blueprint from "../../plutus.json" with { type: "json" };

test("plutus.json is current: validator parameters match what the off-chain code applies", () => {
  const spend = blueprint.validators.find((v) => v.title === "treasury.treasury.spend")!;
  assert.deepEqual(
    (spend as any).parameters.map((p: any) => p.title),
    ["nft_policy", "nft_name", "course_policy", "state_policy", "access_policy", "global_state_script",
     "module_hashes", "required", "refund", "close_ms", "admins", "quorum", "recovery_key", "recover_after_ms"],
  );
});

test("neverClaimed recognises a mainnet learner with no claims (Sunshine, 5a7f008f)", () => {
  assert.equal(neverClaimed(MAINNET_ANDAMIO.statePolicy, "7c94e5b96e3fdac8e8e813ab345351cd9b5bfe7f34441ec13ec19370b5057ff2"), true);
  assert.equal(neverClaimed(MAINNET_ANDAMIO.statePolicy, "2f4280ba000fa1ec05f764eb4d49fb6a4e8b3abab4b2e7db7ad3056306a5bcaf"), false);
});
