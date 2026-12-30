# CI Toolkit

Small reusable CI/CD building blocks with no application-specific configuration.

## Components

- `actions/wait-for-workflows/`: a composite GitHub Action that reads the GitHub Actions API to wait for named workflows at an exact commit. Consumers must pin a reviewed immutable commit. Supply only the least privilege needed to read workflow status.
- `actions/weekly-release/`: a pure, read-only planner that proposes a weekly release candidate from verified inputs. A proposal does not initiate an upload, tag, deployment, account change, or distribution.

- `actions/dev-evidence/`: injected read-only verification of exact source checks and receipt metadata; the actual trusted project contract and scheduling authority live with the consumer.

- `templates/main-ruleset/`: a neutral import-only default-branch protection template and deterministic generator. Supply actual always-run required check names after review; no settings or repository policy are changed by the generator.

The original two components retain their original paths and reviewed source bytes. The workflow here runs local test fixtures on Ubuntu; no Mac runner, signing, provider accounts, deployment, or automatic release integration is configured.

## Pull request checks

`toolkit-gate` is the final always-run GitHub Actions check for pull requests. Only an exact ordinary change to the root `README.md` can omit the deterministic toolkit test job. Changes to action code, templates, workflows, file modes, or any unrecognized paths run the actual tests. A missing, failed, or inconsistent classification or test result fails the gate instead of passing silently. Push and manual checks retain their existing behavior.

## Local verification

Use Node.js 24:

```sh
node --test actions/*/*.test.mjs templates/*/*.test.mjs
node --check actions/wait-for-workflows/wait.mjs
node --check actions/weekly-release/plan.mjs
node --check actions/dev-evidence/evidence.mjs
```

## Ownership and licensing

A license decision remains with the owner. This scaffold does not include a license grant or imply open-source permission. Publication and consumer migration are separate decisions; do not repoint production consumers until the exact target commit has been reviewed.
