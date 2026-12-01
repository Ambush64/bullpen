---
id: tests-tax
class: tests
verify: npm test
files: [test/tax-regions.test.js]
timeout_sec: 1800
---
Write tests for `src/tax.js` in the new file `test/tax-regions.test.js`, using
`node:test` and `node:assert/strict`. Cover every region's rate, rounding in
both directions, and unknown regions. Do not change the source.
