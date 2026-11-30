---
id: tests-inventory
class: tests
verify: npm test
files: [test/inventory.test.js]
timeout_sec: 1800
---
Write thorough tests for `src/inventory.js` in `test/inventory.test.js`, using
`node:test` and `node:assert/strict`. Cover every exported function: reserving
all remaining stock, releasing, unknown products, and invalid quantities. Do not
change the source.
