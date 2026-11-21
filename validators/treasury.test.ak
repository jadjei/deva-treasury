//// Validator tests: one valid claim, then each guard broken in turn.

use aiken/builtin
use aiken/collection/list
use aiken/interval
use cardano/address
use cardano/assets
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
}
use aiken/cbor
use aiken/crypto.{blake2b_256}
use deva/types.{Admin, Claim, GlobalState, Recover, TreasuryDatum}
use treasury

const nft_policy = #"00000000000000000000000000000000000000000000000000000001"

const nft_name = #"6465766174726561737572"

const course_policy = #"0d597fc9606dcc2dbe2b4ad355fe5d2b84d748a9389ae262a85c354c"

const state_policy = #"571ba17b95fc172fa84a7da67ee22be0847cfd74c6dbff24d101d0e3"

const access_policy = #"ff5d0640b5a2717646d3f3151d100d57d194fdfa88cacf03f9edc568"

const global_state_script = #"950517fd5e55d0a377fb598916dfb979db56a2ddda3d59bd205fb578"

const script_hash = #"00000000000000000000000000000000000000000000000000000002"

const learner_key = #"00000000000000000000000000000000000000000000000000000003"

const admin_a = #"0000000000000000000000000000000000000000000000000000000a"

const admin_b = #"0000000000000000000000000000000000000000000000000000000b"

const admin_c = #"0000000000000000000000000000000000000000000000000000000c"

const recovery_key = #"0000000000000000000000000000000000000000000000000000000d"

const recover_after_ms = 1_814_313_600_000

const alias = "Musa_Ridwan_Itopa"

const refund = 20_000_000

const close_ms = 1_806_537_599_000

const pot = 500_000_000

fn modules() {
  [#"a0", #"a1", #"a2", #"a3", #"a4", #"a5", #"a6", #"a7", #"a8"]
}

fn spend(datum, action, tx) {
  treasury.treasury.spend(
    nft_policy,
    nft_name,
    course_policy,
    state_policy,
    access_policy,
    global_state_script,
    modules(),
    4,
    refund,
    close_ms,
    [admin_a, admin_b, admin_c],
    2,
    recovery_key,
    recover_after_ms,
    datum,
    action,
    own_ref(),
    tx,
  )
}

fn own_ref() {
  OutputReference { transaction_id: #"01", output_index: 0 }
}

fn script_addr() {
  address.from_script(script_hash)
}

fn learner_addr() {
  address.from_verification_key(learner_key)
}

fn treasury_value(lovelace: Int) {
  assets.from_lovelace(lovelace) |> assets.add(nft_policy, nft_name, 1)
}

type Case {
  completed: List<ByteArray>,
  committed: List<ByteArray>,
  state_minted: Bool,
  gs_alias: ByteArray,
  gs_script: ByteArray,
  second_input_stake: Bool,
  already: List<ByteArray>,
  taken: Int,
  user_token: Bool,
  with_nft: Bool,
  upper: Int,
  recorded: List<ByteArray>,
  second_script_input: Bool,
}

fn good() -> Case {
  Case {
    completed: [#"a0", #"a1", #"a2", #"a3"],
    committed: [#"a0", #"a1", #"a2", #"a3"],
    state_minted: False,
    gs_alias: alias,
    gs_script: global_state_script,
    second_input_stake: False,
    already: [],
    taken: refund,
    user_token: True,
    with_nft: True,
    upper: close_ms - 1,
    recorded: [alias],
    second_script_input: False,
  }
}

fn claim_tx(c: Case) -> Transaction {
  let start =
    if c.with_nft {
      treasury_value(pot)
    } else {
      assets.from_lovelace(pot)
    }
  let treasury_in =
    Input {
      output_reference: own_ref(),
      output: Output {
        address: script_addr(),
        value: start,
        datum: InlineDatum(TreasuryDatum { claimed: c.already }),
        reference_script: None,
      },
    }
  let user_value =
    if c.user_token {
      assets.from_lovelace(2_000_000)
        |> assets.add(access_policy, #"75" |> concat_alias, 1)
    } else {
      assets.from_lovelace(2_000_000)
    }
  let learner_in =
    Input {
      output_reference: OutputReference { transaction_id: #"02", output_index: 0 },
      output: Output {
        address: learner_addr(),
        value: user_value,
        datum: NoDatum,
        reference_script: None,
      },
    }
  let extra =
    if c.second_script_input {
      [
        Input {
          output_reference: OutputReference {
            transaction_id: #"03",
            output_index: 0,
          },
          output: Output {
            address: if c.second_input_stake {
              address.from_script(script_hash)
                |> address.with_delegation_key(learner_key)
            } else {
              script_addr()
            },
            value: assets.from_lovelace(5_000_000),
            datum: InlineDatum(TreasuryDatum { claimed: [] }),
            reference_script: None,
          },
        },
      ]
    } else {
      []
    }
  let data_hash = blake2b_256(cbor.serialise(c.committed))
  let commitment =
    if c.state_minted {
      blake2b_256(builtin.append_bytearray(data_hash, state_policy))
    } else {
      blake2b_256(data_hash)
    }
  let gs_ref =
    Input {
      output_reference: OutputReference { transaction_id: #"04", output_index: 0 },
      output: Output {
        address: address.from_script(c.gs_script),
        value: assets.from_lovelace(2_000_000)
          |> assets.add(access_policy, builtin.append_bytearray(#"67", alias), 1),
        datum: InlineDatum(
          GlobalState {
            alias: c.gs_alias,
            local_states: [Pair(course_policy, commitment)],
          },
        ),
        reference_script: None,
      },
    }
  let cont_value = start |> assets.add(assets.ada_policy_id, assets.ada_asset_name, -c.taken)
  Transaction {
    ..transaction.placeholder,
    inputs: [treasury_in, learner_in, ..extra],
    reference_inputs: [gs_ref],
    outputs: [
      Output {
        address: script_addr(),
        value: cont_value,
        datum: InlineDatum(TreasuryDatum { claimed: c.recorded }),
        reference_script: None,
      },
      Output {
        address: learner_addr(),
        value: user_value |> assets.add(assets.ada_policy_id, assets.ada_asset_name, c.taken),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    validity_range: interval.before(c.upper),
  }
}

fn concat_alias(prefix: ByteArray) -> ByteArray {
  builtin.append_bytearray(prefix, alias)
}

fn claim(c: Case) -> Bool {
  spend(
    Some(TreasuryDatum { claimed: c.already }),
    Claim { alias, credentials: c.completed },
    claim_tx(c),
  )
}

test claim_succeeds() {
  claim(good())
}

test claim_succeeds_while_state_token_minted() {
  claim(Case { ..good(), state_minted: True })
}

test claim_fails_credentials_not_committed() fail {
  claim(
    Case {
      ..good(),
      committed: [#"a0", #"a1", #"a2"],
      completed: [#"a0", #"a1", #"a2", #"a3"],
    },
  )
}

test claim_fails_global_state_of_another_alias() fail {
  claim(Case { ..good(), gs_alias: "someone_else" })
}

test claim_fails_three_modules() fail {
  claim(Case { ..good(), completed: [#"a0", #"a1", #"a2"], committed: [#"a0", #"a1", #"a2"] })
}

test claim_fails_duplicate_modules_do_not_count() fail {
  claim(Case { ..good(), completed: [#"a0", #"a1", #"a2", #"a2"], committed: [#"a0", #"a1", #"a2", #"a2"] })
}

test claim_fails_unknown_modules_do_not_count() fail {
  claim(Case { ..good(), completed: [#"a0", #"a1", #"a2", #"ff"], committed: [#"a0", #"a1", #"a2", #"ff"] })
}

test claim_fails_already_claimed() fail {
  claim(
    Case { ..good(), already: [alias], recorded: [alias, alias] },
  )
}

test claim_fails_takes_more_than_refund() fail {
  claim(Case { ..good(), taken: refund + 1 })
}

test claim_fails_takes_less_than_refund() fail {
  claim(Case { ..good(), taken: refund - 1 })
}

test claim_fails_without_user_token() fail {
  claim(Case { ..good(), user_token: False })
}

test claim_fails_without_thread_token() fail {
  claim(Case { ..good(), with_nft: False })
}

test claim_fails_after_close() fail {
  claim(Case { ..good(), upper: close_ms + 1 })
}

test claim_fails_alias_not_recorded() fail {
  claim(Case { ..good(), recorded: [] })
}

test claim_fails_wrong_alias_recorded() fail {
  claim(Case { ..good(), recorded: ["someone_else"] })
}

test claim_fails_with_second_script_input() fail {
  claim(Case { ..good(), second_script_input: True })
}

test admin_two_of_three_succeeds() {
  spend(
    Some(TreasuryDatum { claimed: [] }),
    Admin,
    Transaction { ..transaction.placeholder, extra_signatories: [admin_a, admin_c] },
  )
}

test admin_one_signature_fails() fail {
  spend(
    Some(TreasuryDatum { claimed: [] }),
    Admin,
    Transaction { ..transaction.placeholder, extra_signatories: [admin_b] },
  )
}

test admin_duplicate_signature_fails() fail {
  spend(
    Some(TreasuryDatum { claimed: [] }),
    Admin,
    Transaction { ..transaction.placeholder, extra_signatories: [admin_b, admin_b] },
  )
}

test claim_fails_global_state_at_wrong_script() fail {
  claim(Case { ..good(), gs_script: #"00000000000000000000000000000000000000000000000000000099" })
}

test claim_fails_second_input_same_script_other_stake() fail {
  claim(Case { ..good(), second_script_input: True, second_input_stake: True })
}

test admin_duplicated_key_in_parameters_counts_once() fail {
  treasury.treasury.spend(
    nft_policy, nft_name, course_policy, state_policy, access_policy,
    global_state_script, modules(), 4, refund, close_ms,
    [admin_a, admin_a, admin_c], 2, recovery_key, recover_after_ms,
    Some(TreasuryDatum { claimed: [] }), Admin, own_ref(),
    Transaction { ..transaction.placeholder, extra_signatories: [admin_a] },
  )
}

test admin_zero_quorum_fails() fail {
  treasury.treasury.spend(
    nft_policy, nft_name, course_policy, state_policy, access_policy,
    global_state_script, modules(), 4, refund, close_ms,
    [admin_a, admin_b, admin_c], 0, recovery_key, recover_after_ms,
    Some(TreasuryDatum { claimed: [] }), Admin, own_ref(),
    Transaction { ..transaction.placeholder, extra_signatories: [] },
  )
}

/// Budget at the datum's realistic ceiling: 300 aliases already refunded.
test claim_budget_with_300_prior_claims() {
  let prior = list.map(list.range(1, 300), fn(n) { builtin.integer_to_bytearray(True, 16, n) })
  let c = Case { ..good(), already: prior, recorded: [alias, ..prior] }
  claim(c)
}

fn recover(signers: List<ByteArray>, from_ms: Int) {
  spend(
    Some(TreasuryDatum { claimed: [] }),
    Recover,
    Transaction {
      ..transaction.placeholder,
      extra_signatories: signers,
      validity_range: interval.after(from_ms),
    },
  )
}

test recover_after_date_with_recovery_key() {
  recover([recovery_key], recover_after_ms)
}

test recover_before_date_fails() fail {
  recover([recovery_key], recover_after_ms - 1)
}

test recover_with_another_key_fails() fail {
  recover([admin_a], recover_after_ms)
}

test recover_with_no_lower_bound_fails() fail {
  spend(
    Some(TreasuryDatum { claimed: [] }),
    Recover,
    Transaction { ..transaction.placeholder, extra_signatories: [recovery_key] },
  )
}
