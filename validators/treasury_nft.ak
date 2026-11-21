//// One-shot thread token. It marks the single genuine treasury UTxO, so the
//// claimed-alias list cannot be forked across several UTxOs (double refunds).

use aiken/collection/dict
use aiken/collection/list
use cardano/assets.{PolicyId}
use cardano/transaction.{OutputReference, Transaction}

validator treasury_nft(seed: OutputReference) {
  mint(_redeemer: Data, policy_id: PolicyId, self: Transaction) {
    expect [Pair(_name, qty)] =
      self.mint |> assets.tokens(policy_id) |> dict.to_pairs
    if qty == 1 {
      // Mint exactly once: the seed UTxO can only ever be spent once.
      list.any(self.inputs, fn(i) { i.output_reference == seed })
    } else {
      // Burning (treasury closed by admin quorum) is always allowed.
      qty == -1
    }
  }

  else(_) {
    fail
  }
}
