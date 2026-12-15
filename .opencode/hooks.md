# Commit gate

`lefthook.yml` runs the Forge pre-commit checks in parallel through Lefthook:

- `lint` — `pnpm lint`
- `typecheck` — `pnpm typecheck`
- `format-check` — `pnpm exec oxfmt --check`
- `vcs-policy` — `node scripts/vcs-command-policy.js`

Install the git hook once after cloning the repo with `pnpm exec lefthook install`.
Run all pre-commit checks manually with `pnpm exec lefthook run pre-commit`.

## Bypass policy

Bypassing the commit gate is not allowed. `scripts/vcs-command-policy.js` fails the
pre-commit run when it detects any of the following:

- `LEFTHOOK=0` or `LEFTHOOK_DISABLE` in the environment.
- A non-default `git config core.hooksPath` (anything other than the default
  `.git/hooks` location).
- A git alias that wraps `--no-verify` or `-n` to skip hook execution.

Fix the underlying check instead of skipping hooks, and remove any configured
bypass before committing. If the policy fails, follow its message to unset the
offending environment variable, `core.hooksPath`, or git alias.
