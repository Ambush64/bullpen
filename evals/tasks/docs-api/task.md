---
id: docs-api
class: docs
verify: npm test
files: [src/discounts.js, src/shipping.js, src/tax.js, src/inventory.js]
timeout_sec: 1800
---
Add a documentation comment (`/** ... */`) directly above every export of
`src/discounts.js`, `src/shipping.js`, `src/tax.js` and `src/inventory.js`. Each
function comment needs one `@param` line per parameter and should say what is
returned and what is thrown. Change comments only, not code.
