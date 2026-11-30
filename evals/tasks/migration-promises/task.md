---
id: migration-promises
class: migration
verify: npm test
files: [src/catalog.js, src/importer.js, test/catalog.test.js, test/importer.test.js]
timeout_sec: 1800
---
Convert `src/catalog.js` and `src/importer.js` from Node-style callbacks to
promises and `async`/`await`, using `node:fs/promises`. Every exported function
keeps its name and its other parameters, drops the callback parameter and returns
a promise (errors reject). Update their tests to match. No callback code may
remain under `src/`.
