# deva-treasury off-chain

Deploy script, claim page and transaction builders for the DEVA treasury contract. Built on Mesh SDK 1.9.1. Chain data comes from Koios (no API key), and the scripts are evaluated locally.

Nothing here signs a transaction or holds a key. Deploy and close produce unsigned transactions; the claim page signs in the learner's own wallet.

## Test

```
npm test
```

There are 12 tests, run under Node; Bun's WebAssembly loading breaks the CSL evaluator. The end-to-end tests run the real compiled scripts through Mesh's offline evaluator. They cover deploy, a valid claim, three refused claims (checked to be refused by the validator itself) and an admin close. The commitment tests use real mainnet values.

`node test/live-mainnet.mts <alias>` rebuilds a real learner's claimed credentials from mainnet (read only).

## Preprod run

1. Fund a preprod wallet from the faucet and note its address.
2. `node src/preprod-mock.ts --address addr_test1...` mints mock Andamio tokens for a test learner and writes `config/preprod.json`. Sign and submit `out/preprod-mock.tx.json` with that wallet.
3. `node src/deploy.ts build --config config/preprod.json --address addr_test1... --pot 42`. Then sign and submit `out/preprod-deploy.tx.json`.
4. `node src/deploy.ts verify --deployment out/preprod-deploy.json` must print all PASS.
5. `npm run build:claim && cp out/preprod-deploy.json claim/dist/deployment.json`, then `node claim/serve.ts` and open http://127.0.0.1:8765/. Connect the same preprod wallet and claim.

## Mainnet

1. Fill `admins` in `config/mainnet.json` with the three payment key hashes. The build refuses duplicates or an impossible quorum.
2. Run `build` against the funding wallet with `--pot` (240 ADA for the current 12 learners, plus about 2 ADA min-ADA). Sign `out/mainnet-deploy.tx.json` on the airgap, then submit.
3. Run `verify`. Only announce the treasury address after every check passes.
4. Publish `claim/dist/` with `out/mainnet-deploy.json` as `claim/dist/deployment.json`. The host must proxy `koios/<network>/{asset_utxos,asset_txs,tx_info}` to Koios, as `claim/serve.ts` does: Koios sends no CORS headers on real responses, so the browser cannot call it directly.

The claim page builds with Vite (wasm and Node-polyfill plugins). Bun's bundler cannot load Mesh's WebAssembly, so don't use it here. The page is about 5.4 MB gzipped, mostly the script evaluator.
