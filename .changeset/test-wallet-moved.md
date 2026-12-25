---
"@ethect/core": patch
---

**A `TestWallet` like Rainbow sends an open payment on the chain it was moved to.** That is what Rainbow does when the page asks for another chain while a payment waits, and it pays on the wrong one. Like Rabby or Ambire, the payment stays and goes where it was for. All of them refused it, as MetaMask does, so no test could see the loss.
