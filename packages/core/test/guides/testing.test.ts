import { Effect } from "effect";
import { programs } from "../harness/page.ts";

// The test files of `guides/testing`, taken from the page. Loading one gives its tests to Vitest:
// what passes here is what the page shows. The one of the fork needs a public node: it is not here.

await programs("guides/testing", [
  "app.ts",
  "balance.test.ts",
  "tip.test.ts",
  "visit.test.ts",
]).pipe(Effect.scoped, Effect.runPromise);
