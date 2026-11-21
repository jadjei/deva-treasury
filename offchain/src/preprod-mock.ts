// Preprod only. Stands in for Andamio so the full claim flow can be exercised:
// mints a mock access-token pair (u<alias> to the learner wallet, g<alias> to a
// stand-in global-state script address carrying a real commitment to four DEVA
// credentials), and writes config/preprod.json pointing the treasury at them.
//
//   node src/preprod-mock.ts --address addr_test1... [--alias deva_test_learner]
//
// Writes an unsigned transaction; sign it with the same preprod wallet.

import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  ForgeScript,
  KoiosProvider,
  MeshTxBuilder,
  deserializeAddress,
  resolveScriptHash,
  scriptAddress,
  serializeAddressObj,
} from "@meshsdk/core";
import { CLOSE_MS, DEVA_MODULES, NFT_NAME, RECOVER_AFTER_MS, REFUND, commitment, globalStateDatum } from "./contract.ts";

const { values } = parseArgs({ options: { address: { type: "string" }, alias: { type: "string" } } });
const address = values.address ?? "";
if (!address.startsWith("addr_test1")) throw new Error("--address must be a preprod address (addr_test1...)");
const aliasHex = Buffer.from(values.alias ?? "deva_test_learner").toString("hex");

// Mock Andamio identifiers. The access policy is a real native script owned by this wallet.
const forge = ForgeScript.withOneSignature(address);
const accessPolicy = resolveScriptHash(forge);
const coursePolicy = Buffer.from("mock-deva-course-policy-00000").toString("hex").slice(0, 56);
const statePolicy = Buffer.from("mock-deva-state-policy-000000").toString("hex").slice(0, 56);
const globalStateScript = Buffer.from("mock-global-state-script-0000").toString("hex").slice(0, 56);
const gsAddress = serializeAddressObj(scriptAddress(globalStateScript), 0);
const credentials = DEVA_MODULES.slice(0, 4);

const koios = new KoiosProvider("preprod");
// Leave the wallet's collateral UTxO (5 ADA, nothing else) untouched.
const isCollateral = (u: any) => u.output.amount.length === 1 && u.output.amount[0].quantity === "5000000";
const utxos = (await koios.fetchAddressUTxOs(address)).filter((u) => !isCollateral(u));
if (utxos.length === 0) throw new Error(`no UTxOs at ${address}; fund it from the preprod faucet first`);

const tx = await new MeshTxBuilder({ fetcher: koios })
  .setNetwork("preprod")
  .mint("1", accessPolicy, "75" + aliasHex)
  .mintingScript(forge)
  .mint("1", accessPolicy, "67" + aliasHex)
  .mintingScript(forge)
  .requiredSignerHash(deserializeAddress(address).pubKeyHash)
  .txOut(address, [
    { unit: "lovelace", quantity: "2000000" },
    { unit: accessPolicy + "75" + aliasHex, quantity: "1" },
  ])
  .txOut(gsAddress, [
    { unit: "lovelace", quantity: "2000000" },
    { unit: accessPolicy + "67" + aliasHex, quantity: "1" },
  ])
  .txOutInlineDatumValue(globalStateDatum(aliasHex, [[coursePolicy, commitment(credentials, "")]]), "JSON")
  .changeAddress(address)
  .selectUtxosFrom(utxos)
  .complete();

mkdirSync("out", { recursive: true });
mkdirSync("config", { recursive: true });
writeFileSync("out/preprod-mock.tx.json", JSON.stringify({ type: "Tx ConwayEra", description: "DEVA treasury preprod mock (unsigned)", cborHex: tx }, null, 2));
writeFileSync(
  "config/preprod.json",
  JSON.stringify(
    {
      network: "preprod",
      andamio: { coursePolicy, statePolicy, accessPolicy, globalStateScript },
      moduleHashes: DEVA_MODULES,
      required: 4,
      refundLovelace: Number(REFUND),
      closeMs: Number(CLOSE_MS),
      nftName: NFT_NAME,
      admins: [deserializeAddress(address).pubKeyHash],
      quorum: 1,
      recoveryKey: deserializeAddress(address).pubKeyHash,
      recoverAfterMs: Number(RECOVER_AFTER_MS),
      mock: { aliasHex, credentials },
    },
    null,
    2,
  ),
);
console.log("Unsigned mock transaction: out/preprod-mock.tx.json");
console.log("Config written: config/preprod.json (admins: this wallet only, quorum 1, preprod only)");
