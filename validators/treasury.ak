//// Dev Accelerator treasury.
////
//// Claim: a learner who has claimed `required` programme module credentials on
//// Andamio takes exactly `refund` lovelace, once, before `close_ms`, without
//// anyone from the programme signing. Their claimed credentials are proven
//// against the commitment in their Andamio global state (`g<alias>`), supplied
//// as a reference input, so the proof survives the course state token being
//// burned on claim.
////
//// Admin: any `quorum` of `admins` may do anything (top-up, withdraw, manual
//// refunds, close).
////
//// Recover: from `recover_after_ms` (after claims have closed), `recovery_key`
//// alone may spend, so the pot can never be stranded by lost admin keys.

use aiken/builtin
use aiken/collection/list
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{InlineDatum, OutputReference, Transaction}
use deva/types.{
  Action, Admin, Claim, GlobalState, Recover, TreasuryDatum, before_close,
  count_programme_modules, credentials_committed, on_or_after,
}

validator treasury(
  nft_policy: PolicyId,
  nft_name: AssetName,
  course_policy: PolicyId,
  state_policy: PolicyId,
  access_policy: PolicyId,
  global_state_script: ScriptHash,
  module_hashes: List<ByteArray>,
  required: Int,
  refund: Int,
  close_ms: Int,
  admins: List<VerificationKeyHash>,
  quorum: Int,
  recovery_key: VerificationKeyHash,
  recover_after_ms: Int,
) {
  spend(
    datum: Option<TreasuryDatum>,
    action: Action,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    when action is {
      // Count distinct authorised keys, so a repeated key in `admins` cannot
      // count twice, and refuse a zero quorum outright.
      Admin -> and {
          quorum >= 1,
          list.count(
            list.unique(admins),
            fn(a) { list.has(self.extra_signatories, a) },
          ) >= quorum,
        }

      // Backstop: once the recovery date has passed, the recovery key alone.
      Recover -> and {
          on_or_after(self.validity_range, recover_after_ms),
          list.has(self.extra_signatories, recovery_key),
        }

      Claim { alias, credentials } -> {
        expect Some(TreasuryDatum { claimed }) = datum
        expect Some(own_in) = transaction.find_input(self.inputs, own_ref)
        let own_addr = own_in.output.address

        // Learner proves they hold the alias: their Andamio user token
        // ("u" ++ alias) is spent from their own wallet in this transaction.
        let user_name = builtin.append_bytearray(#"75", alias)
        let holds_alias =
          list.any(
            self.inputs,
            fn(i) { assets.quantity_of(i.output.value, access_policy, user_name) == 1 },
          )

        // Claimed credentials, proven against the learner's global state ("g" ++ alias).
        let global_name = builtin.append_bytearray(#"67", alias)
        expect Some(gs_in) =
          list.find(
            self.reference_inputs,
            fn(i) {
              assets.quantity_of(i.output.value, access_policy, global_name) == 1
            },
          )
        // Token AND address: the g token must sit at Andamio's global-state
        // validator, the only script that keeps its datum honest.
        expect gs_in.output.address.payment_credential == Script(
          global_state_script,
        )
        expect InlineDatum(raw_gs) = gs_in.output.datum
        expect gs: GlobalState = raw_gs

        // Exactly one continuing treasury output, `refund` lighter, alias recorded.
        expect [cont] = list.filter(self.outputs, fn(o) { o.address == own_addr })
        expect InlineDatum(raw_new) = cont.datum
        expect TreasuryDatum { claimed: new_claimed }: TreasuryDatum = raw_new

        and {
          // the genuine treasury UTxO, and only one script input
          assets.quantity_of(own_in.output.value, nft_policy, nft_name) == 1,
          // counted by payment credential: same script, any stake credential
          list.count(
            self.inputs,
            fn(i) {
              i.output.address.payment_credential == own_addr.payment_credential
            },
          ) == 1,
          holds_alias,
          gs.alias == alias,
          credentials_committed(gs, course_policy, state_policy, credentials),
          count_programme_modules(credentials, module_hashes) >= required,
          !list.has(claimed, alias),
          before_close(self.validity_range, close_ms),
          new_claimed == [alias, ..claimed],
          assets.lovelace_of(cont.value) == assets.lovelace_of(own_in.output.value) - refund,
          assets.without_lovelace(cont.value) == assets.without_lovelace(
            own_in.output.value,
          ),
        }
      }
    }
  }

  else(_) {
    fail
  }
}
