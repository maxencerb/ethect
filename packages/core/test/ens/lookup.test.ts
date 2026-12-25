import { assert, describe, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";
import { decodeFunctionData, encodeAbiParameters } from "viem";
import { Address, Hex, TransportError } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import * as Names from "./names.ts";

// `Ens.lookup`: what a person typed in a field that takes a name or an address.

const VITALIK = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045" as Address.Address;
const address = (value: Hex.Hex) => encodeAbiParameters([{ type: "address" }], [value]);
const found = (account: Ens.Account) => Result.succeed(Option.some(account));

const refused = (message: string) => new Ens.Error({ reason: { _tag: "InvalidName" }, message });

/** What a text gives, over a reader that answers every read with `answer`, and the reads made. */
const typing = (
  typed: string,
  answer: Parameters<typeof Names.make>[0]["answer"],
  options?: { chainId: number },
) => {
  const names = Names.make({ answer });
  return Effect.map(
    Effect.result(Effect.provide(Ens.lookup(typed, options), names.layer)),
    (result) => ({ result, reads: names.requests.length }),
  );
};

describe("Ens.lookup", () => {
  it.effect("a name: its address, and the name normalised, from one read", () =>
    Effect.gen(function* () {
      const { result, reads } = yield* typing("  Vitalik.ETH\n", () =>
        Names.resolved(address(VITALIK)),
      );
      assert.deepStrictEqual(result, found({ address: VITALIK, name: "vitalik.eth" }));
      assert.strictEqual(reads, 1);
    }),
  );

  it.effect("a name with no address is none", () =>
    Effect.gen(function* () {
      const { result } = yield* typing("nobody.eth", () => Names.resolved(address(Address.zero)));
      assert.deepStrictEqual(result, Result.succeed(Option.none()));
    }),
  );

  it.effect("an address: itself, and the primary name that points back, from one read", () =>
    Effect.gen(function* () {
      const { result, reads } = yield* typing(` ${Address.checksum(VITALIK)} `, () =>
        Names.reversed("vitalik.eth"),
      );
      assert.deepStrictEqual(result, found({ address: VITALIK, name: "vitalik.eth" }));
      assert.strictEqual(reads, 1);
    }),
  );

  it.effect("an address with no name, or whose name does not hold, has none", () =>
    Effect.gen(function* () {
      const mismatch = Names.reverting({
        abi: Names.universal,
        errorName: "ReverseAddressMismatch",
        args: ["vitalik.eth", VITALIK],
      });
      const broken = Names.reverting({
        abi: Names.universal,
        errorName: "Error",
        args: ["broken"],
      });
      // no name, one of somebody else, a look-alike, a resolver that is broken, no answer to read
      for (const answer of [
        Names.reversed(""),
        mismatch,
        Names.reversed("vit\u0430lik.eth"),
        broken,
        "0x" as const,
      ]) {
        const { result } = yield* typing(VITALIK, () => answer);
        assert.deepStrictEqual(result, found({ address: VITALIK }));
      }
    }),
  );

  it.effect("a broken resolver is a failure for a name: it may well have an address", () =>
    Effect.gen(function* () {
      const { result } = yield* typing("vitalik.eth", () => "0x");
      assert.strictEqual(
        Result.getOrThrow(Result.flip(result as Result.Result<never, Ens.Error>)).reason._tag,
        "Resolver",
      );
    }),
  );

  it.effect("a node that does not answer is a failure, for a name and for an address", () =>
    Effect.gen(function* () {
      const down = new TransportError.TransportError({
        reason: { _tag: "Timeout" },
        message: "no answer",
      });
      for (const typed of ["vitalik.eth", VITALIK]) {
        const { result } = yield* typing(typed, () => Effect.fail(down));
        assert.deepStrictEqual(result, Result.fail(down));
      }
    }),
  );

  it.effect("what is neither is refused with what to tell the person, and nothing is read", () =>
    Effect.gen(function* () {
      const capital = "0xD8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
      const said: ReadonlyArray<readonly [string, string]> = [
        ["", "An empty text is neither an address nor a name, such as alice.eth"],
        ["vitalik", "vitalik is neither an address nor a name, such as alice.eth"],
        [
          "p".repeat(60),
          "This text of 60 characters is neither an address nor a name, such as alice.eth",
        ],
        [capital, Result.getOrThrow(Result.flip(Address.makeResult(capital))).message],
        [
          "ac09".repeat(16),
          "Not a valid name: 64 hex digits, which may be a private key. Nothing was sent",
        ],
        ["vitalik,eth", 'Not a valid name: disallowed character: ","\u200e {2C}'],
      ];
      for (const [typed, message] of said) {
        const { result, reads } = yield* typing(typed, () => Effect.die("nothing is read"));
        assert.deepStrictEqual(result, Result.fail(refused(message)));
        assert.strictEqual(reads, 0);
      }
    }),
  );

  it.effect("an address with .eth after it is refused, but where it leads to that address", () =>
    Effect.gen(function* () {
      const digits = Address.checksum(VITALIK).slice(2);
      const other = `0x${"2379".repeat(10)}` as const;
      const end = "write the address alone";
      for (const options of [undefined, { chainId: 8453 }]) {
        const leads = (to: Hex.Hex) =>
          Names.resolved(
            options === undefined ? address(to) : encodeAbiParameters([{ type: "bytes" }], [to]),
          );
        const wide = digits.replace(/\d/g, (digit) => String.fromCodePoint(0xff10 + Number(digit)));
        for (const typed of [
          `0x${digits}.eth`,
          `${digits}.eth`,
          `0X${digits}.cb.id`,
          `0x${wide}.eth`,
        ]) {
          const shown = `${typed} is an address with ${typed.slice(typed.indexOf("."))} after it`;
          const stranger = yield* typing(typed, () => leads(other), options);
          const elsewhere = `${shown}. As a name it leads to another account, ${other}: ${end}`;
          assert.deepStrictEqual(stranger.result, Result.fail(refused(elsewhere)));
          const nobody = yield* typing(typed, () => leads(Address.zero), options);
          const nowhere = `${shown}. As a name it leads nowhere: ${end}`;
          assert.deepStrictEqual(nobody.result, Result.fail(refused(nowhere)));
          const itself = yield* typing(typed, () => leads(VITALIK), options);
          const name = typed.toLowerCase().replace(wide.toLowerCase(), digits.toLowerCase());
          assert.deepStrictEqual(itself.result, found({ address: VITALIK, name }));
        }
      }
    }),
  );

  it.effect("an address is not shown under a name that is another address", () =>
    Effect.gen(function* () {
      const digits = VITALIK.slice(2);
      for (const name of [`0x${"c02a".repeat(10)}.eth`, `${"c02a".repeat(10)}.eth`]) {
        const { result } = yield* typing(VITALIK, () => Names.reversed(name));
        assert.deepStrictEqual(result, found({ address: VITALIK }));
      }
      for (const name of [`0x${digits}.eth`, `${digits}.eth`]) {
        const { result } = yield* typing(Address.checksum(VITALIK), () => Names.reversed(name));
        assert.deepStrictEqual(result, found({ address: VITALIK, name }));
      }
    }),
  );

  it.effect("on another chain: the address and the name there, and no chain is refused", () =>
    Effect.gen(function* () {
      const onBase = encodeAbiParameters([{ type: "bytes" }], [VITALIK]);
      const name = yield* typing("vitalik.eth", () => Names.resolved(onBase), { chainId: 8453 });
      assert.deepStrictEqual(name.result, found({ address: VITALIK, name: "vitalik.eth" }));
      // the name of an address on Base may be another than its name on Ethereum
      const names = Names.make({ answer: () => Names.reversed("vitalik.base.eth") });
      const known = yield* Effect.provide(Ens.lookup(VITALIK, { chainId: 8453 }), names.layer);
      assert.deepStrictEqual(known, Option.some({ address: VITALIK, name: "vitalik.base.eth" }));
      const asked = decodeFunctionData({ abi: Names.universal, data: names.requests[0]!.data });
      assert.strictEqual(asked.functionName, "reverseWithGateways");
      assert.strictEqual(asked.args[1], 0x8000_0000n + 8453n);
      for (const typed of ["vitalik.eth", VITALIK]) {
        const { result, reads } = yield* typing(typed, () => Effect.die("nothing is read"), {
          chainId: -1,
        });
        assert.isTrue(Result.isFailure(result));
        assert.strictEqual(reads, 0);
      }
    }),
  );
});
