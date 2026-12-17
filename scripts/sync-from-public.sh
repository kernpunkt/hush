#!/usr/bin/env bash
# Opens the back-sync PR: main of kernpunkt/hush merged into main of kernpunkt/hush-upstream.
# The PR must be merged with "Create a merge commit", see RELEASING.md.
#
# Usage: scripts/sync-from-public.sh [--dry-run]
#
# Works on refs only: it never changes your working tree or your current branch. The merge
# happens in a temporary worktree, which is removed at the end.
set -euo pipefail

UPSTREAM_REPO="kernpunkt/hush-upstream"
PUBLIC_REPO="kernpunkt/hush"
PR_TITLE="chore: sync main of kernpunkt/hush"

usage() {
  echo "Usage: scripts/sync-from-public.sh [--dry-run]" >&2
  exit 2
}

die() {
  echo "Error: $*" >&2
  exit 1
}

# Checks that the remote exists and points at the expected GitHub repo.
check_remote() {
  local name=$1 repo=$2 url pattern
  url=$(git remote get-url "$name" 2>/dev/null) ||
    die "the remote '$name' is missing. Add it: git remote add $name git@github.com:$repo.git"
  pattern="[:/]${repo}(\.git)?/?\$"
  [[ $url =~ $pattern ]] ||
    die "the remote '$name' points at $url, expected $repo."
}

dry_run=false
for arg in "$@"; do
  case $arg in
    --dry-run) dry_run=true ;;
    *) usage ;;
  esac
done

cd "$(git rev-parse --show-toplevel)"
check_remote origin "$UPSTREAM_REPO"
check_remote public "$PUBLIC_REPO"
gh auth status --hostname github.com >/dev/null 2>&1 ||
  die "gh is not logged in to github.com. Run: gh auth login"

git fetch --quiet --no-tags origin "+refs/heads/main:refs/remotes/origin/main"
git fetch --quiet --no-tags public "+refs/heads/main:refs/remotes/public/main"
# Tags exist only in the public repo. Fetch them for git describe & co.; they are not pushed.
git fetch --quiet --no-tags public "refs/tags/*:refs/tags/*" ||
  echo "Warning: could not fetch all tags of $PUBLIC_REPO; continuing." >&2
upstream_sha=$(git rev-parse refs/remotes/origin/main)
public_sha=$(git rev-parse refs/remotes/public/main)
short_public=$(git rev-parse --short=7 "$public_sha")

if git merge-base --is-ancestor "$public_sha" "$upstream_sha"; then
  echo "Nothing to sync: main of $PUBLIC_REPO ($short_public) is already contained in main of $UPSTREAM_REPO."
  exit 0
fi

open_prs=$(gh pr list -R "$UPSTREAM_REPO" --state open --json headRefName,url \
  --jq '.[] | select(.headRefName | startswith("sync/public-")) | .url')
[[ -z $open_prs ]] ||
  die "a sync PR is already open in $UPSTREAM_REPO: $open_prs
Merge it (with a merge commit) or close it first."

branch="sync/public-$(date +%Y-%m-%d)-$short_public"
if git ls-remote --exit-code --heads origin "refs/heads/$branch" >/dev/null; then
  die "the branch $branch already exists in $UPSTREAM_REPO."
fi

tmp_dir=$(mktemp -d)
worktree="$tmp_dir/hush-sync"
cleanup() {
  git worktree remove --force "$worktree" 2>/dev/null || true
  rm -rf "$tmp_dir"
  git worktree prune || true
}
trap cleanup EXIT

git worktree add --quiet --detach "$worktree" "$upstream_sha"
message="Merge main of $PUBLIC_REPO into main of $UPSTREAM_REPO"
if ! merge_output=$(git -C "$worktree" merge --no-ff --no-commit "$public_sha" 2>&1); then
  conflicts=$(git -C "$worktree" diff --name-only --diff-filter=U)
  [[ -n $conflicts ]] || die "git merge failed:
$merge_output"
  die "merging main of $PUBLIC_REPO ($short_public) into main of $UPSTREAM_REPO conflicts in:
$conflicts
Nothing was pushed. Resolve the merge by hand as described in RELEASING.md under \"Conflicts\"."
fi

# The merge commit is written with commit-tree instead of git commit: the husky hooks need
# node_modules, which the temporary worktree doesn't have. A merge without conflicts has no
# own changes for lint-staged to check, and commitlint ignores "Merge … into …" messages.
tree=$(git -C "$worktree" write-tree)
commits=$(git log --no-merges --format='%h %s' "$upstream_sha..$public_sha")
files=$(git diff --stat "$upstream_sha" "$tree")

body="Merges \`main\` of \`$PUBLIC_REPO\` (\`$short_public\`) back into \`main\`, see \`RELEASING.md\`.

**Merge with \"Create a merge commit\". Never squash or rebase**: only a merge commit makes \`main\` of \`$PUBLIC_REPO\` part of the history of \`main\` here. Otherwise the next release is refused, and later syncs conflict.

Files with a code owner (such as \`package.json\`, which every release changes) need the approval of a maintainer other than the author.

Commits from \`$PUBLIC_REPO\`:

\`\`\`
$commits
\`\`\`

Changes:

\`\`\`
$files
\`\`\`"

echo "Merge of main of $PUBLIC_REPO ($short_public) into main of $UPSTREAM_REPO ($(git rev-parse --short=7 "$upstream_sha")) is clean."
echo

if $dry_run; then
  echo "Dry run, nothing pushed or opened. Would run:"
  echo "  git push origin <merge commit>:refs/heads/$branch"
  echo "  gh pr create -R $UPSTREAM_REPO --base main --head $branch --title \"$PR_TITLE\""
  echo
  echo "PR body:"
  printf '%s\n' "$body" | sed 's/^/  | /'
  exit 0
fi

merge_sha=$(git commit-tree "$tree" -p "$upstream_sha" -p "$public_sha" -m "$message")
git push --quiet origin "$merge_sha:refs/heads/$branch"
pr_url=$(gh pr create -R "$UPSTREAM_REPO" --base main --head "$branch" --title "$PR_TITLE" --body "$body")
echo "Opened $pr_url"
echo "Merge it with \"Create a merge commit\" once another maintainer approved it."
