# Shared default-branch protection template

For public repositories on GitHub Free, apply repository-level rulesets independently from this shared source. This neutral template defaults to active, default branch only, no bypass, no deletion/force push, PR required, resolved conversations, stale dismissal, squash-only and linear history, strict up-to-date GitHub Actions contexts. Required approving reviews default to zero, matching the owner-approved sole-developer setup; this template is not a substitute for the standing exact-head independent review policy.

Generate an import-ready ruleset with the actual always-run cheap Linux contexts:
`node templates/main-ruleset/materialize-ruleset.mjs "Script tests" "Engine tests" > repository-main.json`.

Use context names and integration identity from actual successful check runs, not workflow names. Do not add conditional, path-filtered, Mac, publishing, deployment or release jobs as global required contexts. The generator does not contact GitHub or establish that your named contexts are always-run; audit the repo's workflow files first. Retain existing stronger rulesets and do not blindly replace or weaken another repository's protection. Provider permissions, actual plan support, protected branch verification, and any intentional future gate changes require separate reviewed action.
