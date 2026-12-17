#!/usr/bin/env bash
# Opens the release PR: main of kernpunkt/hush-upstream into main of kernpunkt/hush.
# The PR is squash-merged there with the given title, see RELEASING.md.
#
# Usage: scripts/release-to-public.sh [--dry-run] "<Conventional Commits title>"
#
# Works on refs only: it never changes your working tree or your current branch.
set -euo pipefail

UPSTREAM_REPO="kernpunkt/hush-upstream"
PUBLIC_REPO="kernpunkt/hush"
TITLE_PATTERN='^(feat|fix|perf|refactor|docs|test|build|ci|chore|revert|style)(\(.+\))?!?: .+'
BREAKING_PATTERN='^[a-z]+(\(.+\))?!: '

usage() {
  echo "Usage: scripts/release-to-public.sh [--dry-run] \"<Conventional Commits title>\"" >&2
  echo "Example: scripts/release-to-public.sh \"feat: azure key vault backend\"" >&2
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
title=""
for arg in "$@"; do
  case $arg in
    --dry-run) dry_run=true ;;
    -*) usage ;;
    *)
      [[ -z $title ]] || usage
      title=$arg
      ;;
  esac
done
[[ -n $title ]] || usage

[[ $title =~ $TITLE_PATTERN ]] ||
  die "'$title' is not a Conventional Commits title, e.g. 'feat: azure key vault backend'."
type=${BASH_REMATCH[1]}
if [[ $title =~ $BREAKING_PATTERN ]]; then
  bump="major"
elif [[ $type == feat ]]; then
  bump="minor"
elif [[ $type == fix || $type == perf ]]; then
  bump="patch"
else
  bump=""
fi

cd "$(git rev-parse --show-toplevel)"
check_remote origin "$UPSTREAM_REPO"
check_remote public "$PUBLIC_REPO"
gh auth status --hostname github.com >/dev/null 2>&1 ||
  die "gh is not logged in to github.com. Run: gh auth login"

git fetch --quiet --no-tags origin "+refs/heads/main:refs/remotes/origin/main"
git fetch --quiet --no-tags public "+refs/heads/main:refs/remotes/public/main"
upstream_sha=$(git rev-parse refs/remotes/origin/main)
public_sha=$(git rev-parse refs/remotes/public/main)

git merge-base --is-ancestor "$public_sha" "$upstream_sha" ||
  die "main of $PUBLIC_REPO ($(git rev-parse --short "$public_sha")) is not contained in main of $UPSTREAM_REPO.
Back-sync first: run scripts/sync-from-public.sh, merge its PR with \"Create a merge commit\", then run this again."

if git diff --quiet "$public_sha" "$upstream_sha"; then
  die "nothing to release: main of $UPSTREAM_REPO has the same content as main of $PUBLIC_REPO."
fi

open_prs=$(gh pr list -R "$PUBLIC_REPO" --state open --json headRefName,url \
  --jq '.[] | select(.headRefName | startswith("release/")) | .url')
[[ -z $open_prs ]] ||
  die "a release PR is already open in $PUBLIC_REPO: $open_prs
Merge or close it first."

short_sha=$(git rev-parse --short=7 "$upstream_sha")
branch="release/$(date +%Y-%m-%d)-$short_sha"
if git ls-remote --exit-code --heads public "refs/heads/$branch" >/dev/null; then
  die "the branch $branch already exists in $PUBLIC_REPO."
fi

commits=$(git log --no-merges --format='%h %s' "$public_sha..$upstream_sha")
commit_count=$(printf '%s\n' "$commits" | grep -c . || true)

# The commit list is in a code block, so that "(#n)" (PRs in hush-upstream) and
# "@name" in it neither link to the wrong PRs nor notify anyone here.
body="Release from \`$UPSTREAM_REPO\` (\`$short_sha\`), see \`RELEASING.md\`.

**Merge with \"Squash and merge\"**, keep the title exactly as it is:

\`\`\`
$title
\`\`\`

and **delete the commit message body** that GitHub fills in from the commits below, so that they stay out of the history of \`main\`.

Commits since the last release ($commit_count, without merge commits):

\`\`\`
$commits
\`\`\`"

if [[ -n $bump ]]; then
  echo "Release: '$title' makes semantic-release cut a $bump release."
else
  echo "Warning: '$title' triggers no release (only feat, fix, perf and breaking changes do)." >&2
fi
echo "Commits since the last release: $commit_count"
echo

if $dry_run; then
  echo "Dry run, nothing pushed or opened. Would run:"
  echo "  git push public $short_sha:refs/heads/$branch"
  echo "  gh pr create -R $PUBLIC_REPO --base main --head $branch --title \"$title\""
  echo
  echo "PR body:"
  printf '%s\n' "$body" | sed 's/^/  | /'
  exit 0
fi

git push --quiet public "$upstream_sha:refs/heads/$branch"
pr_url=$(gh pr create -R "$PUBLIC_REPO" --base main --head "$branch" --title "$title" --body "$body")
echo "Opened $pr_url"
echo "Squash-merge it with exactly this title and an empty body, then run scripts/sync-from-public.sh."
