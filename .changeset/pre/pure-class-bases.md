---
"@ethect/core": minor
---

In the built files, the base of a class is wrapped in a function that is called at once and marked pure: `class X extends (/* @__PURE__ */ (() => Base(…))())`. A bundler drops a class nobody uses with everything its base reads. Marked as it was, the call of the base still had its arguments evaluated, and an argument such as `Schema.String` reads a property of an imported namespace, which a bundler keeps with the module it comes from. So an error class that is its own Schema, defined beside a constant, would have shipped Schema with the constant. Every program bundles to the same bytes as before.
