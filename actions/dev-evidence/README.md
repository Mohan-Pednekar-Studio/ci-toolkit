# Exact Dev evidence

Read-only, injected-provider verification for an exact repository, commit and main-branch Linux checks. This does not authorize a build or attest that an artifact contains the correct receipt.

- `exactDevGreenWithContract(repo, branch, sha, readers, contract)` requires the caller's trusted reviewed project contract containing a positive numeric immutable repository ID and a nonempty list of gates. Each gate is defined by workflow ID, path, event and required job names. Never construct this contract from provider data or untrusted caller input. Each gate must match the latest exact workflow run, complete job results, successful required Ubuntu jobs and an unchanged final attempt read. An unavailable reader raises; the caller must fail closed.
- `devEvidenceReader(request)` only builds read-only GitHub REST request paths and calls an injected request function. It does not acquire credentials, inspect runtime configuration, initiate network requests independently or read any state.
- `devReceiptPresent(data, runId, sha, now)` checks complete metadata for one unexpired exact-run artifact. It is scheduling evidence only. An actual archive consumer must independently download, parse and authenticate the receipt's contents. No proof should be inferred from artifact existence alone.

There are intentionally no repository or workflow identifiers, queue state, app configuration, dispatch, promotion, credentials or provider credentials in this module. Active queue owners keep their static reviewed registry and all admission/state mutation outside it.

Migration: a compatibility façade can retain the old controller exports and call this module with the owner's existing frozen project contract. As JavaScript module imports are local, a future cross-repository distribution must vendor the reviewed exact source or use an explicit immutable package dependency and verify bytes/provenance during review. Do not load moving remote code; do not add any production consumer, change pins or mutate queue state as part of this extraction.
