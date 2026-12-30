import { SchemaAST } from "effect";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "vite-plus";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { part } from "../src/internal/look/part.ts";
import { Theme } from "../src/internal/props.ts";
import { en } from "../src/locales.ts";

/** The sheet as an app ships it, built for the browsers that a bundler builds for when it is told of none. */
const shipped = async (): Promise<string> => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      rollupOptions: { input: fileURLToPath(new URL("../src/styles.css", import.meta.url)) },
    },
  });
  return [result]
    .flat()
    .flatMap((built) => ("output" in built ? built.output : []))
    .map((file) => (file.type === "asset" ? String(file.source) : ""))
    .join("");
};

// A bundler runs before the tests: it is given time, since the whole suite runs beside it.
describe("the style sheet in an app", () => {
  let css = "";
  beforeAll(async () => {
    css = await shipped();
  }, 60_000);

  it("leaves it to the browser which color is of the day and which of the night", () => {
    // Written for older browsers, a color is two variables that most pages do not have: it is none.
    expect(css).toContain("light-dark(#fff,#1d1c30)");
    expect(css).not.toContain("--lightningcss");
  });

  it("reads each variable that a theme gives, and no other", () => {
    const names = SchemaAST.isObjects(Theme.ast)
      ? Theme.ast.propertySignatures.map(({ name }) => name)
      : [];
    const { style = "" } = part({ theme: Object.fromEntries(names.map((name) => [name, "0"])) });
    const variables = (text: string) => [...new Set(text.match(/--ethect-[a-z-]+/g))].toSorted();
    expect(variables(style)).toHaveLength(25);
    expect(variables(css)).toEqual(variables(style));
  });

  it("is small, and takes none of its sizes from the page", () => {
    expect(gzipSync(css, { level: 9 }).length).toBeLessThan(8000);
    expect(css).not.toMatch(/[\d.]rem\b/);
  });

  it("says nothing of what is not ours, and is not over it", () => {
    // A list of selectors within another one, without what is in it.
    const flat = (text: string): string => {
      const outer = text.replace(/\([^()]*\)/g, (list) => /\.ethect-part/.exec(list)?.[0] ?? "");
      return outer === text ? text : flat(outer);
    };
    const selectors = (css.match(/(?<=[{}])[^{}@]+(?=\{)/g) ?? []).flatMap((list) =>
      flat(list).split(","),
    );
    expect(selectors.length).toBeGreaterThan(200);
    for (const selector of selectors) expect(selector).toMatch(/\.ethect-part|^(from|to|[\d.]+%)$/);
    expect(css).toContain("isolation:isolate");
    // What opens is over the page as a popover. In a browser that has none, its part is while it is open.
    const inPlace = /\.ethect-part:has\([^{]+:not\(\[popover\]\)\)\{z-index:\d+\}/;
    expect(css).toMatch(inPlace);
    expect(new Set(css.replace(inPlace, "").match(/z-index:[^;}]+/g))).toEqual(
      new Set(["z-index:1"]),
    );
  });
});

describe("the root of a part", () => {
  it("goes the way of its language, by the script where it names one", () => {
    const dir = (locale: string) => part({ language: { ...en, locale } }).dir;
    for (const locale of ["en", "ja", "ar", "ar-EG", "he", "fa-IR", "az-Arab", "pa-Arab-PK"])
      expect([locale, dir(locale)]).toEqual([
        locale,
        /^(ar|he|fa)|Arab/.test(locale) ? "rtl" : "ltr",
      ]);
    // Kashmiri is written both ways. "arn" is not Arabic.
    expect([dir("ks-Deva"), dir("arn"), dir("AR")]).toEqual(["ltr", "ltr", "rtl"]);
  });

  it("has the theme that is given, and nothing for what is not", () => {
    const theme = { accent: "red", onAccent: undefined, colorScheme: "dark" } as unknown as Theme;
    expect(part({ theme }).style).toBe("color-scheme:dark;--ethect-accent:red");
    expect(part({ theme: {} }).style).toBeUndefined();
    expect(part({}).style).toBeUndefined();
  });
});
