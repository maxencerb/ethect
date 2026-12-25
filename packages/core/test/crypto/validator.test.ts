/** The request `Signature.verify` makes of a node, and what it reads of each answer. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { encodeDeployData, encodeFunctionData, erc6492SignatureValidatorAbi, parseAbi } from "viem";
import * as Account from "../../src/crypto/signature/account.ts";
import * as Validator from "../../src/crypto/signature/validator.ts";
import {
  type Address,
  Call,
  type Hash,
  Hex,
  RpcError,
  Transport,
  TransportError,
} from "../../src/index.ts";
import * as Compiled from "../../src/internal/bytecode/ValidateSigOffchain.ts";

const account = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as Address.Address;
const digest: Hash.Hash = `0x${"5c".repeat(32)}`;
const signature: Hex.Hex = `0x${"ab".repeat(65)}`;

/** Four bytes in a whole word, as an account answers `isValidSignature`. */
const bytes4 = (selector: string): Hex.Hex => `0x${selector}${"00".repeat(28)}`;

type Answer = Effect.Effect<Hex.Hex, Transport.Error>;

/** Asks a node that answers each request with `answer`: the validator asks it alone, with no reader. */
const asked = (answer: Answer) => {
  const requests: Array<{ readonly method: string; readonly params: unknown }> = [];
  const node = Transport.Transport.of({
    request: (method, params) =>
      Effect.suspend(() => {
        requests.push({ method, params });
        return answer;
      }),
  });
  return {
    requests,
    provide: <A, E>(effect: Effect.Effect<A, E, Transport.Transport>) =>
      Effect.provideService(effect, Transport.Transport, node),
  };
};

/** A revert as a node answers it: an RPC error of code 3, with the revert data. */
const reverted = (data: Hex.Hex) =>
  Effect.fail(RpcError.fromWire({ code: 3, message: "execution reverted", data }));

describe("the signature validator", () => {
  it.prop(
    "is sent its code, then the account, the digest and the signature as viem encodes them",
    [Hex.sized(20), Hex.sized(32), Schema.Uint8Array],
    ([address, hash, bytes]) => {
      const signature = Hex.fromBytes(bytes);
      assert.strictEqual(
        Validator.deployment(address as Address.Address, hash, signature),
        encodeDeployData({
          abi: erc6492SignatureValidatorAbi,
          bytecode: Compiled.creation,
          args: [address, hash, signature],
        }),
      );
    },
  );

  it.effect("is asked in one call with no `to`, alone, at the latest block", () =>
    Effect.gen(function* () {
      const node = asked(Effect.succeed("0x01"));
      assert.isTrue(yield* Validator.ask(account, digest, signature).pipe(node.provide));
      assert.deepStrictEqual(node.requests, [
        {
          method: "eth_call",
          params: [{ data: Validator.deployment(account, digest, signature) }, "latest"],
        },
      ]);
    }),
  );

  it.effect("is not asked of a signature too short for it: the account is, at the same block", () =>
    Effect.gen(function* () {
      for (const short of ["0x", "0xab", `0x${"ab".repeat(31)}`] as const) {
        const node = asked(Effect.succeed(bytes4("1626ba7e")));
        assert.isTrue(
          yield* Validator.ask(account, digest, short).pipe(Call.block(7n), node.provide),
        );
        const data = encodeFunctionData({
          abi: parseAbi(["function isValidSignature(bytes32 hash, bytes signature)"]),
          args: [digest, short],
        });
        const to = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
        assert.deepStrictEqual(node.requests, [
          { method: "eth_call", params: [{ to, data }, "0x7"] },
        ]);
      }
    }),
  );

  it.effect("the account's own answer is a yes for the four bytes of ERC-1271 alone", () =>
    Effect.gen(function* () {
      const answer = (given: Answer) =>
        Validator.ask(account, digest, "0x").pipe(asked(given).provide);
      assert.isFalse(yield* answer(Effect.succeed(bytes4("ffffffff"))));
      // no code at the address, or code that answers everything with nothing
      assert.isFalse(yield* answer(Effect.succeed("0x")));
      assert.isFalse(yield* answer(Effect.succeed("0x1626ba7e")));
      assert.isFalse(yield* answer(reverted("0x")));
      // the four bytes, and then something else in their word
      for (const rest of ["ff".repeat(28), `${"00".repeat(27)}01`]) {
        assert.isFalse(yield* answer(Effect.succeed(`0x1626ba7e${rest}` as Hex.Hex)));
      }
      // the question itself, which starts with them
      assert.isFalse(yield* answer(Effect.succeed(Account.question(digest, "0x"))));
    }),
  );

  it.effect("is asked at the block piped with Call.block", () =>
    Effect.gen(function* () {
      const node = asked(Effect.succeed("0x00"));
      yield* Validator.ask(account, digest, signature).pipe(Call.block(7n), node.provide);
      assert.deepStrictEqual(
        node.requests.map(({ params }) => (params as ReadonlyArray<unknown>)[1]),
        ["0x7"],
      );
    }),
  );

  it.effect("says yes for the byte 01, and no for the byte 00 or a revert", () =>
    Effect.gen(function* () {
      const answer = (given: Answer) =>
        Validator.ask(account, digest, signature).pipe(asked(given).provide);
      assert.isTrue(yield* answer(Effect.succeed("0x01")));
      assert.isFalse(yield* answer(Effect.succeed("0x00")));
      assert.isFalse(yield* answer(reverted("0x")));
      // `ERC1271Revert(bytes)`, which the validator raises when the account reverts
      assert.isFalse(yield* answer(reverted("0x6f2a9599")));
    }),
  );

  it.effect.each<Hex.Hex>(["0x", "0x02", "0x0001", `0x${"00".repeat(31)}01`, Compiled.runtime])(
    "fails on the answer %s, which says nothing of the signature",
    (answer) =>
      Effect.gen(function* () {
        const failure = yield* Validator.ask(account, digest, signature).pipe(
          asked(Effect.succeed(answer)).provide,
          Effect.flip,
        );
        assert.strictEqual(failure._tag, "TransportError");
        assert.deepStrictEqual((failure as TransportError.TransportError).reason, {
          _tag: "MalformedResponse",
          body: answer,
        });
        assert.include(failure.message, "0x00 or 0x01");
      }),
  );

  it.effect("fails with the node's first error, when nothing says that the account crashed", () =>
    Effect.gen(function* () {
      const error = RpcError.fromWire({ code: -32000, message: "header not found" });
      const answers: ReadonlyArray<Answer> = [
        Effect.succeed("0x01"), // the same call ends well
        Effect.succeed("0x"), // a node that runs no code without a `to`
        Effect.fail(RpcError.fromWire({ code: -32000, message: "another" })),
        reverted("0x"),
      ];
      for (const again of answers) {
        let first = true;
        const answer = Effect.suspend(() => {
          const now = first ? Effect.fail(error) : again;
          first = false;
          return now;
        });
        const failure = yield* Validator.ask(account, digest, "0x").pipe(
          asked(answer).provide,
          Effect.flip,
        );
        assert.strictEqual(failure, error);
      }
    }),
  );

  it.effect("fails with what the node failed with, when it is no revert", () =>
    Effect.gen(function* () {
      const outOfGas = RpcError.fromWire({ code: -32000, message: "out of gas" });
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node cannot be reached",
      });
      for (const error of [outOfGas, down]) {
        const failure = yield* Validator.ask(account, digest, signature).pipe(
          asked(Effect.fail(error)).provide,
          Effect.flip,
        );
        assert.strictEqual(failure, error);
      }
    }),
  );
});
