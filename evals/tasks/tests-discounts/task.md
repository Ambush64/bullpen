---
id: tests-discounts
class: tests
verify: npm test
files: [test/discounts.test.js]
timeout_sec: 1800
---
Write thorough tests for `src/discounts.js` in `test/discounts.test.js`, using
`node:test` and `node:assert/strict`. Cover every exported function: normal
cases, boundaries (including a cart exactly at a minimum amount), rounding,
choosing between several rules, and invalid input. Do not change the source.
