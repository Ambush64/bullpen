---
id: refactor-validate
class: refactor
verify: npm test
files: [src/validate.js, src/cart.js, src/inventory.js, src/orders.js]
timeout_sec: 1800
---
The same quantity check is repeated in several modules. Move it into a new module
`src/validate.js` exporting `assertPositiveInt(qty)`, which throws
`quantity must be a positive integer`, and use it everywhere. The message must
appear only in that module. Behaviour must stay the same.
