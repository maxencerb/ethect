---
"@ethect/ui": patch
---

The button works in Safari before 18.2, as on an iPhone that stays on iOS 16. A press on it opened no list there, and the button went away: the dialog under it reads a style that Safari has since 18.2 only. Before 17.5 it had no colours and no sizes, too. With two buttons in one page, the press crashed the page in Safari 17.4 to 18.2: each button now has a style sheet of its own.

A browser without `light-dark()` now has the light colours, and one without popovers has the list over the page. In Chrome before 121, a program could open the list in a button that the page hides. The browsers it is for are those of 2023 and later: Safari 16.6, Chrome 113, Firefox 121.
