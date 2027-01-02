# Apple compile-only tool evidence (offline contract)

A small pure Node validator, following the toolkit's injected-evidence
pattern. It does not read a file, parse a binary, launch a process, talk
to a provider or acquire a credential. A consumer must separately review,
admit and run its own existing compile-only probe. This is not a caller,
workflow, app-specific registry or authorization to schedule/skip a build.

`validateCompileObservation(contract, observation, timeWindow)` compares
an independently reviewed exact caller contract against supplied results.
It either throws (fail closed) or returns a frozen advisory observation
with `toolEvidenceVerified:true`, `compileOnly:true`,
`callerAssertionsAuthenticated:false` and `deliveryVerified:false`.
It can never establish a signed archive, install, device test, TestFlight
membership or release.

## Inputs

The trusted contract has exactly `identity` and `slices`. Both contract
and observation use this identity (no application defaults):
- sourceSha (full lowercase 40-hex exact checkout), scheme,
  configuration, destination, sdkName, selectedSDK, bundleId;
- binaryPath: exact output-root-relative executable, ASCII path
  components limited to letters/digits/dot/underscore/hyphen, no
  empty/current/parent components, backslash or absolute path, or leading hyphen (option-like first component).
- slices: one exact reviewed entry per architecture:
  `{arch,platform,minos,sdk}`; `sdk` is the expected embedded
  LC_BUILD_VERSION SDK, not necessarily the selected SDK string. No
  assumption about Mac/Catalyst/TV/Vision/Watch architectures or minima
  is derived from output. Every slice must have the same expected
  platform, minimum and embedded SDK. Version forms have two or three
  dot-separated decimal components, trailing zero normalized only.
  Platform labels follow Apple's cctools; SDK/platform pairing is checked.
  Unknown architectures, platform labels or tool record labels fail closed.

The observation has exactly:
- identity (same exact fields, caller supplies actual source/plist/build
  identity and selected SDK observation);
- build: `{exitCode:0,freshOutput:true,sourceUnchanged:true,
  signingAllowed:false,signingRequired:false,startedAtMs,finishedAtMs,
  observedAtMs}`. These are caller assertions, NOT independently
  authenticated by this parser;
- lipo: `{exitCode:0,stdout,stderr:''}` from the actual Apple command;
- vtool: an array of `{arch,result:{exitCode:0,stdout,stderr:''}}`,
  one per exact reviewed architecture, without duplicates.

The explicit trusted caller time window is
`{notBeforeMs,notAfterMs,nowMs,maxAgeMs}` in safe positive epoch
milliseconds (maxAgeMs at most 24 hours). The observed build and tool
capture must fit the same externally authenticated run/job window, in
nondecreasing order, and the build completion cannot be too old.
Record freshness is only as trustworthy as the supplied window.
No JSON parser, raw duplicate-key detection, provider attestation or
trusted producer is introduced; the caller must supply unambiguous
own-data objects and authenticate the evidence independently.

## Future admitted consumer, not implemented here

The existing compile-only caller must authenticate its admitted job,
immutable source/scheme/destination and exact expected SDK/toolchain
contract, verify source/clean checkout before and after, build
success with code-signing flags disabled, fresh external empty physical
output and exact non-symlink product/executable/plist/log/result bundle.
Verify actual product bundle identity/executable with Apple's plist
tools, and bind command results to the same executable (for example its
digest unchanged before/after collection). Do not report actual unsigned
binary signature absence merely because signing flags were disabled;
a linker may add an ad-hoc signature. This validator only records the
caller's compile flags. Existing signed archive/distribution receipts
remain separate.

From the output root, capture stdout/stderr and exit status independently,
using fixed reviewed safe relative executable and the selected Xcode, for
example (documentation only; **not executed here**):

```sh
LC_ALL=C xcrun lipo -archs "$binary"
# for each architecture in the pre-reviewed set:
LC_ALL=C xcrun vtool -arch "$arch" -show-build "$binary"
```

The parser requires a single unique lipo architecture line, exact indexed
coverage, exact vtool path+architecture header and exactly one
LC_BUILD_VERSION record with complete labels, a positive numeric cmdsize
(Apple's "Incorrect size" diagnostic is rejected), exact minimum and
embedded SDK, bounded complete tool/version pairs and no duplicate tools
or trailing records. It does not implement load-command arithmetic,
validate binaries independently or accept legacy LC_VERSION_MIN records.
It intentionally rejects unknown vtool text/format rather than guessing.
No tool can return an error and still produce a positive observation.

Apple references: [lipo architecture inspection](https://developer.apple.com/documentation/apple-silicon/building-a-universal-macos-binary/)
and [Apple cctools vtool source](https://github.com/apple-oss-distributions/cctools/blob/main/misc/vtool.c).
The fixture grammar follows that source; **actual Xcode 27 transcript,
exact reviewed per-platform SDK/architecture contract and unsigned
compile evidence remain a later, separate admitted validation.**
Do not change a caller or workflow without separate review.

Run the pure **synthetic** fixture suite on ordinary Node:

```sh
node --test actions/compile-evidence/evidence.test.mjs
node --check actions/compile-evidence/evidence.mjs
```

No Apple tool was executed by these fixtures or used to generate any
fixture. No deployment, release, Mac job or source publication occurs.
