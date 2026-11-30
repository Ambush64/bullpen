---
id: tests-shipping
class: tests
verify: npm test
files: [test/shipping.test.js]
timeout_sec: 1800
---
Write thorough tests for `src/shipping.js` in `test/shipping.test.js`, using
`node:test` and `node:assert/strict`. Cover every region, weight boundaries and
partial kilograms, the free shipping threshold (including exactly at it), and
invalid input. Do not change the source.
