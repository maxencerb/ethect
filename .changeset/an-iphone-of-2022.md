---
"@ethect/ui": patch
---

The button works in Safari before 17.5, as on an iPhone that stays on iOS 16. Safari before 17.4 drew no button, since a function that it does not have was called. Before 17.5 the list had no colours and no sizes, and the page showed through it. A browser without `light-dark()` now has the light colours, and one without popovers has the list over the page. The browsers it is for are those of the summer of 2023 and later: Safari 16.6, Chrome 113, Firefox 117.
