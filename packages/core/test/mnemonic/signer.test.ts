import { assert, describe, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { mnemonicToAccount } from "viem/accounts";
import { Address, Signer, SignOnly } from "../../src/index.ts";
import { Mnemonic } from "../../src/mnemonic.ts";
import { english } from "../../src/mnemonic/wordlists/english.ts";
import * as Fixtures from "../crypto/typedData.fixtures.ts";
import { given } from "./kit.ts";

const junk = "test test test test test test test test test test test junk";

/** Account 0 and 1, account 0 of the second set of Ledger Wallet, and one of no wallet. */
const paths = [Mnemonic.path(0), Mnemonic.path(1), "m/44'/60'/1'/0/0", "m/0'/7"] as const;

/** viem's account at a path of the phrase. */
const viemAt = (path: string, passphrase?: string) =>
  mnemonicToAccount(junk, {
    path: path as "m/44'/60'/0'/0/0",
    ...(passphrase === undefined ? {} : { passphrase }),
  });

const signed = (from: Parameters<typeof Signer.signMessage>[1]) =>
  Effect.all([Signer.signMessage("hello", from), Signer.signTypedData(Fixtures.permit, from)]);

describe("Mnemonic.signer", () => {
  it.effect("holds account 0 when nothing says which", () =>
    Effect.gen(function* () {
      const phrase = yield* given(junk, english);
      const accounts = yield* Signer.accounts.pipe(Effect.provide(Mnemonic.signer(phrase)));
      assert.deepStrictEqual(accounts, [
        Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"),
      ]);
    }),
  );

  it.effect("holds an account for each path, which signs as viem's does", () =>
    Effect.gen(function* () {
      const phrase = yield* given(junk, english);
      for (const passphrase of [undefined, "TREZOR"]) {
        const Accounts = Mnemonic.signer(phrase, {
          paths,
          ...(passphrase === undefined ? {} : { passphrase: Redacted.make(passphrase) }),
        });
        yield* Effect.gen(function* () {
          const accounts = yield* Signer.accounts;
          const viem = paths.map((path) => viemAt(path, passphrase));
          assert.deepStrictEqual(
            accounts,
            viem.map(({ address }) => Address.makeUnsafe(address)),
          );
          for (const [index, account] of viem.entries()) {
            const [message, typed] = yield* signed({ from: accounts[index]! });
            assert.strictEqual(
              message,
              yield* Effect.promise(() => account.signMessage({ message: "hello" })),
            );
            assert.strictEqual(
              typed,
              yield* Effect.promise(() => account.signTypedData(Fixtures.permit as never)),
            );
          }
          // the first signs when nothing says who
          assert.deepStrictEqual(yield* signed(undefined), yield* signed({ from: accounts[0]! }));
        }).pipe(Effect.provide(Accounts));
      }
    }),
  );

  it.effect("fails to be built when a path is none, and holds nothing without a path", () =>
    Effect.gen(function* () {
      const phrase = yield* given(junk, english);
      const Broken = Mnemonic.signer(phrase, { paths: [Mnemonic.path(0), "m/44'/60'/x"] });
      const error = yield* Effect.flip(Signer.accounts.pipe(Effect.provide(Broken)));
      assert.strictEqual(error._tag === "MnemonicError" && error.reason._tag, "InvalidPath");
      const None = Mnemonic.signer(phrase, { paths: [] });
      assert.deepStrictEqual(yield* Signer.accounts.pipe(Effect.provide(None)), []);
    }),
  );

  it.effect("a key of a seed signs alone, with no phrase left in the program", () =>
    Effect.gen(function* () {
      const seed = yield* Mnemonic.toSeed(yield* given(junk, english));
      const Alone = SignOnly.privateKey(yield* Mnemonic.privateKey(seed, Mnemonic.path(1)));
      const message = yield* Signer.signMessage("hello").pipe(Effect.provide(Alone));
      const viem = viemAt(Mnemonic.path(1));
      assert.strictEqual(
        message,
        yield* Effect.promise(() => viem.signMessage({ message: "hello" })),
      );
    }),
  );
});
