---
"@ethect/core": minor
---

A test of an app in a Safe can have two things more happen, which the real Safe{Wallet} does. `page.goTo(other)` has the user go to another Safe while the app stays open. `page.lag` makes Safe's service late, until `page.catchUp`: it calls cancelled what was just executed.
