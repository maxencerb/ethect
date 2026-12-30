/** What a node says that nothing can be signed or prepared with, and what a program is told then. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { heldBy, nonceOf } from "../../src/erc4337/operation/reads.ts";
import { Bundler, EntryPoint, SmartAccount } from "../../src/erc4337.ts";
import { anvil } from "../../src/chains.ts";
import { type Eip1193, type Hex, Signer, Transport } from "../../src/index.ts";
import { accounts } from "../crypto/keys.ts";
import { key } from "./kit.ts";

const entryPoint = EntryPoint.v07;
const me = accounts[0]!.address;

/** A node of anvil's chain, that answers a method with a value or refuses it with an error. */
const node = (
  answers: Record<string, string | { readonly code: number; readonly data?: string }>,
) => {
  const provider: Eip1193.Provider = {
    request: async ({ method }) => {
      const answer = method === "eth_chainId" ? "0x7a69" : answers[method];
      if (typeof answer === "string") return answer;
      throw Object.assign(new Error("refused by the test"), answer);
    },
    on: () => {},
    removeListener: () => {},
  };
  return anvil.pipe(Transport.eip1193(provider));
};

const word = (digits: string) => digits.padStart(64, "0");
const reverted = (data: Hex.Hex) => ({ code: 3, data });

describe("What a node answers", () => {
  for (const [what, data] of [
    ["with nothing", "0x"],
    ["with an error of its own", "0xdeadbeef"],
    ["with a panic", `0x4e487b71${word("11")}`],
    ["with a reason", `0x08c379a0${word("20")}${word("1")}${"6e".padEnd(64, "0")}`],
  ] as const) {
    it.effect(`a contract that reverts ${what} when it is asked a nonce is no entry point`, () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(nonceOf(entryPoint, me, 0n));
        assert.deepStrictEqual(
          [error._tag, error.message],
          ["AbiError", `There is no entry point 0.7 at ${entryPoint.address} on ${anvil.name}`],
        );
      }).pipe(Effect.provide(Transport.layer(node({ eth_call: reverted(data) })))),
    );
  }

  it.effect("what an account can pay with is not said when one half of it is not", () =>
    Effect.gen(function* () {
      const held = (answers: Parameters<typeof node>[0]) =>
        heldBy(me, entryPoint).pipe(Effect.provide(Transport.layer(node(answers))));
      const deposit = `0x${word("3")}`;
      assert.strictEqual(yield* held({ eth_getBalance: "0x5", eth_call: deposit }), 8n);
      assert.isUndefined(yield* held({ eth_getBalance: "0x5", eth_call: reverted("0x") }));
      assert.isUndefined(yield* held({ eth_getBalance: { code: -32000 }, eth_call: deposit }));
    }),
  );

  it.effect("a signature is not given while nobody can say whether the account is there", () =>
    Effect.gen(function* () {
      const signed = (code: string | { readonly code: number }) => {
        const chain = node({ eth_getCode: code });
        const Mine = SmartAccount.signer(SmartAccount.coinbase()).pipe(
          Layer.provide([Signer.privateKey(key(0)), Bundler.layer(chain), Transport.layer(chain)]),
        );
        return Effect.gen(function* () {
          const { signMessage } = yield* Signer.Signer;
          return yield* signMessage(yield* Signer.address, "0x68690a");
        }).pipe(Effect.provide(Mine));
      };
      const error = yield* Effect.flip(signed({ code: -32000 }));
      assert.strictEqual(error._tag, "SignerError");
      assert.include(error.message, "refused by the test");
      // one that is not there is checked with what deploys it (ERC-6492), one that is without
      const magic = "6492".repeat(16);
      assert.isTrue((yield* signed("0x")).endsWith(magic));
      assert.isFalse((yield* signed("0x60")).endsWith(magic));
    }),
  );
});
