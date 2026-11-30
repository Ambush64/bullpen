---
id: bugfix-dates
class: bugfix
verify: npm test
files: [src/dates.js]
timeout_sec: 1800
---
`npm test` fails in `test/dates-regression.test.js`: delivery dates land on days
we do not ship. Fix the source so all tests pass. Do not edit the tests.
