import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Schedule } from "effect";
import { Erc20, Ev, RpcError, Transport, TransportError } from "../../src/index.ts";
import * as Range from "../../src/events/range.ts";
import { chain } from "../harness/chains.ts";

/** An error in JSON-RPC, which came with an HTTP status. */
const answered = (status: number, message: string, code = -32000) =>
  RpcError.fromWire({ code, message }, { status });

/** A node that reads `limit` blocks at once, and says so with these words when asked for more. */
const limited = (limit: bigint, message: string, code = -32000, status?: number) => {
  const asked: Array<readonly [from: bigint, to: bigint]> = [];
  return {
    asked,
    /** Gives the blocks it read, as a range. */
    read: (from: bigint, to: bigint): Effect.Effect<string, Transport.Error> =>
      Effect.suspend(() => {
        asked.push([from, to]);
        return to - from + 1n > limit
          ? Effect.fail(
              status === undefined
                ? RpcError.fromWire({ code, message })
                : answered(status, message, code),
            )
          : Effect.succeed(`${from}-${to}`);
      }),
  };
};

/** Reads `from..to` a piece at a time, as `Ev.logs` and `Ev.pages` do. */
const all = <R>(
  read: (from: bigint, to: bigint) => Effect.Effect<string, Transport.Error, R>,
  from: bigint,
  to: bigint,
) =>
  Effect.gen(function* () {
    const pieces: Array<string> = [];
    let pace = Range.unknown;
    for (let cursor = from; cursor <= to;) {
      const piece = yield* Range.piece(read, cursor, to, pace);
      pieces.push(piece.value);
      cursor = piece.toBlock + 1n;
      pace = piece.pace;
    }
    return pieces;
  });

const widths = (asked: ReadonlyArray<readonly [bigint, bigint]>) =>
  asked.map(([from, to]) => Number(to - from + 1n));

/**
 * What a scan cost with the rule there was before: twice as wide after every piece. Kept to
 * compare with: a node that reads `limit` blocks at once, and does not say so.
 */
const doubling = (limit: number, blocks: number) => {
  const count = { refused: 0, read: 0 };
  let width = blocks;
  for (let cursor = 0; cursor < blocks;) {
    const asked = Math.min(width, blocks - cursor);
    if (asked > limit) {
      count.refused++;
      width = Math.floor(asked / 2);
    } else {
      count.read++;
      cursor += asked;
      width *= 2;
    }
  }
  return count;
};

describe("a range read in pieces", () => {
  it.effect("is asked for at once when the node reads it", () =>
    Effect.gen(function* () {
      const node = limited(100n, "limit exceeded");
      assert.deepStrictEqual(yield* all(node.read, 0n, 49n), ["0-49"]);
      assert.deepStrictEqual(node.asked, [[0n, 49n]]);
    }),
  );

  it.effect("is halved when the node refuses it, down to what the node reads", () =>
    Effect.gen(function* () {
      const node = limited(5n, "limit exceeded", -32005);
      const pieces = yield* all(node.read, 0n, 19n);
      // every block once, in order
      assert.deepStrictEqual(pieces, ["0-4", "5-7", "8-11", "12-16", "17-19"]);
      // 20 and 10 are refused, 5 is read
      assert.deepStrictEqual(widths(node.asked).slice(0, 3), [20, 10, 5]);
    }),
  );

  it.effect("grows with care after a refusal: an eighth wider from the width that worked", () =>
    Effect.gen(function* () {
      // words no client has: nothing says the refusal is for the number of blocks
      const node = limited(1000n, "limit exceeded");
      yield* all(node.read, 0n, 15_999n);
      assert.deepStrictEqual(
        widths(node.asked).slice(0, 13),
        [
          // halved until the node reads it: 1000 is read
          16_000, 8000, 4000, 2000, 1000,
          // an eighth wider is refused: half of it is read
          1125, 562,
          // and from there an eighth wider each time, up to the next refusal
          632, 711, 799, 898, 1010, 505,
        ],
      );
    }),
  );

  it.effect("is refused far less often by a node that does not say its limit", () =>
    Effect.gen(function* () {
      // a scan of a million blocks on a node that reads 10,000 at once
      const node = limited(10_000n, "limit exceeded");
      yield* all(node.read, 0n, 999_999n);
      const refused = node.asked.filter(([from, to]) => to - from + 1n > 10_000n).length;
      const read = node.asked.length - refused;
      // Twice as wide after every piece, as it was before, asked again for what was just
      // refused: one request in two.
      assert.deepStrictEqual(doubling(10_000, 1_000_000), { refused: 133, read: 128 });
      // An eighth wider: seven refusals on the way down, then one for six pieces read.
      assert.deepStrictEqual({ refused, read }, { refused: 30, read: 139 });
    }),
  );

  it.effect("is refused once by a node that says its limit, whatever the range", () =>
    Effect.gen(function* () {
      const node = limited(10_000n, "eth_getLogs is limited to a 10,000 range");
      yield* all(node.read, 0n, 999_999n);
      assert.deepStrictEqual(widths(node.asked).slice(0, 3), [1_000_000, 10_000, 10_000]);
      assert.strictEqual(node.asked.length, 101);
    }),
  );

  it.effect("does not grow after a piece the end of the range cut short", () =>
    Effect.gen(function* () {
      const node = limited(10n, "limit exceeded");
      // 15 blocks are refused, 7 are read
      const first = yield* Range.piece(node.read, 0n, 14n, Range.unknown);
      assert.deepStrictEqual([first.toBlock, first.pace.width], [6n, 8n]);
      // three blocks are all there is: nothing says the node reads eight
      const short = yield* Range.piece(node.read, 7n, 9n, first.pace);
      assert.deepStrictEqual([short.toBlock, short.pace.width], [9n, 8n]);
      // eight blocks are read: the next piece may be one wider
      const full = yield* Range.piece(node.read, 10n, 99n, short.pace);
      assert.deepStrictEqual([full.toBlock, full.pace.width], [17n, 9n]);
    }),
  );

  it.effect("never asks again for as many blocks as a node refused for their number", () =>
    Effect.gen(function* () {
      // Besu's words: a limit on blocks, which it does not say in its message
      const node = limited(5n, "Requested range exceeds maximum RPC range limit");
      yield* all(node.read, 0n, 19n);
      assert.deepStrictEqual(widths(node.asked), [20, 10, 5, 5, 5, 5]);
    }),
  );

  it.effect("asks for as many blocks as the node says it reads, from the first refusal on", () =>
    Effect.gen(function* () {
      const node = limited(5n, "query exceeds max block range 5");
      const pieces = yield* all(node.read, 0n, 21n);
      assert.deepStrictEqual(pieces, ["0-4", "5-9", "10-14", "15-19", "20-21"]);
      assert.deepStrictEqual(widths(node.asked), [22, 5, 5, 5, 5, 2]);
    }),
  );

  it.effect(
    "narrows one piece, and not the next ones, when the limit is not below what was asked",
    () =>
      Effect.gen(function* () {
        // it says 8 and reads 3: each refusal is about the piece that was asked for
        const node = limited(3n, "query exceeds max block range 8");
        yield* all(node.read, 0n, 15n);
        assert.deepStrictEqual(widths(node.asked), [16, 8, 4, 2, 3, 4, 2, 3, 4, 2, 3, 1]);

        // it reads 8 as it says, and refused them once
        let refused = false;
        const steady = limited(8n, "query exceeds max block range 8");
        const once = (from: bigint, to: bigint) =>
          Effect.suspend(() => {
            if (from !== 8n || refused) return steady.read(from, to);
            refused = true;
            return Effect.fail(answered(429, "query exceeds max block range 8"));
          });
        yield* all(once, 0n, 63n);
        assert.deepStrictEqual(widths(steady.asked), [64, 8, 4, 5, 6, 7, 8, 8, 8, 8, 2]);
      }),
  );

  it.effect("forgets what it learned of the node after a hundred pieces", () =>
    Effect.gen(function* () {
      // a small node answers the first request, and one that reads more all the others
      const small = limited(2n, "query exceeds max block range 2");
      const large = limited(1000n, "query exceeds max block range 1000");
      let requests = 0;
      const read = (from: bigint, to: bigint) => (requests++ < 1 ? small : large).read(from, to);
      yield* all(read, 0n, 99_999n);
      const asked = widths(large.asked);
      assert.deepStrictEqual(new Set(asked.slice(0, 101)), new Set([2]));
      assert.deepStrictEqual(asked.slice(101, 105), [3, 4, 5, 6]);
      // up to what the other one reads, and from there one refusal in a hundred pieces
      assert.strictEqual(asked.filter((width) => width > 1000).length, 1);
      assert.isBelow(asked.length, 300);
    }),
  );

  it.effect("fails with the node's error when one block is refused", () =>
    Effect.gen(function* () {
      const node = limited(0n, "pruned history unavailable", 4444);
      const error = yield* Effect.flip(all(node.read, 0n, 7n));
      assert.strictEqual(
        error._tag === "RpcError" && error.reason._tag,
        "PrunedHistoryUnavailable",
      );
      assert.deepStrictEqual(widths(node.asked), [8, 4, 2, 1]);
    }),
  );

  it.effect("does not halve when the node could not be asked", () =>
    Effect.gen(function* () {
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node is down",
      });
      let asked = 0;
      const read = () =>
        Effect.suspend(() => {
          asked++;
          return Effect.fail(down);
        });
      assert.strictEqual(yield* Effect.flip(all(read, 0n, 99n)), down);
      assert.strictEqual(asked, 1);
    }),
  );

  it.effect.each<[name: string, error: Transport.Error]>([
    ["a node over its rate", RpcError.fromWire({ code: -32005, message: "rate limit exceeded" })],
    ["a server that asks for a key", answered(401, "invalid api key")],
    ["a server that refuses the plan", answered(403, "not in your plan")],
    [
      "a server that is down",
      new TransportError.TransportError({
        reason: { _tag: "HttpStatus", status: 503, body: "" },
        message: "node.test answered with HTTP status 503",
      }),
    ],
  ])("does not halve for %s: fewer blocks would be refused too", ([, error]) =>
    Effect.gen(function* () {
      let asked = 0;
      const read = () =>
        Effect.suspend(() => {
          asked++;
          return Effect.fail(error);
        });
      assert.strictEqual(yield* Effect.flip(all(read, 0n, 99n)), error);
      assert.strictEqual(asked, 1);
    }),
  );

  it.effect("halves when the words are about blocks, whatever the HTTP status", () =>
    Effect.gen(function* () {
      for (const status of [403, 429, 500]) {
        const node = limited(5n, "query exceeds max block range 5", -32000, status);
        yield* all(node.read, 0n, 9n);
        assert.deepStrictEqual(widths(node.asked), [10, 5, 5], String(status));
      }
    }),
  );

  it.effect("goes on block by block with a node that reads one, and ends when it says none", () =>
    Effect.gen(function* () {
      const one = limited(1n, "query exceeds max block range 1");
      assert.deepStrictEqual(yield* all(one.read, 0n, 3n), ["0-0", "1-1", "2-2", "3-3"]);
      assert.deepStrictEqual(widths(one.asked), [4, 1, 1, 1, 1]);
      // it reads no block at all: the piece is halved to one block, whose refusal is the failure
      const none = limited(0n, "query exceeds max block range 0");
      const failure = yield* Effect.flip(all(none.read, 0n, 3n));
      assert.strictEqual(failure.message, "query exceeds max block range 0");
      assert.deepStrictEqual(widths(none.asked), [4, 2, 1]);
    }),
  );

  it.effect(
    "is asked again as the program says, and by default not after a 5xx with a reason",
    () =>
      Effect.gen(function* () {
        const given: Array<Transport.Retries> = [];
        const read = () => Effect.map(Transport.Retries, (retries) => void given.push(retries));
        const several = Range.piece(read, 0n, 9n, Range.unknown);
        yield* several;
        const [{ while: isAskedAgain, schedule } = {}] = given;
        assert.isUndefined(schedule);
        // over its rate, or in trouble: the same range may be read in a moment
        assert.isTrue(isAskedAgain?.(answered(429, "slow down")));
        const down = { _tag: "HttpStatus", status: 503, body: "" } as const;
        assert.isTrue(
          isAskedAgain?.(new TransportError.TransportError({ reason: down, message: "down" })),
        );
        // the node said why: fewer blocks are the better guess
        assert.isFalse(isAskedAgain?.(answered(503, "it took too long")));

        const own: Transport.Retries = { while: () => false, schedule: Schedule.recurs(1) };
        yield* several.pipe(Effect.provideService(Transport.Retries, own));
        assert.deepStrictEqual(given[1], own);
        // one block is asked for as any request is
        yield* Range.piece(read, 0n, 0n, Range.unknown);
        assert.deepStrictEqual(given[2], {});
      }),
  );

  it.effect("halves for an answer with a 408 or a 5xx, and asks once for each width", () =>
    Effect.gen(function* () {
      for (const status of [408, 500, 503, 504]) {
        const node = limited(1000n, "the request took too long", -32000, status);
        const layer = Transport.bare(
          chain(1).pipe(
            Transport.fromLayer(
              Layer.succeed(Transport.Transport)({
                request: (method, params) => {
                  if (method === "eth_chainId") return Effect.succeed("0x1");
                  const [{ fromBlock, toBlock }] = params as any;
                  return Effect.as(node.read(BigInt(fromBlock), BigInt(toBlock)), []);
                },
              }),
            ),
          ),
        );
        const reading = Ev.logs([Erc20.Transfer], { fromBlock: 0n, toBlock: 9999n });
        // on the clock of the test, which does not move: a pause would hang
        assert.deepStrictEqual(yield* reading.pipe(Effect.provide(layer)), []);
        assert.deepStrictEqual(widths(node.asked).slice(0, 5), [10000, 5000, 2500, 1250, 625]);
        assert.isTrue(node.asked.length < 25, String(node.asked.length));
      }
    }),
  );

  it.effect("narrows the pieces that hold too many logs, and grows back after them", () =>
    Effect.gen(function* () {
      // blocks 8 to 11 hold too many logs to be read with any other
      const asked: Array<number> = [];
      const read = (from: bigint, to: bigint) =>
        Effect.suspend(() => {
          asked.push(Number(to - from + 1n));
          const busy = from <= 11n && to >= 8n;
          return busy && to > from
            ? Effect.fail(
                RpcError.fromWire({
                  code: -32005,
                  message: "query returned more than 10000 results",
                }),
              )
            : Effect.succeed(`${from}-${to}`);
        });
      const pieces = yield* all(read, 0n, 99n);
      // The pieces around the busy blocks are one block wide. What follows them is wider with
      // each piece: a block with too many logs narrows what is next to it, and not the rest.
      assert.deepStrictEqual(pieces.slice(0, 12), [
        "0-5",
        "6-6",
        "7-7",
        "8-8",
        "9-9",
        "10-10",
        "11-11",
        "12-13",
        "14-16",
        "17-20",
        "21-25",
        "26-31",
      ]);
      assert.strictEqual(pieces.at(-1)!.split("-")[1], "99");
    }),
  );
});
