import { describe, expect, it } from "vite-plus/test";
import { address } from "../gallery/data.ts";
import { amount, inShort } from "../src/internal/text/numbers.ts";
import { tell, textOf, type Key } from "../src/internal/text/say.ts";
import * as locales from "../src/locales.ts";

const languages = Object.values(locales);
const keys = Object.keys(locales.en).filter((key) => key !== "locale") as ReadonlyArray<Key>;
const namesIn = (text: string) => (text.match(/\{\w+\}/g) ?? []).toSorted();

/** Words that are the same in both. */
const SAME: Record<string, ReadonlyArray<string>> = { de: ["selector.passkey", "account.wallet"] };

describe("the languages", () => {
  it.each(languages)("$locale has every name in its place, once", (language) => {
    for (const key of keys)
      expect([key, namesIn(language[key])]).toEqual([key, namesIn(locales.en[key])]);
  });

  it.each(languages)("$locale is calm, and none of it is left in English", (language) => {
    for (const key of keys) {
      expect(language[key]).not.toMatch(/[!！]|\.\.\.|'/);
      expect(language[key].trim()).toBe(language[key]);
      expect(language[key]).not.toBe("");
    }
    const same = keys.filter((key) => language[key] === locales.en[key]);
    if (language !== locales.en) expect(same).toEqual(SAME[language.locale] ?? []);
  });

  it("puts a name into a text", () => {
    expect(tell(locales.en, "screen.confirm", { wallet: "MetaMask" })).toBe("Confirm in MetaMask");
    expect(tell(locales.de, "screen.open", { wallet: "$& $1" })).toBe("$& $1 öffnen");
  });
});

describe("a name in a text", () => {
  const open = (wallet: string, texts = locales.en) => textOf(texts, "screen.open", { wallet });
  const marked = (name: string) => `\u2068${name}\u2069`;

  it("is as it is, where it is read from the same side", () => {
    expect(open("MetaMask")).toBe("Open MetaMask");
    expect(open("ウォレット 🦊 (2)")).toBe("Open ウォレット 🦊 (2)");
  });

  it("is between two marks, where it could turn the words around it", () => {
    expect(open("محفظة")).toBe(`Open ${marked("محفظة")}`);
    expect(open("One\u202eowT")).toBe(`Open ${marked("One\u202eowT")}`);
    expect(open("MetaMask", locales.ar)).toContain(marked("MetaMask"));
  });

  it("cannot take its marks away", () => {
    expect(open("One\u2069\u202eowT")).toBe(`Open ${marked("One\u202eowT")}`);
  });
});

describe("an amount", () => {
  const ether = { symbol: "ETH", decimals: 18 };
  const inEnglish = (wei: bigint, of = ether) => amount(locales.en, wei, of);

  it("has six digits that matter, and its whole part whole", () => {
    expect(inEnglish(1_234_500_000_000_000_000n)).toBe("1.2345 ETH");
    expect(inEnglish(1_204_332_500_000_000_000_000_000n)).toBe("1,204,332 ETH");
    expect(inEnglish(12_345_678_900_000_000_000n)).toBe("12.3456 ETH");
    expect(inEnglish(0n)).toBe("0 ETH");
  });

  it("is never more than there is", () => {
    expect(inEnglish(999_999_999_999_999_999n)).toBe("0.999999 ETH");
  });

  it("is never 0 for something that is there", () => {
    expect(inEnglish(1n)).toBe("<0.000001 ETH");
    expect(inEnglish(1_000_000_000_000n)).toBe("0.000001 ETH");
  });

  it("is written for its reader", () => {
    const wei = 1_234_500_000_000_000_000_000n;
    expect(amount(locales.de, wei, ether)).toBe("1.234,5 ETH");
    expect(amount(locales.ja, wei, ether)).toBe("1,234.5 ETH");
    expect(amount(locales.fr, wei, ether).replace(/\s/g, " ")).toBe("1 234,5 ETH");
  });

  it("follows the decimals of its currency", () => {
    expect(inEnglish(1_500_000n, { symbol: "USDC", decimals: 6 })).toBe("1.5 USDC");
    expect(inEnglish(7n, { symbol: "ONE", decimals: 0 })).toBe("7 ONE");
  });
});

it("an address in short is the one that people compare", () => {
  expect(inShort(address)).toBe("0xf39F…2266");
});
