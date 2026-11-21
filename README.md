# deva-treasury

The Dev Accelerator (Project Catalyst Fund 11) treasury contract, in Aiken (Plutus V3).

A learner who completes four programme modules on Andamio claims their access-token refund straight from the treasury. Nobody from the programme has to sign. Every other spend needs 2 of 3 admin signatures. From 30 June 2027 the recovery key alone can sweep what is left, so lost admin keys can never strand the pot.

## Validators

| Validator | Purpose |
|---|---|
| `treasury_nft` | One-shot thread token marking the single treasury UTxO |
| `treasury` | Holds the funds; `Claim` (learner refund) and `Admin` (2-of-3) |

## Claim rules

A `Claim { alias, credentials }` spend succeeds only if:

1. the spent UTxO holds the thread token, and it is the only input from the script;
2. the learner spends their Andamio user token `u<alias>` (policy `access_policy`) in the same transaction;
3. a reference input holds their Andamio global state token `g<alias>` at Andamio's global-state script, and its datum commits to `credentials` for this course: `blake2b_256(blake2b_256(serialise(credentials)) ++ cs)`, with `cs` empty or the course state policy (Andamio `plumbline-global-state`, `hash_local_state`);
4. `credentials` holds at least `required` distinct programme module hashes;
5. the alias is not already in the datum's `claimed` list;
6. the transaction's validity upper bound is at or before `close_ms`;
7. exactly one continuing output goes back to the script, carrying the same tokens and exactly `refund` lovelace less, with the alias prepended to `claimed`.

The proof uses the learner's claimed credentials, as committed by Andamio when each credential is claimed. It holds whether or not their course state token is currently minted.

## Parameters (mainnet)

| Parameter | Value |
|---|---|
| `course_policy` | `0d597fc9606dcc2dbe2b4ad355fe5d2b84d748a9389ae262a85c354c` (DEVA course id) |
| `state_policy` | `571ba17b95fc172fa84a7da67ee22be0847cfd74c6dbff24d101d0e3` (DEVA course state) |
| `access_policy` | `ff5d0640b5a2717646d3f3151d100d57d194fdfa88cacf03f9edc568` (Andamio access tokens, `u` and `g`) |
| `global_state_script` | `950517fd5e55d0a377fb598916dfb979db56a2ddda3d59bd205fb578` (Andamio global-state validator) |
| `module_hashes` | the nine DEVA module SLT hashes, 000-800 |
| `required` | 4 |
| `refund` | `20000000` (20 ADA, every learner; covers the access token and all nine modules' on-chain fees) |
| `close_ms` | `1806537599000` (31 Mar 2027 23:59:59 UTC) |
| `admins`, `quorum` | 3 keys (Jonathan, Harry, Andre), 2 required |
| `recovery_key` | Jonathan's cold key: TBD |
| `recover_after_ms` | `1814313600000` (30 Jun 2027 00:00 UTC) |


## Build and test

```
aiken check
aiken build
```

## Status

Compiles under Aiken v1.1.24 (stdlib v2.2.0). 38 tests pass (`aiken check`). They include the credential proof checked against real mainnet global-state values, a valid claim with the state token burned and with it minted, each claim guard broken in turn, the admin quorum, the recovery date and key, and the execution budget at 300 prior claims. Attack suite: 24/24 (`offchain/test/pentest-preprod.mts --fabricated`). Self-reviewed against the Cardano Foundation checklist: [docs/security-review.md](docs/security-review.md). The final version ran end to end on preprod on 20 Nov 2026: deploy `527dd48f`, claim `35eb31fe` (42 to 22 tADA, alias recorded, second claim refused), recovery by the recovery key after the date `56f501db` (pot swept, thread NFT burned). Not yet on mainnet or independently reviewed.

## Licence

Apache-2.0
