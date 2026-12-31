import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Result } from "effect";
import { TestClock } from "effect/testing";
import { RpcError, Transport, TransportError } from "../../src/index.ts";
import { askedOnce } from "../harness/askedOnce.ts";
import { chain } from "../harness/chains.ts";

// Several nodes, one in trouble and one that lacks the method. That one can never answer: why the
// other did not is what the program is told, and what says whether to ask again.

/** A node on chain 1 that answers every other method as `answer` says. */
const node = (answer: () => Effect.Effect<unknown, Transport.Error>) =>
  Transport.fromLayer(
    Layer.succeed(Transport.Transport)({
      request: (method) =>
        method === "eth_chainId" ? Effect.succeed("0x1") : Effect.suspend(answer),
    }),
  );
const failing = (error: Transport.Error) => node(() => Effect.fail(error));

const down = new TransportError.TransportError({
  reason: { _tag: "HttpStatus", status: 500, body: "" },
  message: "The node answered HTTP 500",
});
const lacks = RpcError.fromWire({ code: -32601, message: "the method does not exist" });
const lacksToo = RpcError.fromWire({ code: -32004, message: "method not supported" });
const busy = RpcError.fromWire({ code: -32005, message: "too many requests" });

type Members = ReadonlyArray<Transport.Connector>;

/** The two that ask another member, the first one of the list first. */
const ways = {
  fallback: (members: Members) => Transport.fallback(members),
  // a weight of zero is never drawn: the first member is, then the others in order
  weighted: (members: Members) =>
    Transport.weighted(members.map((member, index) => [member, index === 0 ? 1 : 0] as const)),
};

const request = (method: string, connector: Transport.Connector) =>
  Transport.Transport.use((transport) => transport.request(method, [])).pipe(
    Effect.provide(Transport.bare(chain(1).pipe(connector))),
  );

for (const [way, merged] of Object.entries(ways)) {
  describe(`a member of Transport.${way} that lacks the method`, () => {
    for (const [name, errors, expected] of [
      ["it is last", [down, lacks], down],
      ["it is first", [lacks, down], down],
      ["it is between", [down, lacks, busy], busy],
      ["two lack it", [down, lacks, lacksToo], down],
      ["every member lacks it", [lacks, lacksToo], lacksToo],
    ] as const) {
      it.effect(`does not hide why another did not answer: ${name}`, () =>
        Effect.gen(function* () {
          for (const method of ["eth_getProof", "eth_sendRawTransaction", "personal_sign"]) {
            // what a person signs goes on only from a member that certainly did not take it
            if (method === "personal_sign" && errors.some((error) => error === down)) continue;
            const error = yield* request(method, merged(errors.map(failing))).pipe(
              askedOnce,
              Effect.flip,
            );
            assert.strictEqual(error, expected, method);
          }
        }),
      );
    }

    it.effect("does not keep a read from being asked again", () =>
      Effect.gen(function* () {
        let asked = 0;
        const back = node(() => (asked++ === 0 ? Effect.fail(down) : Effect.succeed("0x7")));
        const running = yield* request("eth_getProof", merged([back, failing(lacks)])).pipe(
          Effect.result,
          Effect.forkChild,
        );
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(yield* Fiber.join(running), Result.succeed("0x7"));
      }),
    );
  });
}
