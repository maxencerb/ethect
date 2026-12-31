/** The code of an app on what a smart account sends (ERC-8021), read back as the standard reads it. */
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { decodeFunctionData } from "viem";
import { entryPoint06Abi, entryPoint08Abi } from "viem/account-abstraction";
import { Call, Signer, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestBundler } from "../../src/testing.ts";
import { InsufficientBalance, Token } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import { chain, OfKey } from "./delegated.ts";
import { bob, funded, giving, Mine, recorded, setup } from "./kit.ts";

/**
 * The codes at the end of some calldata, read from its last byte as ERC-8021 says: 16 bytes of a
 * mark, the schema, the length of the codes, and the codes with a comma between two.
 */
const codesIn = (data: string): ReadonlyArray<string> | undefined => {
  const bytes = Buffer.from(data.slice(2), "hex");
  const at = bytes.length - 18;
  if (at < 0 || bytes.subarray(at + 2).toString("hex") !== "8021".repeat(8)) return undefined;
  const [length = 0, schema] = bytes.subarray(at);
  return schema === 0 && length <= at
    ? bytes
        .subarray(at - length, at)
        .toString("latin1")
        .split(",")
    : undefined;
};

const abis = { "0.6": entryPoint06Abi, "0.8": entryPoint08Abi } as const;

/** The calldata of the operations of a bundle, out of its transaction. */
const operationsOf = Effect.fnUntraced(function* (
  [receipt]: ReadonlyArray<Tx.Receipt>,
  version: keyof typeof abis,
) {
  const bundle = yield* Eth.getTransactionByHash(receipt!.transactionHash);
  const { args } = decodeFunctionData({ abi: abis[version], data: bundle!.input! });
  return (args![0] as ReadonlyArray<{ readonly callData: string }>).map(({ callData }) => callData);
});

anvil("The code of an app, on what a smart account sends", (it) => {
  for (const [name, version, start, App] of [
    ["the account of Coinbase", "0.6", setup, Mine()],
    ["the account of a key", "0.8", chain(), OfKey()],
  ] as const) {
    it.effect(`${name}: is at the end of its operation, and the calls run`, () =>
      Effect.gen(function* () {
        const { token } = yield* start;
        const { operations, provide } = recorded();
        yield* Effect.gen(function* () {
          const calls = giving(token, yield* funded);
          const value = yield* Call.attribution(["my-app", "my-platform"]);
          const { all } = yield* Signer.capabilities();
          assert.deepStrictEqual(all, { dataSuffix: { supported: true } });
          const receipt = yield* Tx.send(calls, { capabilities: { dataSuffix: { value } } });
          assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
          const [sent, ...others] = yield* operationsOf(receipt, version);
          assert.deepStrictEqual([codesIn(sent!), others], [["my-app", "my-platform"], []]);
          assert.strictEqual(sent, operations[0]!["callData"]);
          // in a call, it is inside what the account is told to run: nobody counts it
          const inside = yield* Tx.send(calls.map(Call.suffix(value)));
          assert.isUndefined(codesIn((yield* operationsOf(inside, version))[0]!));
        }).pipe(Effect.provide(App), provide);
      }).pipe(Effect.provide(TestBundler.layer())),
    );
  }

  it.effect("changes nothing to what a call that reverts says", () =>
    Effect.gen(function* () {
      const { token } = yield* chain();
      yield* Effect.gen(function* () {
        const dataSuffix = { value: yield* Call.attribution(["my-app"]) };
        const error = yield* Effect.flip(
          Tx.send([{ to: bob }, Token(token).transfer(bob, 1n)], { capabilities: { dataSuffix } }),
        );
        assert(error._tag === "TxReverted");
        assert.instanceOf(error.reason, InsufficientBalance);
        assert.strictEqual(error.call, 1);
      }).pipe(Effect.provide(OfKey()));
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("is refused when it is no bytes, and with what the account cannot give", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      yield* Effect.gen(function* () {
        const call = Token(token).mint(yield* funded, 1n);
        const dataSuffix = { value: yield* Call.attribution(["my-app"]) };
        // the types refuse the first ones: these are what a program without types may give
        const wrong: ReadonlyArray<readonly [capabilities: unknown, said: string]> = [
          [{ dataSuffix: { value: "my-app" } }, 'takes its bytes as { value: "0x…" }'],
          [{ dataSuffix: { value: "0x123" } }, "was given 0x123"],
          [{ dataSuffix: { optional: true } }, "was given undefined"],
          [{ dataSuffix, paymasterService: { url: "https://example.com" } }, '"paymasterService"'],
        ];
        for (const [given, said] of wrong) {
          const options = { capabilities: given } as Tx.SendOptions;
          const error = yield* Effect.flip(Tx.send(call, options));
          assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Capability");
          assert.include(error.message, said);
        }
        assert.strictEqual(operations.length, 0);
        const flowControl = { optional: true };
        yield* Tx.send(call, { capabilities: { dataSuffix, flowControl } });
        assert.deepStrictEqual(codesIn(operations[0]!["callData"]!), ["my-app"]);
      }).pipe(Effect.provide(Mine()), provide);
    }).pipe(Effect.provide(TestBundler.layer())),
  );
});
