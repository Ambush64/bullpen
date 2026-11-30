---
id: refactor-format
class: refactor
verify: npm test
files: [src/cart.js, src/orders.js, src/receipt.js, src/report.js]
timeout_sec: 1800
---
Several modules format money by hand with `toFixed(2)`. Replace every such place
with `formatCents` from `src/money.js`, which must be the only code that formats
money. Output must stay exactly the same.
