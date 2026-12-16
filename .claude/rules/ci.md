---
paths:
  - ".github/**"
  - "wrangler.jsonc"
  - "package.json"
  - "package-lock.json"
---

# CI, workflows and config

- Never rename the jobs "Syntax check" and "Build check (dry-run)": branch
  protection keys on the names, as it does on CodeQL's "Analyze (actions)",
  "Analyze (javascript-typescript)" and the "CodeQL" check. Detail:
  `docs/ops/ci-cd.md`.
- `compatibility_date` may only be raised, never guessed.
- Nothing in `package.json` ships; the threat model is the deploy token
  (`docs/ops/github-security.md`).
- `claude.yml` (`@claude`): no bot starts a run. The job `if:` refuses every
  event whose sender is a bot, and there is no `allowed_bots` (never `"*"`).
  Admitting a bot means changing the two together.
- `claude.yml` also runs only on threads opened by the owner/a collaborator,
  `github-actions[bot]` or `dependabot[bot]`, and `include_comments_by_actor`
  keeps strangers' comments out of Claude's context. Never drop either: the
  repo is public and Claude runs with bare Bash (prompt injection via a
  stranger's issue, PR or comment).
- `pollen-watch.yml` files a `pollen-watch`-labelled issue when HHD lists a
  measured count newer than `/api/pollen` serves (`docs/pages/pollen.md`). It
  files with the `GH_TOKEN` secret (the owner's token), because an issue filed
  with `GITHUB_TOKEN` starts no workflow run; its last step fails if that
  token is not a user's with push access.
