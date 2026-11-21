# Security review

**Scope.** `validators/treasury.ak`, `validators/treasury_nft.ak` and `lib/deva/types.ak`. Pre-deployment review against the Cardano Foundation `review-contract` checklist (33 eUTxO vulnerability classes) and its design and operational pass.

**Reviewer.** Fluid7, the contract's author. This is a self-review, not an independent audit.

**Date.** 20 November 2026.

## Findings

All three were fixed in the same change. A regression test was added for each.

### [Medium] Global-state reference input authenticated by token only (#14)

**Location**: `validators/treasury.ak`, Claim branch, `gs_in` lookup.
**Description**: The learner's `g<alias>` reference input was found by Andamio's access-token policy alone. CIP-31 reference inputs carry no authentication of their own. If a `g` token could ever be held outside Andamio's global-state validator, its holder could attach a forged datum committing to credentials they never earned.
**Impact**: Refunds paid against fabricated credentials, up to the pot.
**Fix**: The reference input must also sit at Andamio's global-state script (`global_state_script` parameter, `950517fd…`). If Andamio migrates that validator, claims stop until the contract is redeployed. The admin path covers learners in the meantime.
**Test**: `claim_fails_global_state_at_wrong_script`.

### [Low] Single-script-input guard compared full addresses (#1, #5)

**Location**: `validators/treasury.ak`, Claim branch.
**Description**: The guard counted inputs at the treasury's full address. A UTxO under the same script with a different stake credential was not counted.
**Impact**: Not exploitable today, because any such UTxO lacks the thread token and fails its own Claim. Fixed as defence in depth.
**Fix**: Count by payment credential.
**Test**: `claim_fails_second_input_same_script_other_stake`.

### [Low] Admin quorum trusted its parameters (#30)

**Location**: `validators/treasury.ak`, Admin branch.
**Description**: A repeated key in `admins` would count twice, and a `quorum` of 0 would let anyone spend.
**Fix**: Count over `list.unique(admins)` and require `quorum >= 1`.
**Tests**: `admin_duplicated_key_in_parameters_counts_once`, `admin_zero_quorum_fails`.

## Checked and clear

| # | Class | Why it holds |
|---|---|---|
| 1 | Double satisfaction | Exactly one script input, by payment credential; thread token in that input |
| 2 | Datum hijacking | Continuing output pinned to the spent input's full address |
| 3 | Unbounded datum | `claimed` grows by one per refunded learner; 300 prior claims cost 4.6M mem, a third of the limit |
| 4, 24, 26 | Signer checks | Claim needs the learner's `u<alias>` spent from their wallet; Admin needs the quorum |
| 9, 22 | Value preservation, token dust | Continuing output: exactly `refund` lovelace less, identical non-ADA value |
| 10, 21 | Minting, thread token | One-shot policy on a consumed `OutputReference`; a single name per mint; Claim keeps the token in the continuing output |
| 15, 16 | Time | Finite upper bound at or before `close_ms`; an open range fails |
| 17 | Output ordering | Outputs found by predicate, never by index |
| 18 | Datum transition | New datum must be exactly `[alias, ..claimed]` |
| 19 | UTxO authentication | Treasury identified by thread token |
| 29 | Script purpose | `else` fails on every purpose other than spend (treasury) and mint (NFT) |
| 33 | Unbounded inputs | One script input, one continuing output |

Not applicable: 8, 13 (no stake scripts), 23, 25, 28, 31.

## Adversarial run against the live preprod treasury

20 November 2026, `offchain/test/pentest-preprod.mts`. Every case is a claim transaction built against the real treasury UTxO on preprod (`1722c551…#0`, one learner already refunded) and evaluated by Ogmios. Attacker-controlled UTxOs that cannot exist on chain (forged global states, lookalike tokens, decoy treasury inputs) are supplied as `additionalUtxo`. Nothing is signed or submitted. Each attack changes one thing relative to an accepted baseline, so a refusal can only come from that change.

| # | Attack | Result |
|---|---|---|
| 0 | Baseline: valid claim by a fresh eligible learner | Accepted |
| 1 | Second refund for an alias already claimed | Refused |
| 2 | Take 1 lovelace more than the refund | Refused |
| 3 | Treasury output redirected to the attacker's key address | Refused |
| 4 | Treasury output at the same script with the attacker's stake key | Refused |
| 5 | Claimed list not updated (repeatable claim) | Refused |
| 6 | Junk tokens pushed into the treasury | Refused |
| 7 | Double satisfaction: decoy UTxO at the treasury script | Refused |
| 8 | Double satisfaction: decoy at the same script, other stake key | Refused |
| 9 | Forged global state at a different script | Refused |
| 10 | Global-state token from a lookalike policy | Refused |
| 11 | User token from a lookalike policy | Refused |
| 12 | Someone else's global state (alias mismatch) | Refused |
| 13 | Credential list inflated beyond the commitment | Refused |
| 14 | Only three credentials, honestly committed | Refused |
| 15 | Four entries with one duplicated | Refused |
| 16 | No validity upper bound | Refused |
| 17 | Validity window past the claim close | **Inconclusive, corrected.** The window ended in 2027, beyond the ledger's time horizon, so Ogmios could not build a script context (3004) and the first classifier miscounted that as a refusal. Decided properly in the run below. |
| 18 | Thread token sent to the attacker | Refused |
| 19 | Admin spend with an unauthorised signer | Refused |
| 20 | Control: the same admin spend signed by the real admin key | Accepted |

20 of 21 decided by the validator as required; case 17 was inconclusive (see above).

## Adversarial run against the current contract (with recovery)

20 November 2026, `node test/pentest-preprod.mts --fabricated`. Same cases as above, plus the recovery path, against the current script with a treasury UTxO supplied to Ogmios. Time parameters are compressed (close = now + 1 h, recovery = now + 2 h) so that every date case falls inside the ledger's horizon and is decided by the validator. Only a script refusal (Ogmios 3012) counts as a refusal; a context failure (3004) fails the run.

| # | Case | Result |
|---|---|---|
| 0 | Baseline valid claim | Accepted |
| 1-19 | As above (double refund, overdraw, hijacks, dust, double satisfaction, forged or lookalike state and tokens, alias mismatch, inflated, short or duplicated credentials, no upper bound, **validity past the close**, thread-token theft, unauthorised admin) | Refused by the validator |
| 20 | Control: admin spend by the real admin key | Accepted |
| 21 | Recovery before the recovery date | Refused by the validator |
| 22 | Recovery after the date by a non-recovery key | Refused by the validator |
| 23 | Control: recovery after the date by the recovery key | Accepted |

24 of 24 behaved as required.

## End-to-end run of the current contract

20 to 21 November 2026, preprod, compressed dates (close and recovery a few minutes apart), signed in a browser wallet.

| Step | Transaction | Result |
|---|---|---|
| Deploy, then `verify` | `527dd48f…` | 7/7 checks; 42 tADA, thread NFT, empty claimed list |
| Claim through the claim page | `35eb31fe…` | 20 tADA paid; treasury 22 tADA, `deva_test_learner` recorded |
| Second claim | none | Refused by the page (alias already refunded) |
| Recovery by the recovery key, after the date | `56f501db…` | Treasury emptied to the recovery wallet; thread NFT burned |

## Web side (claim page and Koios proxy)

20 November 2026, against a local production build of edifysystemsgroup.com.

| Check | Result |
|---|---|
| Every HTML sink in the claim script | Chain and wallet text escaped; wallet name and icon set via DOM properties |
| CSP | /refund adds only `'wasm-unsafe-eval'`; every other route unchanged, one policy each |
| Proxy: PostgREST `select`/filter injection, unknown parameters, `limit` over 10 | 400 |
| Proxy: cross-site Origin | 403 |
| Proxy: Ogmios submit, including inside a batch array | 403 |
| Proxy: path traversal, unknown network | 404 |
| Proxy: body over 64 KB (declared or chunked) | 413 |
| Proxy: 70 requests a minute from one client | 60 served, 10 refused (429); other clients unaffected; a spoofed X-Forwarded-For prefix does not reset the limit |
| `npm audit`, site | Critical Next.js cache poisoning fixed by 15.5.29; postcss and source-map-js remain inside Next, build time only |
| `npm audit`, claim bundle | `undici`, `@fastify/busboy` (Node only, not bundled) and `ip-address` (HTML methods never called): none reachable from the page |

## Design and operational observations

These are not vulnerabilities.

- **Andamio dependency.** The contract hardcodes Andamio's access-token policy, the DEVA course state policy and the global-state script. A protocol migration on Andamio's side pauses `Claim`, and the admin path takes over.
- **Thread token placement.** The NFT policy cannot check where the token goes or the initial datum, because the two scripts would reference each other. The deployment script must mint it straight to the treasury address with `claimed: []`, and verify that on chain before announcing the address.
- **Admin trust.** A quorum can move the thread token and fabricate treasury state. That is the intended trust model: 2 of 3 named keyholders.
- **Contention.** One treasury UTxO, so simultaneous claims race and the losers retry. Fine at cohort scale.
- **Min-ADA.** The final claims fail at the ledger once the pot is below `refund` plus the min-ADA floor. Admins top up or sweep.
- **Off-chain claim builder (#20).** The claim page builds the transaction (`u` token input, `g` reference input, the committed credential list, a finite validity range). It was tested end to end on preprod, above.
- **Deployment hash check.** Recompute the parameterised script hash locally and compare it with the deployed address before funding.
