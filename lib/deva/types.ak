//// Shared types and pure helpers for the Dev Accelerator treasury.

use aiken/cbor
use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{blake2b_256}
use aiken/interval.{Finite, Interval}
use aiken/primitive/bytearray

/// Datum held by the single treasury UTxO: the Andamio aliases already refunded.
pub type TreasuryDatum {
  claimed: List<ByteArray>,
}

pub type Action {
  /// A learner claims their completion refund. `alias` is their Andamio alias;
  /// `credentials` is the list of module credential hashes they have claimed on
  /// this course, exactly as Andamio committed it to their global state.
  Claim { alias: ByteArray, credentials: List<ByteArray> }
  /// Admin quorum: top-up, withdrawal, migration, manual refunds.
  Admin
  /// After the recovery date, the single recovery key may spend: a backstop if two
  /// admin keys are lost. Refunds have closed by then.
  Recover
}

/// Andamio global state, held at the `g<alias>` token (plumbline-global-state).
/// `local_states` maps a course id (course policy) to
///   blake2b_256(blake2b_256(serialise(claimed_credentials)) ++ state_cs)
/// where `state_cs` is the course state policy while the learner's course state
/// token is minted, and empty while it is burned.
pub type GlobalState {
  alias: ByteArray,
  local_states: Pairs<ByteArray, ByteArray>,
}

/// True when `credentials` is the preimage Andamio committed for `course` in `gs`.
pub fn credentials_committed(
  gs: GlobalState,
  course: ByteArray,
  state_policy: ByteArray,
  credentials: List<ByteArray>,
) -> Bool {
  when pairs.get_first(gs.local_states, course) is {
    Some(committed) -> {
      let data_hash = blake2b_256(cbor.serialise(credentials))
      or {
        blake2b_256(data_hash) == committed,
        blake2b_256(bytearray.concat(data_hash, state_policy)) == committed,
      }
    }
    None -> False
  }
}

/// Distinct programme modules in `credentials`. Unknown hashes and duplicates do not count.
pub fn count_programme_modules(
  credentials: List<ByteArray>,
  module_hashes: List<ByteArray>,
) -> Int {
  credentials
    |> list.unique
    |> list.count(fn(h) { list.has(module_hashes, h) })
}

/// The transaction must be provably valid only before `close_ms` (POSIX ms).
pub fn before_close(range: Interval<Int>, close_ms: Int) -> Bool {
  when range.upper_bound.bound_type is {
    Finite(t) -> t <= close_ms
    _ -> False
  }
}

// Mainnet values, learner Musa_Ridwan_Itopa on the DEVA course.
const course = #"0d597fc9606dcc2dbe2b4ad355fe5d2b84d748a9389ae262a85c354c"

const state_cs = #"571ba17b95fc172fa84a7da67ee22be0847cfd74c6dbff24d101d0e3"

const module_000 =
  #"3eca72cb353075b57a901f812731b473517cacff576e3ac44adffcdcc1350835"

/// After claiming module 000 (tx f5868de7): state token burned, empty suffix.
/// The transaction must be provably valid only from `from_ms` (POSIX ms) onwards.
pub fn on_or_after(range: Interval<Int>, from_ms: Int) -> Bool {
  when range.lower_bound.bound_type is {
    Finite(t) -> t >= from_ms
    _ -> False
  }
}

test recovery_needs_a_finite_lower_bound() {
  !on_or_after(interval.everything, 1000)
}

test recovery_after_date() {
  on_or_after(interval.after(1000), 1000)
}

test recovery_before_date_refused() {
  !on_or_after(interval.after(999), 1000)
}

test matches_mainnet_after_claim() {
  credentials_committed(
    GlobalState {
      alias: "Musa_Ridwan_Itopa",
      local_states: [
        Pair(
          course,
          #"2f4280ba000fa1ec05f764eb4d49fb6a4e8b3abab4b2e7db7ad3056306a5bcaf",
        ),
      ],
    },
    course,
    state_cs,
    [module_000],
  )
}

/// After re-enrolling for module 100 (tx fc1a7494): state token minted again.
test matches_mainnet_after_reenrol() {
  credentials_committed(
    GlobalState {
      alias: "Musa_Ridwan_Itopa",
      local_states: [
        Pair(
          course,
          #"b458ef5495044667d8426bd7e4122018d433e8c50a0d49ece19221d5aee754ff",
        ),
      ],
    },
    course,
    state_cs,
    [module_000],
  )
}

test rejects_inflated_credentials() {
  !credentials_committed(
    GlobalState {
      alias: "Musa_Ridwan_Itopa",
      local_states: [
        Pair(
          course,
          #"2f4280ba000fa1ec05f764eb4d49fb6a4e8b3abab4b2e7db7ad3056306a5bcaf",
        ),
      ],
    },
    course,
    state_cs,
    [module_000, #"045b40e8256615816e7ecb0f8993e5d7c80e5e848de7fa4ebd51ef1a6ccb73c2"],
  )
}

test rejects_other_course() {
  !credentials_committed(
    GlobalState { alias: "x", local_states: [Pair(#"aa", #"bb")] },
    course,
    state_cs,
    [module_000],
  )
}

test counts_only_programme_modules() {
  let mods = [#"01", #"02", #"03", #"04", #"05"]
  count_programme_modules([#"01", #"02", #"ff", #"02", #"05"], mods) == 3
}

test open_upper_bound_is_rejected() {
  !before_close(interval.everything, 1000)
}

test finite_upper_bound_before_close() {
  before_close(interval.before(999), 1000)
}
