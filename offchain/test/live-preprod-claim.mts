// Build (never sign) the mock learner's claim against live preprod state, with
// scripts evaluated by Ogmios via Koios. Success = the validator accepts it on chain state.
import { readFileSync } from "node:fs";
import { KoiosProvider } from "@meshsdk/core";
import { OgmiosEvaluator, costModels, globalState, treasuryUtxo, withCostModels } from "../src/chain.ts";
import { buildClaim } from "../src/tx.ts";

const d = JSON.parse(readFileSync("out/preprod-deploy.json", "utf8"));
const c = JSON.parse(readFileSync("config/preprod.json", "utf8"));
const p = { ...d.params, refund: BigInt(d.params.refund), closeMs: BigInt(d.params.closeMs) };
const address = process.argv[2];
const koios = withCostModels(new KoiosProvider("preprod"), await costModels("preprod"));
const utxos = await koios.fetchAddressUTxOs(address);
const unit = p.accessPolicy + "75" + c.mock.aliasHex;
const userToken = utxos.find((u) => u.output.amount.some((a) => a.unit === unit))!;
const collateral = utxos.find((u) => u.output.amount.length === 1 && u.output.amount[0].quantity === "5000000")!;
const t = await treasuryUtxo("preprod", d.nftPolicy, d.nftName);
const g = await globalState("preprod", p.accessPolicy, c.mock.aliasHex, p.coursePolicy);
const tx = await buildClaim(p, {
  treasury: t.utxo, claimed: t.claimed, globalState: g.utxo, userToken,
  walletUtxos: utxos.filter((u) => u !== userToken && u !== collateral), collateral,
  changeAddress: address, aliasHex: c.mock.aliasHex, credentials: c.mock.credentials, nowMs: Date.now(),
}, { fetcher: koios, evaluator: new OgmiosEvaluator("preprod") as any });
console.log("claim built and accepted by the validator under Ogmios evaluation:", tx.length / 2, "bytes");
