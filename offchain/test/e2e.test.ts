// End to end, offline: the real compiled scripts run in Mesh's evaluator against
// a synthetic chain. A script failure makes `complete()` throw.

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  OfflineFetcher,
  resolveTxHash,
  serializeAddressObj,
  serializeData,
  pubKeyAddress,
  scriptAddress,
  type UTxO,
} from "@meshsdk/core";
import { OfflineEvaluator } from "@meshsdk/core-csl";
import {
  DEVA_MODULES,
  NFT_NAME,
  REFUND,
  commitment,
  globalStateDatum,
  treasuryDatum,
  treasuryScript,
  type TreasuryParams,
} from "../src/contract.ts";
import { buildClaim, buildClose, buildDeploy, buildRecover } from "../src/tx.ts";

const NET = "preprod" as const;
const h = (b: string, n = 28) => b.repeat(n).slice(0, n * 2);
const adminA = h("a1"), adminB = h("b2"), adminC = h("c3");
const learnerKey = h("d4");
const mock = {
  coursePolicy: h("e5"),
  statePolicy: h("f6"),
  accessPolicy: h("07"),
  globalStateScript: h("18"),
};
const adminAddr = serializeAddressObj(pubKeyAddress(adminA), 0);
const learnerAddr = serializeAddressObj(pubKeyAddress(learnerKey), 0);
const gsAddr = serializeAddressObj(scriptAddress(mock.globalStateScript), 0);
const aliasHex = Buffer.from("test_learner").toString("hex");
const now = Date.UTC(2026, 11, 1);

const seed: UTxO = {
  input: { txHash: h("01", 32), outputIndex: 0 },
  output: { address: adminAddr, amount: [{ unit: "lovelace", quantity: "500000000" }] },
};
const adminCollateral: UTxO = {
  input: { txHash: h("02", 32), outputIndex: 0 },
  output: { address: adminAddr, amount: [{ unit: "lovelace", quantity: "10000000" }] },
};

const params: TreasuryParams = {
  network: NET,
  seed: seed.input,
  nftName: NFT_NAME,
  ...mock,
  moduleHashes: DEVA_MODULES,
  required: 4,
  refund: REFUND,
  closeMs: BigInt(Date.UTC(2027, 2, 31, 23, 59, 59)),
  admins: [adminA, adminB, adminC],
  quorum: 2,
  recoveryKey: adminA,
  recoverAfterMs: BigInt(Date.UTC(2027, 5, 30)),
};
const t = treasuryScript(params);

function world(credentials: string[], committedCredentials = credentials) {
  const fetcher = new OfflineFetcher(NET);
  const userToken: UTxO = {
    input: { txHash: h("03", 32), outputIndex: 0 },
    output: {
      address: learnerAddr,
      amount: [
        { unit: "lovelace", quantity: "2000000" },
        { unit: mock.accessPolicy + "75" + aliasHex, quantity: "1" },
      ],
    },
  };
  const learnerFunds: UTxO = {
    input: { txHash: h("04", 32), outputIndex: 0 },
    output: { address: learnerAddr, amount: [{ unit: "lovelace", quantity: "20000000" }] },
  };
  const gs: UTxO = {
    input: { txHash: h("05", 32), outputIndex: 0 },
    output: {
      address: gsAddr,
      amount: [
        { unit: "lovelace", quantity: "2000000" },
        { unit: mock.accessPolicy + "67" + aliasHex, quantity: "1" },
      ],
    },
  };
  return { fetcher, userToken, learnerFunds, gs, credentials, committed: commitment(committedCredentials, "") };
}

async function deployed() {
  const fetcher = new OfflineFetcher(NET);
  fetcher.addUTxOs([seed, adminCollateral]);
  const evaluator = new OfflineEvaluator(fetcher, NET);
  const { tx } = await buildDeploy(
    params,
    { walletUtxos: [seed], collateral: adminCollateral, changeAddress: adminAddr, pot: 240_000_000n },
    { fetcher, evaluator },
  );
  const treasury: UTxO = {
    input: { txHash: resolveTxHash(tx), outputIndex: 0 },
    output: {
      address: t.address,
      amount: [
        { unit: "lovelace", quantity: "240000000" },
        { unit: t.nft.policyId + NFT_NAME, quantity: "1" },
      ],
    },
  };
  return { tx, treasury };
}

async function claim(credentials: string[], opts: { committed?: string[]; claimed?: string[]; nowMs?: number } = {}) {
  const { treasury } = await deployed();
  const w = world(credentials, opts.committed ?? credentials);
  treasury.output.plutusData = toCbor(treasuryDatum(opts.claimed ?? []));
  w.gs.output.plutusData = toCbor(globalStateDatum(aliasHex, [[mock.coursePolicy, w.committed]]));
  w.fetcher.addUTxOs([treasury, w.gs, w.userToken, w.learnerFunds]);
  const evaluator = new OfflineEvaluator(w.fetcher, NET);
  return buildClaim(
    params,
    {
      treasury,
      claimed: opts.claimed ?? [],
      globalState: w.gs,
      userToken: w.userToken,
      walletUtxos: [w.learnerFunds],
      collateral: w.learnerFunds,
      changeAddress: learnerAddr,
      aliasHex,
      credentials,
      nowMs: opts.nowMs ?? now,
    },
    { fetcher: w.fetcher, evaluator },
  );
}

const toCbor = (d: any) => serializeData(d, "JSON");

const four = DEVA_MODULES.slice(0, 4);

/** The transaction must be refused by the validator itself, not by a crash elsewhere. */
async function rejectsByScript(f: () => Promise<unknown>) {
  await assert.rejects(f, (e: Error) => {
    assert.match(e.message, /Evaluate redeemers failed/);
    // a decoding failure means the test is wired wrong, not that the validator refused
    assert.doesNotMatch(e.message, /malloc|not a function|deserialise/);
    if (process.env.SHOW_REJECTIONS) console.log(e.message.slice(0, 300));
    return true;
  });
}

describe("deploy", () => {
  test("mints the thread token and locks the pot", async () => {
    const { tx } = await deployed();
    assert.ok(tx.length > 100);
  });
});

describe("claim", () => {
  test("succeeds with four committed credentials", async () => {
    assert.ok((await claim(four)).length > 100);
  });
  test("fails with three credentials", async () => {
    await rejectsByScript(() => claim(DEVA_MODULES.slice(0, 3)));
  });
  test("fails when the list is not what Andamio committed", async () => {
    await rejectsByScript(() => claim(four, { committed: DEVA_MODULES.slice(0, 3) }));
  });
  test("fails for an alias already refunded", async () => {
    await rejectsByScript(() => claim(four, { claimed: [aliasHex] }));
  });
});

describe("close", () => {
  test("two admin signatures burn the token and release the pot", async () => {
    const { treasury } = await deployed();
    treasury.output.plutusData = toCbor(treasuryDatum([]));
    const fetcher = new OfflineFetcher(NET);
    fetcher.addUTxOs([treasury, seed, adminCollateral]);
    const tx = await buildClose(
      params,
      { treasury, signers: [adminA, adminB], walletUtxos: [adminCollateral], collateral: adminCollateral, payTo: adminAddr },
      { fetcher, evaluator: new OfflineEvaluator(fetcher, NET) },
    );
    assert.ok(tx.length > 100);
  });
});

describe("recover", () => {
  test("after the recovery date the recovery key alone sweeps the pot", async () => {
    const { treasury } = await deployed();
    treasury.output.plutusData = toCbor(treasuryDatum([]));
    const fetcher = new OfflineFetcher(NET);
    fetcher.addUTxOs([treasury, seed, adminCollateral]);
    const tx = await buildRecover(
      params,
      { treasury, walletUtxos: [adminCollateral], collateral: adminCollateral, payTo: adminAddr, nowMs: Date.UTC(2027, 6, 1) },
      { fetcher, evaluator: new OfflineEvaluator(fetcher, NET) },
    );
    assert.ok(tx.length > 100);
  });
  test("refused before the recovery date", async () => {
    const { treasury } = await deployed();
    await assert.rejects(() =>
      buildRecover(params, { treasury, walletUtxos: [adminCollateral], collateral: adminCollateral, payTo: adminAddr, nowMs: Date.UTC(2027, 5, 29) }),
    /recovery is not open/);
  });
});
