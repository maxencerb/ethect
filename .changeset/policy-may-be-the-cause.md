---
"@ethect/core": patch
---

**A popup of Coinbase Wallet that was gone before it loaded is no longer blamed on the page alone.** The message names the `Cross-Origin-Opener-Policy` of the page as one possible cause, and says that the popup may have been closed. Some browsers keep the popup under `noopener-allow-popups`.
