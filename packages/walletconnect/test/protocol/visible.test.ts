/** What an app wrote, as a person can read it. */
import { assert, describe, it } from "@effect/vitest";
import { visible } from "../../src/protocol/visible.ts";

const at = (...codes: ReadonlyArray<number>) => String.fromCodePoint(...codes);

describe("a text of an app", () => {
  it("stays as it is when it hides nothing, emoji included", () => {
    for (const text of [
      "",
      "Sign in to example.com:\n\tI accept 1,000.50 € — d’accord",
      "日本語 العربية עברית हिन्दी",
      // marks of Arabic that are seen, a braille pattern with dots, what stands for a letter nobody has
      at(0x0600, 0x0661, 0x06dd, 0x2801, 0xfffd),
      // a family, a skin tone with a tool, a heart in colours, a flag, a key
      at(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467),
      at(0x1f469, 0x1f3fd, 0x200d, 0x1f4bb),
      at(0x2764, 0xfe0f, 0x200d, 0x1f525),
      at(0x1f1eb, 0x1f1f7, 0x31, 0xfe0f, 0x20e3),
    ]) {
      assert.strictEqual(visible(text), text);
    }
  });

  it("has each character written out that is not seen, or that turns the others", () => {
    for (const code of [
      // the marks of direction, and what they are closed with
      0x200e, 0x200f, 0x061c, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068,
      0x2069,
      // nothing at all: of no width, soft hyphens, fillers, tags, what picks a variant
      0x200b, 0x200c, 0x2060, 0xfeff, 0x00ad, 0x034f, 0x115f, 0x3164, 0xffa0, 0x180e, 0xe0061,
      0xfe0e, 0xfe0f,
      // controls, and what breaks a line without being one
      0x00, 0x08, 0x0d, 0x1b, 0x7f, 0x85, 0x9b, 0x2028, 0x2029,
      // the marks of an annotation, and a braille pattern with no dot
      0xfff9, 0xfffa, 0xfffb, 0x2800,
    ]) {
      const hex = code.toString(16).toUpperCase().padStart(4, "0");
      assert.strictEqual(visible(`a${at(code)}b`), `a⟨U+${hex}⟩b`);
    }
    assert.strictEqual(visible(`Pay 1${at(0xfe0f)}0`), "Pay 1⟨U+FE0F⟩0");
    // what joins two emoji hides between two letters, and after one emoji
    assert.strictEqual(visible(`pay${at(0x200d)}pal`), "pay⟨U+200D⟩pal");
    assert.strictEqual(visible(at(0x1f468, 0x200d)), `${at(0x1f468)}⟨U+200D⟩`);
  });

  it("is read in a time that goes with its length", () => {
    const before = performance.now();
    visible(`a${at(0x200d)}`.repeat(200_000));
    visible(at(0x1f468, 0x200d).repeat(100_000));
    assert.isBelow(performance.now() - before, 2000);
  });
});
