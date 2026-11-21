// Development-only signer for the prepared preprod transactions (out/preprod-*.tx.json).
import { BrowserWallet } from "@meshsdk/core";

const log = (s: string) => (document.getElementById("log")!.textContent = s);
const NAMES = ["preprod-mock", "preprod-deploy", "preprod-recover"];

for (const name of NAMES) {
  const b = document.createElement("button");
  b.textContent = `Sign and submit ${name}`;
  b.onclick = () => sign(name).catch((e) => log(`Failed: ${e?.message ?? e}`));
  document.getElementById("txs")!.appendChild(b);
}

async function sign(name: string) {
  const r = await fetch(`tx/${name}`);
  if (!r.ok) return log(`${name} has not been built yet.`);
  const { cborHex, description } = await r.json();
  const wallets = await BrowserWallet.getAvailableWallets();
  const eternl = wallets.find((w) => w.id === "eternl") ?? wallets[0];
  if (!eternl) return log("No wallet found.");
  log(`Connecting to ${eternl.name}…`);
  const wallet = await BrowserWallet.enable(eternl.id);
  if ((await wallet.getNetworkId()) !== 0) return log("Wallet is not on a testnet. Switch it to preprod.");
  log(`Approve "${description}" in your wallet…`);
  const signed = await wallet.signTx(cborHex, true);
  const hash = await wallet.submitTx(signed);
  log(`Submitted ${name}: ${hash}\nhttps://preprod.adastat.net/transactions/${hash}`);
}
