// Live read-only check against mainnet Koios: rebuild a real learner's committed credentials.
import { globalState, claimedCredentials } from "../src/chain.ts";
import { MAINNET_ANDAMIO } from "../src/contract.ts";
const alias = Buffer.from(process.argv[2] ?? "Musa_Ridwan_Itopa").toString("hex");
const g = await globalState("mainnet", MAINNET_ANDAMIO.accessPolicy, alias, MAINNET_ANDAMIO.coursePolicy);
console.log("g utxo", g.utxo.input.txHash.slice(0, 8), "committed", g.committed?.slice(0, 12));
const creds = await claimedCredentials("mainnet", MAINNET_ANDAMIO.statePolicy, alias, g.committed!);
console.log("credentials", creds?.map((c) => c.slice(0, 8)) ?? "NOT FOUND");
