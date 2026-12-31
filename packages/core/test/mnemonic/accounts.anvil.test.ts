import { spawnSync } from "node:child_process";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { Address, Signer, Tx } from "../../src/index.ts";
import { Mnemonic } from "../../src/mnemonic.ts";
import { english } from "../../src/mnemonic/wordlists/english.ts";
import { Eth } from "../../src/rpc.ts";
import { accounts } from "../crypto/keys.ts";
import { anvil } from "../harness/anvil.ts";
import { given } from "./kit.ts";

const junk = "test test test test test test test test test test test junk";

anvil("the accounts of a phrase", (it) => {
  it.effect("send, several at once, each from its own nonces", () =>
    Effect.gen(function* () {
      const phrase = yield* given(junk, english);
      const [, bob] = accounts;
      const Accounts = Mnemonic.signer(phrase, {
        paths: [Mnemonic.path(0), Mnemonic.path(1)],
        nonces: Signer.Nonces.pipelined({ inFlight: 4, gap: "fill" }),
      });
      yield* Effect.gen(function* () {
        const held = yield* Signer.accounts;
        assert.deepStrictEqual(held, [accounts[0]!.address, bob!.address]);
        const transfers = held.flatMap((from) =>
          [1n, 2n, 3n].map((value) =>
            Tx.send({ to: accounts[2]!.address, data: "0x", value }, { from }),
          ),
        );
        const receipts = yield* Effect.all(transfers, { concurrency: "unbounded" });
        assert.deepStrictEqual(
          receipts.map(({ from }) => from),
          held.flatMap((from) => [from, from, from]),
        );
        for (const from of held) assert.strictEqual(yield* Eth.getTransactionCount(from), 3);
      }).pipe(Effect.provide(Accounts));
    }),
  );

  it.effect("take their nonces where they are told to", () =>
    Effect.gen(function* () {
      const used: Array<readonly [account: string, nonce: number]> = [];
      const recording: Signer.Nonces = {
        use: (account, chainId, count, send) =>
          Signer.Nonces.serial.use(account, chainId, count, (nonce) => {
            used.push([account, nonce]);
            return send(nonce);
          }),
      };
      const [alice, bob] = accounts;
      const Accounts = Mnemonic.signer(yield* given(junk, english), {
        paths: [Mnemonic.path(0), Mnemonic.path(1)],
        nonces: recording,
      });
      yield* Effect.gen(function* () {
        for (const from of [alice!.address, bob!.address, alice!.address])
          yield* Tx.send({ to: accounts[2]!.address, value: 1n }, { from });
      }).pipe(Effect.provide(Accounts));
      const [first, second] = [alice!.address, bob!.address];
      const start = (account: string) => used.find(([from]) => from === account)![1];
      assert.deepStrictEqual(used, [
        [first, start(first)],
        [second, start(second)],
        [first, start(first) + 1],
      ]);
    }),
  );
});

/** The address `cast` derives, as this library writes one. */
const cast = (phrase: string, options: ReadonlyArray<string>) => {
  const { stdout, stderr } = spawnSync(
    "cast",
    ["wallet", "address", "--mnemonic", phrase, ...options],
    { encoding: "utf8" },
  );
  assert.match(stdout.trim(), /^0x[0-9a-fA-F]{40}$/, stderr);
  return Address.makeUnsafe(stdout.trim());
};

describe("the accounts of a phrase", () => {
  it.effect("are those Foundry derives", () =>
    Effect.gen(function* () {
      const phrase = yield* Mnemonic.generate(english, { words: 24 });
      const text = Redacted.value(phrase);
      const elsewhere = "m/44'/60'/3'/0/2";
      const addresses = Mnemonic.signer(phrase, {
        paths: [Mnemonic.path(0), Mnemonic.path(5), elsewhere],
      });
      assert.deepStrictEqual(yield* Signer.accounts.pipe(Effect.provide(addresses)), [
        cast(text, []),
        cast(text, ["--mnemonic-index", "5"]),
        cast(text, ["--mnemonic-derivation-path", elsewhere]),
      ]);
      const passphrase = "a 25th word";
      const Behind = Mnemonic.signer(phrase, { passphrase: Redacted.make(passphrase) });
      assert.deepStrictEqual(yield* Signer.accounts.pipe(Effect.provide(Behind)), [
        cast(text, ["--mnemonic-passphrase", passphrase]),
      ]);
    }),
  );
});
