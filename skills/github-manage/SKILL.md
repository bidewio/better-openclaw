---
name: github-manage
description: "Work with GitHub issues, pull requests, Actions and releases using the gh CLI."
metadata:
  openclaw:
    emoji: "🐙"
---

# GitHub with the gh CLI

Requires `gh` authenticated with `gh auth login` or a `GH_TOKEN` environment variable.

## Issues and pull requests

```bash
gh issue list --repo owner/repo --state open --limit 20
gh issue create --repo owner/repo --title "Bug: ..." --body-file issue.md --label bug
gh pr list --repo owner/repo --search "review-requested:@me"
gh pr view 123 --repo owner/repo --comments
gh pr diff 123 --repo owner/repo
gh pr checks 123 --repo owner/repo
gh pr review 123 --repo owner/repo --comment --body "Looks good once tests pass."
```

## Actions

```bash
gh run list --repo owner/repo --limit 10
gh run view <run-id> --repo owner/repo --log-failed
gh workflow run deploy.yml --repo owner/repo -f environment=staging
```

## Releases and API

```bash
gh release list --repo owner/repo
gh api repos/owner/repo/contributors --jq '.[].login'
```

## Tips
- Use `--json field1,field2 --jq ...` for machine-readable output.
- Never merge, close, delete branches or force-push without explicit confirmation.
