# Brief template

Copy this into `brief.md`. Bullpen rejects a brief without `files` or `verify`.

```markdown
---
title: Add unit tests for src/billing/invoice.ts
class: tests            # tests | refactor | migration | boilerplate | docs | explore | bugfix | review
files: [src/billing/invoice.ts, test/billing/]
verify: npm test -- test/billing
timeout_sec: 900
privacy: normal         # normal | private (excludes backends that may train on data))
max_cost_usd: 0         # 0 = free backends only
---
## Goal

Add unit tests for the invoice total calculation. Cover zero, one and many
line items, rounding, and the tax-exempt path. Do not change production code.

## Constraints

- Only modify the paths listed in `files`.
- Do not add dependencies.
- Do not push, add remotes or change CI configuration.
- Match the existing test style in `test/billing/`.

## Done when

- `npm test -- test/billing` passes.
- Every new test fails if the corresponding branch in `invoice.ts` is removed.

## Output

End with:

## Summary

At most 120 words: what changed, what you verified, what the reviewer must know.

## Risks

- One risk per line, or "none".
```

## Field notes

- `title`: one line, imperative.
- `class`: drives routing in Phase 2; use the closest match.
- `files`: the only paths the worker may touch. Directories are allowed.
- `verify`: run by bullpen inside the worktree. A non-zero exit means
  `failed_verify`.
- `timeout_sec`: hard wall-clock limit; the whole process group is killed.
- `privacy: private`: excludes backends with `trains_on_data: yes|maybe`.
- `max_cost_usd: 0`: free backends only (router filter, Phase 2).

## Good vs bad

- Good: "Add tests for `applyDiscount` in `src/billing/discount.ts`; verify with
  `npm test -- test/billing/discount`."
- Bad: "Fix the billing stuff we discussed." (not self-contained)
- Bad: "Refactor the whole repo." (not file-scoped)
- Bad: any brief containing a key, token, password or `.env` contents.
