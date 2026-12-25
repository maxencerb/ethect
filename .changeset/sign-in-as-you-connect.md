---
"@ethect/core": patch
---

**A page that only connects with `Siwe.connect` is smaller.** The second prompt, `personal_sign`, is asked of the wallet itself, so typed data, transactions and batches stay out of the page: `Siwe.connect` adds 10.5 kB less minified, 3.8 kB gzipped.
