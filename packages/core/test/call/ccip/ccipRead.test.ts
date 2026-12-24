import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Result, Schema } from "effect";
import { encodeErrorResult } from "viem";
import {
  type Address,
  Call,
  Err,
  type Hex,
  Revert,
  type RpcError,
  Transport,
  TransportError,
} from "../../../src/index.ts";
import { unknown } from "../../../src/contract/internal/revert.ts";
import * as FakeHttp from "../../ens/fakeHttp.ts";
import * as Names from "../../ens/names.ts";

// `Call.ccipRead` over a reader and servers that are both scripted.

const CALLBACK = "0xaabbccdd";
const WRONG = "0x00000000000000000000000000000000000000ff";

/** The address of a contract, by its place. */
const at = (place: number) => `0x${place.toString(16).padStart(40, "0")}` as Address.Address;

const down = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node cannot be reached",
});

/** What a contract reverts with to ask `url`, in the name of `sender`. */
const asks = (url: string, sender: string) =>
  Effect.fail(
    unknown(
      encodeErrorResult({
        abi: Names.universal,
        errorName: "OffchainLookup",
        args: [sender as Address.Address, [url], "0x1234", CALLBACK, "0x"],
      }),
    ),
  );

type Answer = Effect.Effect<
  Hex.Hex,
  Revert.Unknown | TransportError.TransportError | RpcError.RpcError
>;

const isCallback = ({ data }: Call.Request) => data.startsWith(CALLBACK);

/** Reads of `answer`, with the lookups they revert with followed on `http`. */
const reads = (answer: (request: Call.Request) => Answer, http: FakeHttp.FakeHttp) =>
  Effect.provide(
    Call.ccipRead().pipe(
      Layer.provide(http.layer),
      Layer.provide(Call.reader({ call: answer })),
      Layer.merge(
        Layer.succeed(Transport.Transport)(
          Transport.Transport.of({ request: () => Effect.die("only the reader is asked") }),
        ),
      ),
    ),
  );

const raw = (to: Address.Address) => Call.raw({ to, data: "0x01" });

describe("Call.ccipRead in a Call.all", () => {
  it.effect("a node that fails the call back fails that call alone, and says it", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => FakeHttp.json({ data: "0x12" }));
      const answer = (request: Call.Request): Answer => {
        if (request.to === at(1)) return Effect.succeed("0x01");
        return isCallback(request)
          ? Effect.fail(down)
          : asks("https://gateway.test/{data}", request.to!);
      };
      const outcomes = yield* Call.all([raw(at(1)), raw(at(2))], { mode: "result" }).pipe(
        reads(answer, http),
      );
      assert.deepStrictEqual(outcomes[0], Result.succeed("0x01"));
      const error = Result.getOrThrow(Result.flip(outcomes[1])) as Revert.Unknown;
      assert.instanceOf(error, Revert.Unknown);
      assert.strictEqual(error.cause, down);
    }),
  );

  it.effect("a node that does not answer the calls fails the whole", () =>
    Effect.gen(function* () {
      const answer = ({ to }: Call.Request): Answer =>
        to === at(1) ? Effect.succeed("0x01") : Effect.fail(down);
      const error = yield* Call.all([raw(at(1)), raw(at(2))], { mode: "result" }).pipe(
        reads(answer, FakeHttp.none),
        Effect.flip,
      );
      assert.strictEqual(error, down);
    }),
  );

  it.effect("a revert that is no lookup is the contract's, with no cause", () =>
    Effect.gen(function* () {
      const outcomes = yield* Call.all([raw(at(1))], { mode: "result" }).pipe(
        reads(() => Effect.fail(unknown("0x12345678")), FakeHttp.none),
      );
      assert.deepStrictEqual(outcomes[0], Result.fail(unknown("0x12345678")));
    }),
  );

  it.effect("given up, it stops the servers it asked", () =>
    Effect.gen(function* () {
      let stopped = 0;
      const http = FakeHttp.make(() =>
        Effect.onInterrupt(Effect.never, () => Effect.sync(() => stopped++)),
      );
      const answer = ({ to }: Call.Request): Answer => asks("https://gateway.test/{data}", to!);
      const fiber = yield* Call.all([raw(at(1)), raw(at(2))]).pipe(
        reads(answer, http),
        Effect.forkChild,
      );
      while (http.requests.length < 2) yield* Effect.yieldNow;
      yield* Fiber.interrupt(fiber);
      assert.strictEqual(stopped, 2);
    }),
  );
});

describe("a lookup that is not one to follow", () => {
  it.effect("is written by a Schema with its cause, and read back", () =>
    Effect.gen(function* () {
      const answer = (): Answer => asks("https://gateway.test/{data}", WRONG);
      const error = yield* raw(at(1)).pipe(reads(answer, FakeHttp.none), Effect.flip);
      assert.instanceOf(error, Revert.Unknown);
      const text = Schema.fromJsonString(Schema.toCodecJson(Err.schema(Revert.Unknown)));
      const back = yield* Schema.decodeUnknownEffect(text)(yield* Schema.encodeEffect(text)(error));
      assert.instanceOf(back, Revert.Unknown);
      assert.strictEqual(back.message, error.message);
      assert.instanceOf(back.cause, TransportError.TransportError);
    }),
  );
});
