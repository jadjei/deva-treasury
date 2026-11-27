// Claim page: connect a CIP-30 wallet, find the learner's Andamio alias, prove
// their claimed credentials and claim the refund. Reads deployment.json, written
// by `node src/deploy.ts build`.

import { BrowserWallet, OfflineFetcher, type UTxO } from "@meshsdk/core";
import { countProgrammeModules, matchesCommitment, neverClaimed, type TreasuryParams } from "../src/contract.ts";
import { ChainBusyError, OgmiosEvaluator, claimedCredentials, costModels, globalState, treasuryUtxo, useKoiosProxy, withCostModels } from "../src/chain.ts";

// The host page configures the script through data attributes on #claim-root:
//   data-deployment  URL of the deployment record (written by `node src/deploy.ts build`)
//   data-koios       base path of the same-origin Koios proxy
const root = document.getElementById("claim-root");
const DEPLOYMENT_URL = root?.dataset.deployment ?? "deployment.json";
useKoiosProxy(root?.dataset.koios ?? "koios");
import { buildClaim } from "../src/tx.ts";

// Modules are numbered 000, 100, 200... in the order of params.moduleHashes.
const moduleName = (hashes: string[], h: string) => (hashes.indexOf(h) < 0 ? "?" : `${hashes.indexOf(h)}00`);
const $ = (id: string) => document.getElementById(id)!;
// Every value from the chain, the wallet or an error is escaped before it reaches innerHTML.
const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const ada = (l: bigint) => (Number(l) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 2 });
const explorer = (net: string) => (net === "mainnet" ? "https://adastat.net/transactions/" : "https://preprod.adastat.net/transactions/");

/**
 * Turn wallet (CIP-30), chain and contract errors into one plain sentence for the
 * learner. The full technical detail goes to the console for whoever helps them.
 */
function friendly(e: unknown, stage: "connect" | "check" | "claim" | "load"): string {
  console.error(`[refund] ${stage} failed:`, e);
  if (e instanceof ChainBusyError)
    return "The Cardano data service is busy right now. Please wait a minute and try again.";
  const raw = e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e ?? "");
  const text = raw.toLowerCase();
  const code = /"code"\s*:\s*(-?\d+)/.exec(raw)?.[1];

  // CIP-30: APIError -3 refused, TxSignError 2 user declined, or wallet wording.
  if (/declin|reject|cancel|denied|refused|user abort/.test(text) || code === "-3" || (stage === "claim" && code === "2"))
    return stage === "connect"
      ? "The wallet connection was cancelled. Choose your wallet again and approve the connection to continue."
      : "You cancelled the transaction in your wallet, so nothing was sent. Click Claim refund to try again.";
  if (code === "-4" || /account ?change/.test(text))
    return "Your wallet switched accounts. Please reconnect with the account you used for the course.";
  if (/collateral/.test(text))
    return "Your wallet needs collateral set up to sign this transaction. Turn on collateral in your wallet's settings (usually 5 ADA), then reconnect.";
  if (/insufficient|not enough|balance|utxo.*(too small|insufficient)|valuenotconserved/.test(text))
    return "Your wallet needs a little more ADA to pay the network fee (under 1 ADA). Add some and try again.";
  if (/badinputs|all inputs are spent|already been included|already spent/.test(text))
    return "Someone else's claim reached the treasury at the same moment. Please wait a minute and try again.";
  if (/script evaluation failed|terminated with error|3012|validator/.test(text))
    return "The treasury contract did not accept this claim. If you claimed a credential in the last few minutes, wait for it to confirm and try again. Otherwise please contact the programme team.";
  if (/failed to fetch|network ?error|load failed|timeout/.test(text))
    return "We could not reach the Cardano network. Check your connection and try again.";
  if (/expected exactly one treasury utxo/.test(text))
    return "Refund claims are not open yet. Please check back soon.";
  return stage === "load"
    ? "The claim page could not start. Please reload, and if it keeps happening contact the programme team."
    : "Something went wrong. Please try again, and if it keeps happening contact the programme team.";
}

function say(html: string, tone: "info" | "ok" | "warn" = "info") {
  const el = $("status");
  el.dataset.tone = tone; // styled by the host page; class names are left alone
  el.innerHTML = html;
}

async function main() {
  const r = await fetch(DEPLOYMENT_URL, { cache: "no-store" });
  if (r.status === 404) {
    say("Refund claims open soon. The treasury is being set up; check back shortly.");
    return;
  }
  if (!r.ok) throw new Error(`deployment record: HTTP ${r.status}`);
  const d = await r.json();
  const p: TreasuryParams = { ...d.params, refund: BigInt(d.params.refund), closeMs: BigInt(d.params.closeMs), recoverAfterMs: BigInt(d.params.recoverAfterMs) };
  $("refund").textContent = ada(p.refund);
  // The close is a UTC instant; show it in UTC so no timezone moves it to the next day.
  $("close").textContent =
    new Date(Number(p.closeMs)).toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }) + " UTC";

  // Some extensions register twice; show each wallet once.
  const wallets = (await BrowserWallet.getAvailableWallets()).filter(
    (w, i, all) => all.findIndex((x) => x.name === w.name) === i,
  );
  const list = $("wallets");
  if (wallets.length === 0) {
    say("No Cardano wallet found in this browser. Install one (for example Eternl or Lace) and reload.", "warn");
    return;
  }
  for (const w of wallets) {
    const b = document.createElement("button");
    b.dataset.wallet = w.id;
    const img = document.createElement("img");
    img.src = w.icon;
    img.alt = "";
    img.width = img.height = 24;
    const label = document.createElement("span");
    label.textContent = w.name;
    b.append(img, label);
    b.onclick = () =>
      connect(w.id, p, d).catch((e) =>
        say(esc(friendly(e, "connect")), "warn"),
      );
    list.appendChild(b);
  }
  say("Choose your wallet to begin.");
}

async function connect(id: string, p: TreasuryParams, d: any) {
  say("Connecting to your wallet…");
  const wallet = await BrowserWallet.enable(id);
  const netId = await wallet.getNetworkId();
  if (netId !== (p.network === "mainnet" ? 1 : 0)) {
    say(`Your wallet is on the wrong network. Switch it to ${esc(p.network)} and try again.`, "warn");
    return;
  }
  const utxos = await wallet.getUtxos();
  const prefix = p.accessPolicy + "75";
  const tokens: { aliasHex: string; utxo: UTxO }[] = [];
  for (const u of utxos)
    for (const a of u.output.amount)
      if (a.unit.startsWith(prefix)) tokens.push({ aliasHex: a.unit.slice(prefix.length), utxo: u });
  if (tokens.length === 0) {
    say("This wallet holds no Andamio access token. Connect the wallet you used for the course.", "warn");
    return;
  }
  if (Date.now() > Number(p.closeMs)) return say("Refund claims have closed.", "warn");

  // A wallet can hold several Andamio aliases. Check each in turn (sequentially, to
  // stay inside Koios's rate limit) and claim with the first eligible one.
  const decode = (hex: string) => new TextDecoder().decode(Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16))));
  // Fetched once, and only when an alias has enough credentials to need it.
  let treasury: Awaited<ReturnType<typeof treasuryUtxo>> | undefined;
  const reasons: string[] = [];
  let chosen:
    | { aliasHex: string; alias: string; userToken: UTxO; g: Awaited<ReturnType<typeof globalState>>; credentials: string[]; n: number; names: string }
    | undefined;
  for (const { aliasHex, utxo: userToken } of tokens) {
    const alias = decode(aliasHex);
    say(`Checking the credentials for <b>${esc(alias)}</b>…`);
    const g = await globalState(p.network, p.accessPolicy, aliasHex, p.coursePolicy);
    if (!g.committed) { reasons.push(`<b>${esc(alias)}</b> is not enrolled on this course.`); continue; }
    if (neverClaimed(p.statePolicy, g.committed)) {
      reasons.push(`<b>${esc(alias)}</b> has not claimed any module credentials yet. You need ${p.required}.`);
      continue;
    }
    let credentials = await claimedCredentials(p.network, p.statePolicy, aliasHex, g.committed);
    // Preprod only: the mock learner has no Andamio state-token history to rebuild from,
    // so use the mock's list, and only if it reproduces the on-chain commitment.
    if (!credentials && p.network === "preprod" && d.mock?.aliasHex === aliasHex &&
        matchesCommitment(d.mock.credentials, p.statePolicy, g.committed)) credentials = d.mock.credentials;
    if (!credentials) {
      reasons.push(`<b>${esc(alias)}</b>: the claimed credentials could not be read from the chain. Please contact the programme team.`);
      continue;
    }
    const n = countProgrammeModules(credentials, p.moduleHashes);
    const names = credentials.map((c) => moduleName(p.moduleHashes, c)).join(", ");
    if (n < p.required) {
      reasons.push(`<b>${esc(alias)}</b> has claimed ${n} credential${n === 1 ? "" : "s"} (${esc(names)}). You need ${p.required} to claim the refund.`);
      continue;
    }
    treasury ??= await treasuryUtxo(p.network, d.nftPolicy, d.nftName);
    if (treasury.claimed.includes(aliasHex)) { reasons.push(`<b>${esc(alias)}</b> has already been refunded.`); continue; }
    chosen = { aliasHex, alias, userToken, g, credentials, n, names };
    break;
  }
  if (!chosen) {
    const allRefunded = reasons.every((r) => r.endsWith("already been refunded."));
    return say(reasons.join("<br>"), allRefunded ? "ok" : "warn");
  }
  const { aliasHex, alias, userToken, g, credentials, n, names } = chosen;
  const t = treasury!;

  const collateral = (await wallet.getCollateral())[0];
  if (!collateral)
    return say("Your wallet needs collateral set up to sign a contract transaction. Turn it on in your wallet's settings (usually 5 ADA), then reconnect.", "warn");

  say(`<b>${esc(alias)}</b> has claimed ${n} credentials (${esc(names)}) and can claim <b>${ada(p.refund)} ADA</b>.`, "ok");
  const btn = $("claim") as HTMLButtonElement;
  btn.hidden = false;
  btn.onclick = async () => {
    btn.disabled = true;
    try {
      say("Building your claim…");
      // Coin selection needs only the UTxOs in hand; scripts are evaluated by Ogmios.
      const fetcher = withCostModels(new OfflineFetcher(p.network), await costModels(p.network));
      fetcher.addUTxOs([t.utxo, g.utxo, ...utxos, collateral]);
      const tx = await buildClaim(
        p,
        {
          treasury: t.utxo,
          claimed: t.claimed,
          globalState: g.utxo,
          userToken,
          walletUtxos: utxos.filter((u) => u !== userToken),
          collateral,
          changeAddress: await wallet.getChangeAddress(),
          aliasHex,
          credentials,
          nowMs: Date.now(),
        },
        { fetcher, evaluator: new OgmiosEvaluator(p.network) as any },
      );
      say("Please approve the transaction in your wallet.");
      const signed = await wallet.signTx(tx, true);
      const hash = await wallet.submitTx(signed);
      btn.hidden = true;
      say(`Done. ${ada(p.refund)} ADA is on its way to your wallet. <a href="${explorer(p.network)}${esc(hash)}" target="_blank" rel="noopener">View the transaction</a>.`, "ok");
    } catch (e: any) {
      btn.disabled = false;
      say(esc(friendly(e, "claim")), "warn");
    }
  };
}

main().catch((e) => say(esc(friendly(e, "load")), "warn"));
