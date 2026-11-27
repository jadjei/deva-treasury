// Deploy and verify the DEVA treasury. Never signs: `build` writes an unsigned
// transaction for the admin wallet or the airgapped cardano-cli to sign.
//
//   node src/deploy.ts build  --config config/preprod.json --address addr_test1... --pot 242
//   node src/deploy.ts verify --deployment out/preprod-deploy.json

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { parseArgs } from "node:util";
import { KoiosProvider, resolveTxHash, type UTxO } from "@meshsdk/core";
import { OfflineEvaluator } from "@meshsdk/core-csl";
import { treasuryScript, type Network, type TreasuryParams } from "./contract.ts";
import { costModels, treasuryUtxo, withCostModels } from "./chain.ts";
import { buildDeploy } from "./tx.ts";

interface Config {
  network: Network;
  andamio: { coursePolicy: string; statePolicy: string; accessPolicy: string; globalStateScript: string };
  moduleHashes: string[];
  required: number;
  refundLovelace: number;
  closeMs: number;
  nftName: string;
  admins: string[];
  quorum: number;
  recoveryKey: string;
  recoverAfterMs: number;
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: "string" },
    address: { type: "string" },
    seed: { type: "string" },
    pot: { type: "string" },
    deployment: { type: "string" },
    out: { type: "string" },
  },
});

const lovelaceOf = (u: UTxO) => BigInt(u.output.amount.find((a) => a.unit === "lovelace")!.quantity);
const adaOnly = (u: UTxO) => u.output.amount.length === 1;

function paramsFrom(c: Config, seed: TreasuryParams["seed"]): TreasuryParams {
  if (new Set(c.admins).size !== c.admins.length) throw new Error("admins contains a duplicate key");
  if (c.quorum < 1 || c.quorum > c.admins.length) throw new Error(`quorum ${c.quorum} impossible with ${c.admins.length} admins`);
  if (!/^[0-9a-f]{56}$/.test(c.recoveryKey ?? "")) throw new Error("recoveryKey must be a 28-byte payment key hash");
  if (c.recoverAfterMs <= c.closeMs) throw new Error("recoverAfterMs must be after closeMs");
  return {
    network: c.network,
    seed,
    nftName: c.nftName,
    ...c.andamio,
    moduleHashes: c.moduleHashes,
    required: c.required,
    refund: BigInt(c.refundLovelace),
    closeMs: BigInt(c.closeMs),
    admins: c.admins,
    quorum: c.quorum,
    recoveryKey: c.recoveryKey,
    recoverAfterMs: BigInt(c.recoverAfterMs),
  };
}

async function build() {
  const c: Config = JSON.parse(readFileSync(values.config!, "utf8"));
  const address = values.address ?? "";
  const pot = BigInt(Math.round(Number(values.pot) * 1e6));
  if (!address || !pot) throw new Error("--address and --pot are required");
  const koios = withCostModels(new KoiosProvider(c.network === "mainnet" ? "api" : "preprod"), await costModels(c.network));
  const all = await koios.fetchAddressUTxOs(address);
  if (all.length === 0) throw new Error(`no UTxOs at ${address}`);
  // A 5 ADA pure-ADA UTxO is the wallet's collateral: use it as collateral, never spend it.
  const isCollateral = (u: UTxO) => adaOnly(u) && lovelaceOf(u) === 5_000_000n;
  const walletCollateral = all.find(isCollateral);
  const utxos = all.filter((u) => !isCollateral(u));

  const seedUtxo = values.seed
    ? utxos.find((u) => `${u.input.txHash}#${u.input.outputIndex}` === values.seed)
    : utxos.filter(adaOnly).sort((a, b) => Number(lovelaceOf(b) - lovelaceOf(a)))[0];
  if (!seedUtxo) throw new Error("seed UTxO not found at the address");
  const collateral =
    walletCollateral ?? utxos.find((u) => adaOnly(u) && u !== seedUtxo && lovelaceOf(u) >= 5_000_000n) ?? seedUtxo;

  const p = paramsFrom(c, seedUtxo.input);
  const { tx, treasury } = await buildDeploy(
    p,
    { walletUtxos: utxos, collateral, changeAddress: address, pot },
    { fetcher: koios, evaluator: new OfflineEvaluator(koios, c.network) },
  );

  mkdirSync("out", { recursive: true });
  // --out keeps a second treasury on the same network from overwriting the first record.
  const stem = values.out ?? `out/${c.network}-deploy`;
  const record = {
    network: c.network,
    params: { ...p, refund: p.refund.toString(), closeMs: p.closeMs.toString(), recoverAfterMs: p.recoverAfterMs.toString() },
    treasuryAddress: treasury.address,
    treasuryScriptHash: treasury.hash,
    nftPolicy: treasury.nft.policyId,
    nftName: p.nftName,
    pot: pot.toString(),
    deployTxHash: resolveTxHash(tx),
  };
  writeFileSync(`${stem}.json`, JSON.stringify(record, null, 2));
  writeFileSync(`${stem}.tx.json`, JSON.stringify({ type: "Tx ConwayEra", description: "Treasury deploy (unsigned)", cborHex: tx }, null, 2));
  console.log(JSON.stringify({ ...record, params: undefined }, null, 2));
  console.log(`\nUnsigned transaction: ${stem}.tx.json`);
  console.log("Sign it in the admin wallet (or cardano-cli on the airgap), submit, then run verify.");
}

async function verify() {
  const d = JSON.parse(readFileSync(values.deployment!, "utf8"));
  const p: TreasuryParams = { ...d.params, refund: BigInt(d.params.refund), closeMs: BigInt(d.params.closeMs), recoverAfterMs: BigInt(d.params.recoverAfterMs) };
  const t = treasuryScript(p);
  const checks: [string, boolean][] = [];
  checks.push(["script hash recomputed locally matches the record", t.hash === d.treasuryScriptHash]);
  checks.push(["NFT policy recomputed locally matches the record", t.nft.policyId === d.nftPolicy]);
  const tu = await treasuryUtxo(p.network, d.nftPolicy, d.nftName);
  checks.push(["exactly one UTxO holds the thread token", true]);
  checks.push(["it sits at the treasury address", tu.utxo.output.address === t.address]);
  checks.push(["its datum is an empty claimed list", tu.claimed.length === 0 && tu.koios.inline_datum !== null]);
  checks.push(["it holds at least the pot", lovelaceOf(tu.utxo) >= BigInt(d.pot)]);
  checks.push(["it was created by the recorded deploy tx", tu.utxo.input.txHash === d.deployTxHash]);
  for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (checks.some(([, ok]) => !ok)) process.exit(1);
  console.log(`\nTreasury live at ${t.address}`);
}

const cmd = positionals[0];
if (cmd === "build") await build();
else if (cmd === "verify") await verify();
else {
  console.error("usage: node src/deploy.ts build --config <file> --address <addr> --pot <ADA> [--seed txhash#ix] [--out out/<stem>]\n       node src/deploy.ts verify --deployment out/<network>-deploy.json");
  process.exit(2);
}
