import { describe, expect, it } from "vite-plus/test";
import { Address } from "@ethect/core";
import { check, type Found, read, textOf } from "../src/list.ts";
import { ETHER, type Payment, USDC } from "../src/payments.ts";

const ADA = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65";
const GRACE = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc";
const PAYER = Address.makeUnsafe("0x5afe5afE5afE5afE5afE5aFe5aFe5Afe5Afe5AfE");
const plenty = { USDC: 10n ** 12n, ETH: 10n ** 24n };

const checked = (text: string, { held = plenty, token = USDC, names = {} } = {}) =>
  check(read(text, token), new Map(Object.entries<Found>(names)), PAYER, held);
/** What is wrong with each line. */
const problems = (text: string) => checked(text).lines.map(({ problem }) => problem);

describe("a list", () => {
  it("is read as a spreadsheet and as a person write it", () => {
    const text = [
      "Address,Amount,Note",
      `${ADA}, 1250.5, Invoice 12`,
      `eth:${GRACE}\t0.2 eth\tTravel`,
      "",
      `${ADA};7;"Rent; and ""more"""`,
      `${GRACE},1 USDC`,
      `${GRACE},2,one, two`,
    ].join("\r\n");
    const { payments, isReady, lines } = checked(text);
    expect(isReady).toBe(true);
    expect(lines.map(({ number }) => number)).toEqual([2, 3, 5, 6, 7]);
    expect(payments.map(({ amount, note }) => [amount, note])).toEqual([
      [1_250_500_000n, "Invoice 12"],
      [200_000_000_000_000_000n, "Travel"],
      [7_000_000n, 'Rent; and "more"'],
      [1_000_000n, ""],
      [2_000_000n, "one, two"],
    ]);
    expect(payments[1]!.token).toBeUndefined();
  });

  it("says what is wrong with a line", () => {
    const wrong = (line: string) => problems(line)[0];
    expect(wrong("ada, 1")).toMatch("neither an address nor a name");
    expect(wrong("0x15d3, 1")).toBe("An address has 40 characters after 0x, and this one has 4");
    expect(wrong(`${ADA.replace("15d34A", "15d34a")}, 1`)).toBe(
      "A letter of this address is wrong. Copy it again",
    );
    expect(wrong(`matic:${ADA}, 1`)).toBe("This is an address of another chain, matic");
    expect(wrong(`${ADA}, 1.0000001`)).toBe("USDC has 6 decimals at most");
    expect(wrong(`${ADA}, 1 DAI`)).toBe("This page pays in USDC and in ETH, not in DAI");
    expect(wrong(ADA)).toBe("The amount is missing");
    expect(wrong(`${ADA}, 0`)).toBe("This pays nothing");
    expect(wrong(`${ADA}, -1`)).toBe("An amount cannot be negative");
    expect(wrong(`${ADA}, 1e3`)).toBe("“1e3” is no amount. Write 1250.5, with no comma");
    expect(wrong(`${ADA}, 1,500`)).toMatch("Is the amount 1,500?");
    expect(wrong(`${ADA}\t1,500`)).toBe("“1,500” is no amount. Write 1250.5, with no comma");
    expect(wrong(`${PAYER}, 1`)).toBe("This is the account that pays");
    expect(wrong(`${Address.zero}, 1`)).toMatch("nobody's");
    expect(wrong(`${USDC.address}, 1`)).toMatch("the contract of a token");
  });

  it("finds a payment that is there twice, by its name too", () => {
    const names = { "ada.eth": { status: "found", address: Address.makeUnsafe(ADA) } } as const;
    const text = `${ADA}, 1, rent\nada.eth, 1.0, rent\n${ADA}, 1, food`;
    expect(checked(text, { names }).lines.map(({ problem }) => problem)).toEqual([
      undefined,
      "The same as line 1. If both are right, give them two notes",
      undefined,
    ]);
  });

  it("waits for a name, and is not ready without it", () => {
    expect(checked("ada.eth, 1").lines[0]!.state).toBe("looking");
    expect(checked("ada.eth, 1").isReady).toBe(false);
  });

  it("is no more than what is held, of each token", () => {
    const held = { USDC: 10_000_000n, ETH: 0n };
    expect(checked(`${ADA}, 6\n${GRACE}, 5`, { held }).problems).toEqual([
      "The list pays 11 USDC, and there is 10 USDC",
    ]);
    expect(checked(`${ADA}, 6\n${GRACE}, 1`, { held, token: ETHER }).problems).toEqual([
      "The list pays 7 ETH, and there is 0 ETH",
    ]);
  });

  it("holds 200 payments", () => {
    const lines = (count: number) =>
      Array.from({ length: count }, (_, index) => `${ADA}, 1, ${index}`).join("\n");
    expect(checked(lines(200)).isReady).toBe(true);
    expect(checked(lines(201)).problems).toEqual([
      "This list has 201 payments. 200 at most go in one",
    ]);
  });

  it("is the same once written and read again", () => {
    const { payments } = checked(`${ADA}, 1.5, "a, ""b"""\n${GRACE}, 0.1 ETH`);
    const again: ReadonlyArray<Payment> = checked(textOf(payments)).payments;
    expect(again).toEqual(payments);
  });
});
