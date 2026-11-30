---
id: tests-suite
class: tests
verify: npm test
files: [test/shipping.test.js, test/discounts.test.js, test/inventory.test.js]
timeout_sec: 1800
---
Write three test files.

Write thorough tests for `src/shipping.js` in `test/shipping.test.js`, using
`node:test` and `node:assert/strict`. Cover every region, weight boundaries and
partial kilograms, the free shipping threshold (including exactly at it), and
invalid input.

Write thorough tests for `src/discounts.js` in `test/discounts.test.js`, using
`node:test` and `node:assert/strict`. Cover every exported function: normal
cases, boundaries (including a cart exactly at a minimum amount), rounding,
choosing between several rules, and invalid input.

Write thorough tests for `src/inventory.js` in `test/inventory.test.js`, using
`node:test` and `node:assert/strict`. Cover every exported function: reserving
all remaining stock, releasing, unknown products, and invalid quantities.

Do not change the source.
