# Releasing

Hush! lives in two repos that share their history:

| Repo                      | Visibility | What happens there                                                                                                                                                                                                                                                               |
| ------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kernpunkt/hush-upstream` | private    | All development, by people and the software factory. `main` takes PRs only, with a code-owner review and the check `test`. Release and docs workflows are disabled.                                                                                                              |
| `kernpunkt/hush`          | public     | Releases. On every push to `main`, semantic-release creates the tag, the GitHub release and the commit `chore(release): <version> [skip ci]` (`CHANGELOG.md`, `package.json`), and `docs/` is published to [hush.kernpunkt.de](https://hush.kernpunkt.de). Renovate is disabled. |

Why two: the factory merges its PRs with the title of the work item as commit title. These titles are no Conventional Commits, and their `(#n)` point to PRs in hush-upstream, which would link to other PRs in the public repo. A release therefore squashes everything since the last release into one commit whose Conventional Commits title a person chooses, and semantic-release takes the version from that title.

After every release, public `main` is merged back into upstream `main` with a merge commit, so that public `main` stays an ancestor of upstream `main`:

```text
hush-upstream main  ──a──b──c──d────────M──
                            ┆          /
hush main           ────────S──R───────┘
```

S: squash of everything up to `c` (the release), R: release commit, M: back-sync merge commit.

**Everything in hush-upstream becomes public with the next release**: code, tests, docs, `AGENTS.md`, this file. The release PR also shows every single upstream commit with its message. Never put anything into hush-upstream that must not be public.

## Setup

Once per clone of hush-upstream:

```sh
git remote add public git@github.com:kernpunkt/hush.git
gh auth login   # with write access to both repos
```

The scripts run from anywhere inside the clone. They check that `origin` points at `kernpunkt/hush-upstream`, `public` at `kernpunkt/hush` and that `gh` is logged in. They work on refs only and never change your working tree or your current branch. With `--dry-run` they show what they would push and which PR they would open, and do neither.

Releasing and syncing are done by the maintainers. Agents never push to `public` and never open PRs in `kernpunkt/hush`.

## Release

1. Look at what would be released: `git fetch origin && git fetch public && git log --oneline public/main..origin/main`.
2. Choose the title. It decides the version:

   | Title                       | Release                                      |
   | --------------------------- | -------------------------------------------- |
   | `feat: …`                   | minor                                        |
   | `fix: …`, `perf: …`         | patch                                        |
   | `feat!: …`, `fix!: …`       | major                                        |
   | `docs: …`, `chore: …`, etc. | none (the changes still go to public `main`) |

3. `scripts/release-to-public.sh --dry-run "feat: azure key vault backend"`, then the same without `--dry-run`. The script pushes `origin/main` as the branch `release/<date>-<sha>` to kernpunkt/hush and opens the PR into `main` with this title. It refuses if public `main` is not contained in upstream `main` (back-sync first), if there is nothing to release or if a release PR is already open.
4. Wait for the check `test` in the PR.
5. **Merge it with "Squash and merge", with the PR title and an empty body.** kernpunkt/hush suggests exactly that (its squash defaults are "PR title" and a blank message); check it anyway. GitHub appends ` (#n)` of the public PR, which is right. The titles of the upstream commits must not land in the public history, and a `BREAKING CHANGE:` among them would make a major release. Then delete the branch.
6. Check the new release on [github.com/kernpunkt/hush/releases](https://github.com/kernpunkt/hush/releases), then back-sync right away. Until then, the next release is refused.

## Back-sync

After every release, and whenever public `main` got other changes (Dependabot, a PR from outside):

1. `scripts/sync-from-public.sh --dry-run`, then the same without `--dry-run`. The script merges `public/main` into `origin/main` with `git merge --no-ff` in a temporary worktree, pushes the result as the branch `sync/public-<date>-<sha>` to hush-upstream and opens the PR `chore: sync main of kernpunkt/hush` into `main`. If public `main` is already contained in upstream `main`, it says "Nothing to sync".
2. The release commit changes `package.json`, which has a code owner (`.github/CODEOWNERS`). You can't approve your own PR, so the other maintainer approves it.
3. **Merge it with "Create a merge commit". Never "Squash and merge" or "Rebase and merge".** Only a merge commit makes public `main` an ancestor of upstream `main`. Without it, the release script refuses the next release, and every later sync merges against an old base, so lines the factory changed in the meantime conflict.

If a sync PR was squashed or rebased by mistake, run the script again and merge the new PR with a merge commit.

## Conflicts

A sync normally merges without conflicts: the squash commit holds exactly what upstream `main` had when the release branch was cut. It conflicts when upstream changed the same lines again before the back-sync, or when a change made in public and one in upstream touch the same lines. Then the script stops, lists the files and pushes nothing. Merge by hand in your clone:

```sh
git fetch origin && git fetch public
git switch -c sync/public-<date>-<sha> origin/main
git merge --no-ff public/main
```

- Where upstream changed lines after the release, keep upstream's version; it is newer.
- Keep public's `version` in `package.json`, its `CHANGELOG.md` and changes made only in public.
- `pnpm-lock.yaml`: never resolve by hand. Resolve `package.json`, then run `pnpm install` and add the lock file.

Then `pnpm build && pnpm eslint && pnpm test`, `git commit` (the hooks run as usual), push the branch, open the PR with the title `chore: sync main of kernpunkt/hush` and merge it as in step 3 above.

## Tags

Tags exist only in kernpunkt/hush: semantic-release creates them there and does not run in hush-upstream. hush-upstream has the tags up to `v4.3.1`, from the time it was created. The sync script fetches the public tags into your clone (for `git describe` and the like); it doesn't push them to hush-upstream.

## Before the first release

hush-upstream was created from public `main` at `1f30113`, so public `main` is already contained in upstream `main`: the first release needs no back-sync before it.

Two PRs in kernpunkt/hush are parked: kernpunkt/hush#64 (self-hosted Renovate) and kernpunkt/hush#65 (dependency updates). Don't merge them there.

- kernpunkt/hush#65 is redone in hush-upstream, where all development happens, and reaches users with the next release.
- Renovate stays off for now. Once it is set up, it runs in hush-upstream only: install the GitHub App `kt-renovate` on hush-upstream, set the variable `RENOVATE_APP_CLIENT_ID` and the secret `RENOVATE_APP_PRIVATE_KEY` as in kernpunkt/hush, and bring the workflows and `renovate.json` of kernpunkt/hush#64 in by a PR to hush-upstream. Without the app and the secrets, every scheduled run fails and opens an issue. Renovate's PRs change `package.json`, which has a code owner, so a maintainer approves them before they merge.

If either PR is merged in kernpunkt/hush after all, back-sync before the next release, see [Back-sync](#back-sync). For kernpunkt/hush#64, also disable `Renovate` (`.github/workflows/renovate.yml`) in kernpunkt/hush under Actions before its first scheduled run.
