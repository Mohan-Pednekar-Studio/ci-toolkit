# Exact Dev evidence

Read-only, injected-provider verification for an exact repository, commit and main-branch Linux checks. This does not authorize a build or attest that an artifact contains the correct receipt.

- `exactDevGreenWithContract(repo, branch, sha, readers, contract)` requires the caller's trusted reviewed project contract containing a positive numeric immutable repository ID and a nonempty list of gates. Each gate is defined by workflow ID, path, event and required job names. Never construct this contract from provider data or untrusted caller input. Each gate must match the latest exact workflow run, complete job results, successful required Ubuntu jobs, an unchanged final attempt read, and a complete final gate run-list reread with the same latest run ID and attempt. A new queued or completed run ID observed during proof invalidates that proof. An unavailable reader raises; the caller must fail closed.
- `devEvidenceReader(request)` builds read-only GitHub REST request paths and calls an injected request function. Both run and job lists paginate in explicit 100-row pages, with a strict 1,000-row/10-page bound per list. A count change, missing or short page, extra row, repeated or malformed ID, truncation indicator, or overflow raises rather than returning partial evidence. It does not acquire credentials, inspect runtime configuration, initiate network requests independently or read any state.
- `devReceiptPresent(data, runId, sha, now)` checks complete metadata for one unexpired exact-run artifact. It is scheduling evidence only. An actual archive consumer must independently download, parse and authenticate the receipt's contents. No proof should be inferred from artifact existence alone.

This is a bounded observation, not an atomic provider snapshot or durable authorization. A consumer must still recheck the current admitted source and grant immediately before acquisition and fail closed on any unavailable read.

There are intentionally no repository or workflow identifiers, queue state, app configuration, dispatch, promotion, credentials or provider credentials in this module. Active queue owners keep their static reviewed registry and all admission/state mutation outside it.

Migration: a compatibility façade can retain the old controller exports and call this module with the owner's existing frozen project contract. As JavaScript module imports are local, a future cross-repository distribution must vendor the reviewed exact source or use an explicit immutable package dependency and verify bytes/provenance during review. Do not load moving remote code; do not add any production consumer, change pins or mutate queue state as part of this extraction.

## Reviewed source-delta observation

`observeReviewedSourceDelta` and `verifyCompleteTree` in `source-delta.mjs` are neutral, read-only helpers extracted from the legacy scheduler's source observation. Supply an independently verified exact base/head commit, complete Git tree responses, a complete forward compare, repository identity and independently reviewed caller-owned immutable archive anchors plus exact non-native paths/modes. The entire Git tree is reconstructed by hash, including excluded paths; unknown paths, mode drift, malformed or incomplete comparisons, renamed endpoints, invalid anchors, and identity mismatch cannot produce a positive observation. Results are explicitly advisory: no signed receipt, runtime dependency equivalence, archive permission or deployment decision is made here. The existing scheduler and caller pins are untouched; actual per-game reviewed closure and separate activation are still required.

## Advisory runtime field comparison

`runtime-manifest.mjs` compares two already independently authenticated observations, not arbitrary workflow comments, PR inputs or old timestamps. The caller owns a reviewed contract naming exactly the recipe, resolved-dependency and public feature-flag fields. Recipe fields are immutable Git blob/commit SHAs; dependency fields are SHA-256 of reviewed **nonsecret** public dependency inventories. Configuration and signing revisions are owner-managed opaque UUIDs rotated on relevant changes; do not include secret values, or hashes of credentials/low-entropy secrets. Exact runner image revision, OS version, Xcode build and SDK build are mandatory, not just a runner label. Prospective observations must be fresh; the archived observation binds to the authenticated legacy receipt run/attempt/artifact/digest and the reviewed source-delta predecessor. Unknown, missing or changed fields fail closed. Equality means only that these supplied public runtime fields compare equal, not that they were measured or that a native archive can be skipped. Actual archive-attestation producer, independently authenticated current provider read, reviewed caller configuration, final admission/revalidation and separate activation are required. This module acquires neither network credentials nor write authority.

## Two-phase archive runtime receipt linkage (advisory)

`runtime-link.mjs` prepares and links exact evidence without requiring the
archive job to predict a later distribution receipt. It is a pure library;
no production workflow consumes it yet.

1. The successful archive job, with explicitly reviewed measurements of the
   public fields above, may call `encodeArchiveRuntimeRecord(record, contract)`.
   Record kind is `archive-runtime-record-v1` with repository, repositoryId,
   sourceSha, runId, attempt, archiveJobId, observedAt (epoch milliseconds)
   and runtime. The canonical JSON bytes have no future receipt binding and no
   self-referential artifact ID/digest. All keys are enumerated by the reviewed
   contract; no environment capture or credential hashes. Use a single file
   `archive-runtime.json` in artifact `dev-archive-runtime-{attempt}-{archiveJobId}`.
   This name is format only, not proof of producer identity.
2. After normal successful distribution and independent group confirmation,
   the ordinary trusted reader verifies the baseline run and jobs using
   `observeDevBaseline`, downloads and verifies the exact legacy receipt
   using `observeLegacyDevReceipt`, and reads/downloads the exact archive
   runtime artifact from the provider's authenticated complete run artifact
   list. Pass these records, archive ZIP bytes, complete artifact list,
   exact archive and distribution jobs, reviewed contract and current time
   to `linkArchiveRuntimeRecord`. It rejects drifted IDs/digests, wrong
   repository/source/attempt, stale or ambiguous artifacts, incomplete lists,
   job/result mismatches, out-of-window upload/observation timestamps, unknown
   format and noncanonical bytes. The two phases must be sequential. The
   ZIP parser shares the existing strict single-file decoder with an explicit
   filename/bounded size contract; the legacy receipt format/limit is unchanged.
3. The linked output contains the independent archive ZIP and legacy receipt ZIP
   IDs/digests plus the existing archived observation schema for the runtime
   comparator. It is frozen, explicitly advisory and contains no queue action.
   Caller must still independently authenticate provider metadata and provenance:
   GitHub run/artifact labels or a caller can assert values, and this helper
   is not a cryptographic proof of what the Mac actually measured. The
   archive and distributor steps must be reviewed, the exact signed attempt
   observed, and current prospective data independently available before
   any consumer adoption or skip-policy activation. Missing or expired
   evidence means ordinary build behavior.

No existing job or workflow, pinned caller, receipt producer, signed artifact,
provider account, CI credential, admission policy or queue state changes.
