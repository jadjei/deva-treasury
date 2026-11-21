// Transaction builders. They return unsigned transaction CBOR; signing happens in
// the wallet (claim page) or with the admin keys (deploy, close). No keys here.

import { MeshTxBuilder, resolveSlotNo, type IEvaluator, type IFetcher, type UTxO } from "@meshsdk/core";
import {
  adminRedeemer,
  recoverRedeemer,
  claimRedeemer,
  treasuryDatum,
  treasuryScript,
  type TreasuryParams,
} from "./contract.ts";

interface Env {
  fetcher?: IFetcher;
  evaluator?: IEvaluator;
}

const builder = (p: TreasuryParams, env: Env) =>
  new MeshTxBuilder({
    fetcher: env.fetcher,
    evaluator: env.evaluator,
    verbose: false,
  }).setNetwork(p.network);

const lovelace = (u: UTxO) => BigInt(u.output.amount.find((a) => a.unit === "lovelace")!.quantity);

/** Mint the thread token from the seed UTxO and lock the pot with an empty claimed list. */
export async function buildDeploy(
  p: TreasuryParams,
  a: { walletUtxos: UTxO[]; collateral: UTxO; changeAddress: string; pot: bigint },
  env: Env = {},
) {
  const t = treasuryScript(p);
  const seed = a.walletUtxos.find(
    (u) => u.input.txHash === p.seed.txHash && u.input.outputIndex === p.seed.outputIndex,
  );
  if (!seed) throw new Error("seed UTxO is not in the wallet");
  const tx = builder(p, env)
    .txIn(seed.input.txHash, seed.input.outputIndex, seed.output.amount, seed.output.address)
    .mintPlutusScriptV3()
    .mint("1", t.nft.policyId, p.nftName)
    .mintingScript(t.nft.code)
    .mintRedeemerValue({ constructor: 0, fields: [] }, "JSON")
    .txOut(t.address, [
      { unit: "lovelace", quantity: a.pot.toString() },
      { unit: t.nft.policyId + p.nftName, quantity: "1" },
    ])
    .txOutInlineDatumValue(treasuryDatum([]), "JSON")
    .txInCollateral(
      a.collateral.input.txHash,
      a.collateral.input.outputIndex,
      a.collateral.output.amount,
      a.collateral.output.address,
    )
    .changeAddress(a.changeAddress)
    .selectUtxosFrom(a.walletUtxos);
  return { tx: await tx.complete(), treasury: t };
}

/** A learner's refund claim. The refund lands in the learner's change output. */
export async function buildClaim(
  p: TreasuryParams,
  a: {
    treasury: UTxO;
    claimed: string[];
    globalState: UTxO;
    userToken: UTxO;
    walletUtxos: UTxO[];
    collateral: UTxO;
    changeAddress: string;
    aliasHex: string;
    credentials: string[];
    nowMs: number;
  },
  env: Env = {},
) {
  const t = treasuryScript(p);
  const nftUnit = t.nft.policyId + p.nftName;
  const remaining = lovelace(a.treasury) - p.refund;
  // Valid for 15 minutes, and never past the claim close.
  const upperMs = Math.min(a.nowMs + 15 * 60_000, Number(p.closeMs));
  const tx = builder(p, env)
    .spendingPlutusScriptV3()
    .txIn(a.treasury.input.txHash, a.treasury.input.outputIndex, a.treasury.output.amount, a.treasury.output.address)
    .txInInlineDatumPresent()
    .txInRedeemerValue(claimRedeemer(a.aliasHex, a.credentials), "JSON")
    .txInScript(t.code)
    .readOnlyTxInReference(a.globalState.input.txHash, a.globalState.input.outputIndex)
    .txIn(a.userToken.input.txHash, a.userToken.input.outputIndex, a.userToken.output.amount, a.userToken.output.address)
    .txOut(t.address, [
      { unit: "lovelace", quantity: remaining.toString() },
      { unit: nftUnit, quantity: "1" },
    ])
    .txOutInlineDatumValue(treasuryDatum([a.aliasHex, ...a.claimed]), "JSON")
    .invalidHereafter(Number(resolveSlotNo(p.network, upperMs)))
    .txInCollateral(
      a.collateral.input.txHash,
      a.collateral.input.outputIndex,
      a.collateral.output.amount,
      a.collateral.output.address,
    )
    .changeAddress(a.changeAddress)
    .selectUtxosFrom(a.walletUtxos);
  return tx.complete();
}

/** Admin close: 2 of 3 sign, the thread token is burned and the pot is paid out. */
export async function buildClose(
  p: TreasuryParams,
  a: { treasury: UTxO; signers: string[]; walletUtxos: UTxO[]; collateral: UTxO; payTo: string },
  env: Env = {},
) {
  const t = treasuryScript(p);
  let tx = builder(p, env)
    .spendingPlutusScriptV3()
    .txIn(a.treasury.input.txHash, a.treasury.input.outputIndex, a.treasury.output.amount, a.treasury.output.address)
    .txInInlineDatumPresent()
    .txInRedeemerValue(adminRedeemer(), "JSON")
    .txInScript(t.code)
    .mintPlutusScriptV3()
    .mint("-1", t.nft.policyId, p.nftName)
    .mintingScript(t.nft.code)
    .mintRedeemerValue({ constructor: 0, fields: [] }, "JSON")
    .txInCollateral(
      a.collateral.input.txHash,
      a.collateral.input.outputIndex,
      a.collateral.output.amount,
      a.collateral.output.address,
    );
  for (const s of a.signers) tx = tx.requiredSignerHash(s);
  return tx.changeAddress(a.payTo).selectUtxosFrom(a.walletUtxos).complete();
}

/** Recovery: after recoverAfterMs, the recovery key alone sweeps the pot and burns the token. */
export async function buildRecover(
  p: TreasuryParams,
  a: { treasury: UTxO; walletUtxos: UTxO[]; collateral: UTxO; payTo: string; nowMs: number },
  env: Env = {},
) {
  if (a.nowMs < Number(p.recoverAfterMs)) throw new Error("recovery is not open until " + new Date(Number(p.recoverAfterMs)).toISOString());
  const t = treasuryScript(p);
  return builder(p, env)
    .spendingPlutusScriptV3()
    .txIn(a.treasury.input.txHash, a.treasury.input.outputIndex, a.treasury.output.amount, a.treasury.output.address)
    .txInInlineDatumPresent()
    .txInRedeemerValue(recoverRedeemer(), "JSON")
    .txInScript(t.code)
    .mintPlutusScriptV3()
    .mint("-1", t.nft.policyId, p.nftName)
    .mintingScript(t.nft.code)
    .mintRedeemerValue({ constructor: 0, fields: [] }, "JSON")
    .invalidBefore(Number(resolveSlotNo(p.network, a.nowMs)) )
    .requiredSignerHash(p.recoveryKey)
    .txInCollateral(a.collateral.input.txHash, a.collateral.input.outputIndex, a.collateral.output.amount, a.collateral.output.address)
    .changeAddress(a.payTo)
    .selectUtxosFrom(a.walletUtxos)
    .complete();
}
