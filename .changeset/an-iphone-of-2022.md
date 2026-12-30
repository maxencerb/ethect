---
"@ethect/ui": patch
---

The button works in Safari before 17.5, as on an iPhone that stays on iOS 16. Safari before 17.4 drew no button, since a function that it does not have was called, and before 17.5 the list was there and could not be seen, since each of its sizes and colours was behind `light-dark()`. A browser without `light-dark()` has the light colours. The browsers it is for are those of the summer of 2023 and later: Safari 16.6, Chrome 113, Firefox 117.
