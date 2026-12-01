/** The request `Signature.verify` makes of a node, and what it reads of each answer. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { encodeDeployData, erc6492SignatureValidatorAbi } from "viem";
import * as Validator from "../../src/crypto/signature/validator.ts";
import {
  type Address,
  Call,
  type Hash,
  Hex,
  Revert,
  RpcError,
  Transport,
  TransportError,
} from "../../src/index.ts";
import * as Compiled from "../../src/internal/bytecode/ValidateSigOffchain.ts";

const account = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as Address.Address;
const digest: Hash.Hash = `0x${"5c".repeat(32)}`;
const signature: Hex.Hex = `0x${"ab".repeat(65)}`;

type Answer = Effect.Effect<Hex.Hex, Revert.Unknown | Transport.Error>;

/** Asks a reader that answers `answer`, with no node behind it. */
const asked = (answer: Answer) => {
  const requests: Array<Call.Request> = [];
  const reader: Call.Reader = {
    call: (request) => {
      requests.push(request);
      return answer;
    },
  };
  const nowhere = Transport.Transport.of({ request: () => Effect.die("no node is asked here") });
  return {
    requests,
    provide: <A, E>(effect: Effect.Effect<A, E, Transport.Transport>) =>
      effect.pipe(
        Effect.provideService(Call.Reader, reader),
        Effect.provideService(Transport.Transport, nowhere),
      ),
  };
};

const reverted = (data: Hex.Hex) =>
  Effect.fail(new Revert.Unknown({ selector: data.slice(0, 10) as Hex.Hex, data }));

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
          to: undefined,
          data: Validator.deployment(account, digest, signature),
          block: "latest",
          batch: false,
        },
      ]);
    }),
  );

  it.effect("is asked at the block of Call.withBlock", () =>
    Effect.gen(function* () {
      const node = asked(Effect.succeed("0x00"));
      yield* Validator.ask(account, digest, signature).pipe(Call.withBlock(7n), node.provide);
      assert.deepStrictEqual(
        node.requests.map(({ block }) => block),
        [7n],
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
