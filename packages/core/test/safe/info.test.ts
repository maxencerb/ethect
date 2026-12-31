/** What `Safe.info` makes of a long list of modules, which a mock gives as the contract does: a page at a time. */
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, Eip1193 } from "../../src/index.ts";
import { Safe } from "../../src/safe.ts";
import { MockProvider, TestSigner } from "../../src/testing.ts";

const [alice, safe] = TestSigner.accounts;
const SENTINEL = `0x${"1".padStart(40, "0")}` as Address.Address;

const modulesOf = (count: number) =>
  Array.from(
    { length: count },
    (_, index) => `0x${(index + 16).toString(16).padStart(40, "0")}` as Address.Address,
  );

/** The node of a Safe that has these modules. `pages` has where each page that was asked starts. */
const nodeOf = (modules: ReadonlyArray<Address.Address>, pages: Array<Address.Address>) => {
  const { Contract } = Safe;
  const at = safe;
  return Eip1193.layer(
    MockProvider.make([
      ...MockProvider.node(),
      MockProvider.read(Contract.VERSION, () => Effect.succeed("1.4.1"), { at }),
      MockProvider.read(Contract.getOwners, () => Effect.succeed([alice]), { at }),
      MockProvider.read(Contract.getThreshold, () => Effect.succeed(1n), { at }),
      MockProvider.read(Contract.nonce, () => Effect.succeed(0n), { at }),
      MockProvider.read(Contract.getStorageAt, () => Effect.succeed("0x"), { at }),
      MockProvider.read(
        Contract.getModulesPaginated,
        (start, size) =>
          Effect.sync(() => {
            pages.push(start);
            const from = start === SENTINEL ? 0 : modules.indexOf(start) + 1;
            const array = modules.slice(from, from + Number(size));
            const isLast = from + array.length === modules.length;
            return { array, next: isLast ? SENTINEL : array.at(-1)! };
          }),
        { at },
      ),
    ]),
  );
};

describe("the modules of a Safe", () => {
  it.effect.each([0, 1, 49, 50, 51, 100, 999, 1000])("are all read: %d of them", (count) =>
    Effect.gen(function* () {
      const modules = modulesOf(count);
      const pages: Array<Address.Address> = [];
      const info = yield* Effect.provide(Safe.info(safe), nodeOf(modules, pages));
      assert.deepStrictEqual(info.modules, modules);
      // a page that is full may have one after it
      assert.strictEqual(pages.length, Math.floor(count / 50) + 1);
    }),
  );

  it.effect.each([1001, 1050, 5000])(
    "are at most 1000: a contract that has %d is no Safe",
    (count) =>
      Effect.gen(function* () {
        const pages: Array<Address.Address> = [];
        const refused = yield* Effect.flip(
          Effect.provide(Safe.info(safe), nodeOf(modulesOf(count), pages)),
        );
        assert.include(refused.message, "it says that it has more than 1000 modules");
        assert.deepInclude(refused, { _tag: "SafeError", reason: { _tag: "NotASafe" } });
        assert.isAtMost(pages.length, 21);
      }),
  );
});
