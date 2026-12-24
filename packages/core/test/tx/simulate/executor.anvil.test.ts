import { assert } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { encodeFunctionData, parseAbi } from "viem";
import * as Secp256k1 from "../../../src/crypto/Secp256k1.ts";
import * as Signature from "../../../src/crypto/Signature.ts";
import { type Address, Hex } from "../../../src/index.ts";
import { Eth, type StateOverride } from "../../../src/rpc.ts";
import * as Executor from "../../../src/tx/simulate/executor.ts";
import { pack, type Packed, unpack } from "../../../src/tx/simulate/pack.ts";
import { compact, mirrored, ok } from "../../crypto/keys.ts";
import * as CompiledProbe from "../../fixtures/contracts/Probe.ts";
import * as CompiledTeller from "../../fixtures/contracts/Teller.ts";
import { anvil, oneAnvil } from "../../harness/anvil.ts";
import { deploy } from "../../harness/deploy.ts";
import {
  alice,
  aliceKey,
  bob,
  bobKey,
  echo,
  echoed,
  made,
  placed,
  reverting,
  word,
} from "./kit.ts";

// The contract itself, asked as each caller it can have. `Tx.simulate` is not used here.

/** What the executor did of each call, without the gas it measured. */
const outcomesOf = (calls: ReadonlyArray<Packed>, stateOverride?: StateOverride.StateOverride) =>
  Executor.run({
    from: alice,
    calls,
    block: "latest",
    stateOverride,
    blockOverride: undefined,
  }).pipe(Effect.map(({ outcomes }) => outcomes.map(({ success, data }) => ({ success, data }))));

const Generated = Schema.Struct({
  target: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 })),
  value: Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 2n ** 64n })),
  data: Hex.schema.check(Schema.makeFilter((hex) => hex.length % 2 === 0)),
});

oneAnvil("the executor, called by the sender with generated calls", (it) => {
  it.effect.prop(
    "passes on generated calls unchanged: the target, the value, the data, and the sender as caller",
    [Schema.Array(Generated)],
    ([generated]) =>
      Effect.gen(function* () {
        const calls = generated.map(({ target, value, data }) => ({
          to: made(target),
          value,
          data,
        }));
        const outcomes = yield* outcomesOf(calls, {
          ...placed(Object.fromEntries(calls.map(({ to }) => [to, echo]))),
          // what was put on the sender stays: the ether these calls give away
          [alice]: { balance: 2n ** 128n },
        });
        assert.deepStrictEqual(
          outcomes,
          calls.map(({ value, data }) => ({ success: true, data: echoed(alice, value, data) })),
        );
      }),
    { arbitrary: { runs: 50 } },
  );
});

anvil("the executor, called by the sender", (it) => {
  it.effect("stops after the first call that fails, with what it reverted with", () =>
    Effect.gen(function* () {
      const outcomes = yield* outcomesOf(
        [
          { to: made(1), value: 0n, data: "0x01" },
          { to: made(2), value: 0n, data: "0x02" },
          { to: made(1), value: 0n, data: "0x03" },
        ],
        placed({ [made(1)]: echo, [made(2)]: reverting }),
      );
      assert.deepStrictEqual(outcomes, [
        { success: true, data: echoed(alice, 0n, "0x01") },
        { success: false, data: "0xdeadbeef" },
      ]);
    }),
  );

  it.effect("fails a call that carries more than the sender has, with no data", () =>
    Effect.gen(function* () {
      const balance = yield* Eth.getBalance(alice, "latest");
      const state = placed({ [made(1)]: echo });
      assert.deepStrictEqual(
        yield* outcomesOf([{ to: made(1), value: balance + 1n, data: "0x" }], state),
        [{ success: false, data: "0x" }],
      );
      assert.deepStrictEqual(
        yield* outcomesOf([{ to: made(1), value: balance, data: "0x" }], state),
        [{ success: true, data: echoed(alice, balance, "0x") }],
      );
    }),
  );

  it.effect("does nothing with a call to the sender itself, as an account with no code", () =>
    Effect.gen(function* () {
      const balance = yield* Eth.getBalance(alice, "latest");
      // bytes the executor would read as a list of calls, were it to run again
      const nested = pack([{ to: made(1), value: 0n, data: "0x01" }]);
      const outcomes = yield* outcomesOf(
        [
          { to: alice, value: 0n, data: nested },
          { to: alice, value: balance, data: "0xdeadbeef" },
          { to: made(1), value: 0n, data: "0x02" },
        ],
        placed({ [made(1)]: echo }),
      );
      assert.deepStrictEqual(outcomes, [
        { success: true, data: "0x" },
        { success: true, data: "0x" },
        { success: true, data: echoed(alice, 0n, "0x02") },
      ]);
      // an account cannot send itself more than it has
      assert.deepStrictEqual(yield* outcomesOf([{ to: alice, value: balance + 1n, data: "0x" }]), [
        { success: false, data: "0x" },
      ]);
    }),
  );

  it.effect("takes back ether a contract sends with `transfer`, in 2,300 gas", () =>
    Effect.gen(function* () {
      const teller = yield* deploy(CompiledTeller);
      const refund = encodeFunctionData({ abi: CompiledTeller.abi, functionName: "refund" });
      assert.deepStrictEqual(yield* outcomesOf([{ to: teller, value: 5n, data: refund }]), [
        { success: true, data: "0x" },
      ]);
    }),
  );

  it.effect("measures each call after the ones before it: its gas is no limit", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(CompiledProbe);
      const set = (next: bigint) => ({
        to: probe,
        value: 0n,
        data: encodeFunctionData({ abi: CompiledProbe.abi, functionName: "set", args: [next] }),
      });
      const answer = yield* Eth.call(
        { from: alice, to: alice, data: pack([set(1n), set(2n)]) },
        "latest",
        Executor.withExecutor(alice),
      );
      const [first, second] = unpack(answer, 2)!;
      const alone = yield* Eth.estimateGas({ from: alice, ...set(2n) });
      // the second write finds the contract and its slot already touched, and paid for
      assert.isTrue(
        second!.gasUsed * 2n < first!.gasUsed,
        `${first!.gasUsed} then ${second!.gasUsed}`,
      );
      assert.isTrue(
        second!.gasUsed * 2n < alone,
        `${second!.gasUsed} in a sequence, ${alone} alone`,
      );
    }),
  );
});

anvil("the executor, called by someone else", (it) => {
  /** What alice answers bob, with the executor as her code. */
  const asked = (data: Hex.Hex, options: { readonly value?: bigint; readonly gas?: bigint } = {}) =>
    Eth.call({ from: bob, to: alice, data, ...options }, "latest", Executor.withExecutor(alice));

  /** Four bytes as a function returns them: one word, the bytes first. */
  const answer = (selector: Hex.Hex) => `${selector}${"00".repeat(28)}`;

  it.effect("takes ether and answers nothing, within what `transfer` leaves it", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* asked("0x", { value: 1n }), "0x");
      // 21,000 for the transaction, and the 2,300 a `transfer` gives
      assert.strictEqual(yield* asked("0x", { value: 1n, gas: 23_300n }), "0x");
    }),
  );

  it.effect(
    "takes the tokens of ERC-721 and ERC-1155: it answers each hook with its selector",
    () =>
      Effect.gen(function* () {
        const hooks = parseAbi([
          "function onERC721Received(address,address,uint256,bytes)",
          "function onERC1155Received(address,address,uint256,uint256,bytes)",
          "function onERC1155BatchReceived(address,address,uint256[],uint256[],bytes)",
        ]);
        const erc721 = encodeFunctionData({
          abi: hooks,
          functionName: "onERC721Received",
          args: [bob, bob, 1n, "0x1234"],
        });
        const erc1155 = encodeFunctionData({
          abi: hooks,
          functionName: "onERC1155Received",
          args: [bob, bob, 1n, 2n, "0x"],
        });
        const batch = encodeFunctionData({
          abi: hooks,
          functionName: "onERC1155BatchReceived",
          args: [bob, bob, [1n, 2n], [3n, 4n], "0x"],
        });
        assert.strictEqual(yield* asked(erc721), answer("0x150b7a02"));
        assert.strictEqual(yield* asked(erc1155), answer("0xf23a6e61"));
        assert.strictEqual(yield* asked(batch), answer("0xbc197c81"));
        // the selector alone is the question: an account is not asked for the rest
        assert.strictEqual(yield* asked("0x150b7a02"), answer("0x150b7a02"));
      }),
  );

  it.effect(
    "says a signature is valid only when it is the sender's own, as every check takes it",
    () =>
      Effect.gen(function* () {
        const erc1271 = parseAbi(["function isValidSignature(bytes32 hash, bytes signature)"]);
        const valid = (hash: Hex.Hex, signature: Hex.Hex) =>
          asked(encodeFunctionData({ abi: erc1271, args: [hash, signature] }));
        const yes = answer("0x1626ba7e");
        const no = answer("0xffffffff");

        const digest = `0x${"11".repeat(32)}` as const;
        const own = ok(Secp256k1.sign(digest, aliceKey));
        const hex = Signature.toHex(own);
        assert.strictEqual(yield* valid(digest, hex), yes);

        const refusedOnes: ReadonlyArray<
          readonly [why: string, hash: Hex.Hex, signature: Hex.Hex]
        > = [
          ["of another key", digest, Signature.toHex(ok(Secp256k1.sign(digest, bobKey)))],
          ["of another digest", `0x${"22".repeat(32)}`, hex],
          ["with s in the upper half of the order", digest, Signature.toHex(mirrored(own))],
          ["compact, in 64 bytes", digest, compact(own)],
          ["with v as the parity, 0 or 1", digest, `${hex.slice(0, -2)}0${own.yParity}` as Hex.Hex],
          ["of 66 bytes", digest, `${hex}00`],
          ["of no byte", digest, "0x"],
        ];
        for (const [why, hash, signature] of refusedOnes) {
          assert.strictEqual(yield* valid(hash, signature), no, why);
        }
        // a question cut short is no signature either
        assert.strictEqual(yield* asked("0x1626ba7e"), no);

        // the precompile alone takes the one with a high s: it recovers the sender from it
        const high = mirrored(own);
        const recovered = yield* Eth.call({
          to: "0x0000000000000000000000000000000000000001" as Address.Address,
          data: `0x${digest.slice(2)}${word(high.yParity + 27)}${word(high.r)}${word(high.s)}`,
        });
        assert.strictEqual(recovered, `0x${word(alice)}`);
      }),
  );

  it.effect("answers nothing to what it does not know, as an account with no code", () =>
    Effect.gen(function* () {
      const unknown: Readonly<Record<string, Hex.Hex>> = {
        "a selector no standard defines": "0xdeadbeef",
        "isValidSignature(bytes,bytes), before ERC-1271 was final": "0x20c13b0b",
        "supportsInterface(bytes4), of ERC-165": `0x01ffc9a7${word("0x150b7a02")}`,
        "onTransferReceived, of ERC-1363": "0x88a7ca5c",
        "tokensReceived, of ERC-777": "0x0023de29",
        "onFlashLoan, of ERC-3156": "0x23e30c8b",
        "fewer than four bytes": "0x15",
        "a list of calls, which only the sender may run": pack([
          { to: made(1), value: 1n, data: "0x" },
        ]),
      };
      for (const [what, data] of Object.entries(unknown)) {
        assert.strictEqual(yield* asked(data), "0x", what);
      }
      // nothing was run for the list of calls: the ether it carried stayed
      assert.strictEqual(yield* Eth.getBalance(made(1), "latest"), 0n);
    }),
  );
});
