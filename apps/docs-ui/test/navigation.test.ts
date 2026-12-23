/**
 * The navigation tree names pages that exist, each once.
 */
import { assert, describe, it } from "@effect/vitest";

import { pages } from "../src/content.ts";
import { reading } from "../src/navigation/tree.ts";

describe("navigation", () => {
  it("links to pages that exist", () => {
    const missing = reading.filter((link) => !pages.has(link.slug)).map((link) => link.slug);
    assert.deepStrictEqual(missing, []);
  });

  it("links to each page once", () => {
    const slugs = reading.map((link) => link.slug);
    assert.deepStrictEqual(
      slugs.filter((slug, index) => slugs.indexOf(slug) !== index),
      [],
    );
  });
});
