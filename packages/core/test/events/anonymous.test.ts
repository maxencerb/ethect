import { assert, describe } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { Abi, Ev, Transport } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import * as MockNode from "./mockNode.ts";
import { it } from "./unit.ts";

const Loose = Ev.make("Loose", { by: Abi.indexed(Abi.address) }, { anonymous: true });
const filter = { fromBlock: 0n, toBlock: 1n } as const;

describe("an anonymous event asked of no contract", () => {
  const reads: Readonly<Record<string, Effect.Effect<unknown, unknown, Transport.Transport>>> = {
    "Ev.logs": Ev.logs(Loose, filter),
    "Ev.logs of several": Ev.logs([Transfer, Loose], filter),
    "Ev.logs of one field": Ev.logs(Loose, { ...filter, args: { by: MockNode.receiver } }),
    "Ev.pages": Stream.runCollect(Ev.pages(Loose, filter)),
    "Ev.watch": Stream.runCollect(Ev.watch(Loose, { fromBlock: 0n })),
  };
  for (const [name, read] of Object.entries(reads)) {
    it.effect(`${name} fails before anything is asked, and says to give the address`, () =>
      Effect.gen(function* () {
        const asked: Array<string> = [];
        const node = Transport.Transport.of({
          request: (method) => {
            asked.push(method);
            return Effect.never;
          },
        });
        const failure = yield* read.pipe(
          Effect.provideService(Transport.Transport, node),
          Effect.flip,
        );
        assert.instanceOf(failure, Abi.Error);
        assert.strictEqual(failure.reason._tag, "InvalidValue");
        assert.include(failure.message, "Give the address of its contract");
        assert.deepStrictEqual(asked, []);
      }),
    );
  }
});
