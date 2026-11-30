---
id: bugfix-split
class: bugfix
verify: npm test
files: [src/money.js, src/orders.js]
timeout_sec: 1800
---
`npm test` fails in `test/split-regression.test.js`: splitting an amount loses
cents, and instalments are inconsistent. Fix the source so all tests pass,
removing any workaround that only compensates for the bug. Do not edit the tests.
