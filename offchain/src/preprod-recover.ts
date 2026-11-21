// Preprod only: build (never sign) the recovery sweep for the current preprod treasury.
// Valid only after recoverAfterMs; signed by the recovery key in the sign page.
//
//   node src/preprod-recover.ts --address addr_test1...

import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { KoiosProvider } from "@meshsdk/core";
import { OfflineEvaluator } from "@meshsdk/core-csl";
import { costModels, treasuryUtxo, withCostModels } from "./chain.ts";
import { buildRecover } from "./tx.ts";

const { values } = parseArgs({ options: { address: { type: "string" } } });
const address = values.address ?? "";
const d = JSON.parse(readFileSync("out/preprod-deploy.json", "utf8"));
if (d.network !== "preprod") throw new Error("preprod only");
const p = { ...d.params, refund: BigInt(d.params.refund), closeMs: BigInt(d.params.closeMs), recoverAfterMs: BigInt(d.params.recoverAfterMs) };
const koios = withCostModels(new KoiosProvider("preprod"), await costModels("preprod"));
const utxos = await koios.fetchAddressUTxOs(address);
const collateral = utxos.find((u) => u.output.amount.length === 1 && u.output.amount[0].quantity === "5000000") ?? utxos[0];
const t = await treasuryUtxo("preprod", d.nftPolicy, d.nftName);
const tx = await buildRecover(
  p,
  { treasury: t.utxo, walletUtxos: utxos.filter((u) => u !== collateral), collateral, payTo: address, nowMs: Date.now() },
  { fetcher: koios, evaluator: new OfflineEvaluator(koios, "preprod") },
);
writeFileSync("out/preprod-recover.tx.json", JSON.stringify({ type: "Tx ConwayEra", description: "DEVA treasury preprod recovery (unsigned)", cborHex: tx }, null, 2));
console.log("Unsigned recovery transaction: out/preprod-recover.tx.json");
