import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Ev } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Approval, Token, Transfer } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import * as Refusing from "../harness/refusing.ts";
import { send, setup, told } from "./kit.ts";

/**
 * Fifty mints over twenty blocks: three in a block, then two, ten times over. Their values
 * count up from 1, and they go to bob, to carol and to alice in turn.
 */
const fifty = Effect.gen(function* () {
  const kit = yield* setup;
  const receivers = [kit.bob, kit.carol, kit.alice];
  const first = (yield* Eth.blockNumber()) + 1n;
  let value = 0n;
  for (let block = 0; block < 20; block++) {
    yield* kit.mintTogether(
      (minted) => receivers[Number(minted) % 3]!,
      Array.from({ length: block % 2 === 0 ? 3 : 2 }, () => ++value),
    );
  }
  return { ...kit, first, last: yield* Eth.blockNumber() };
});

const values = (events: ReadonlyArray<{ readonly value: bigint }>) =>
  events.map((event) => Number(event.value));

const upTo = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

anvil("Ev.logs", (it) => {
  it.effect("gives every event of a range, in order, with where each comes from", () =>
    Effect.gen(function* () {
      const { address, first, last } = yield* fifty;
      assert.strictEqual(last - first + 1n, 20n);
      const events = yield* Ev.logs(Transfer, { address, fromBlock: first, toBlock: last });
      assert.deepStrictEqual(values(events), upTo(50));
      // three in the first block, two in the next, and so on
      assert.deepStrictEqual(
        events.slice(0, 6).map(told),
        [1, 2, 3]
          .map((value) => `+${value}@${first}`)
          .concat(
            [4, 5].map((value) => `+${value}@${first + 1n}`),
            `+6@${first + 2n}`,
          ),
      );
      assert.deepStrictEqual(
        events.slice(0, 3).map((event) => event.log.logIndex),
        [0, 1, 2],
      );
      assert.isTrue(events.every((event) => event.log.address === address));
    }),
  );

  it.effect("matches an indexed field: one value, or one of several", () =>
    Effect.gen(function* () {
      const { address, alice, bob, carol } = yield* fifty;
      const to = (receiver: typeof bob | ReadonlyArray<typeof bob>) =>
        Ev.logs(Transfer, { address, args: { to: receiver }, fromBlock: 0n });
      // the first mint goes to carol, the second to alice, the third to bob
      assert.deepStrictEqual(
        values(yield* to(bob)),
        upTo(50).filter((value) => value % 3 === 0),
      );
      assert.deepStrictEqual(
        values(yield* to([bob, carol])),
        upTo(50).filter((value) => value % 3 !== 2),
      );
      assert.deepStrictEqual(values(yield* to([alice, bob, carol])), upTo(50));
      // two fields at once: every mint comes from the zero address
      const minted = yield* Ev.logs(Transfer, {
        address,
        args: { from: `0x${"00".repeat(20)}` as typeof bob, to: carol },
        fromBlock: 0n,
      });
      assert.deepStrictEqual(
        values(minted),
        upTo(50).filter((value) => value % 3 === 1),
      );
    }),
  );

  it.effect("reads a range a node refuses in pieces: every event, once", () =>
    Effect.gen(function* () {
      const { address, first, last } = yield* fifty;
      const counting = Counting.make();
      const events = yield* Ev.logs(Transfer, { address, fromBlock: first, toBlock: last }).pipe(
        counting.provide,
        Refusing.over({ maxRange: 5 }),
      );
      assert.deepStrictEqual(values(events), upTo(50));
      // The node refuses 20 blocks with the words of reth, which say its limit: 5 at a time from then on.
      const asked = counting.requests
        .filter(({ method }) => method === "eth_getLogs")
        .map(({ params }) => {
          const [{ fromBlock, toBlock }] = params as [{ fromBlock: string; toBlock: string }];
          return Number(toBlock) - Number(fromBlock) + 1;
        });
      assert.deepStrictEqual(asked, [20, 5, 5, 5, 5]);
    }),
  );

  it.effect("is one eth_getLogs when the node reads the range", () =>
    Effect.gen(function* () {
      const { address, bob, mint } = yield* setup;
      yield* mint(bob, 1n);
      const counting = Counting.make();
      // no block is given: the node reads its latest
      const events = yield* Ev.logs(Transfer, { address }).pipe(counting.provide);
      assert.deepStrictEqual(values(events), [1]);
      assert.strictEqual(counting.requests.length, 1);
      const { method, params } = counting.requests[0]!;
      assert.strictEqual(method, "eth_getLogs");
      assert.deepStrictEqual(Object.keys((params as [object])[0]).sort(), ["address", "topics"]);
    }),
  );

  it.effect("takes blocks by number, by tag and by hash", () =>
    Effect.gen(function* () {
      const { address, bob, mint } = yield* setup;
      const one = yield* mint(bob, 1n);
      const two = yield* mint(bob, 2n);
      yield* mint(bob, 3n);
      const between = (
        fromBlock: Ev.Filter<typeof Transfer>["fromBlock"],
        toBlock: typeof fromBlock,
      ) =>
        Effect.map(
          Ev.logs(Transfer, {
            address,
            ...(fromBlock && { fromBlock }),
            ...(toBlock && { toBlock }),
          }),
          values,
        );
      assert.deepStrictEqual(yield* between("earliest", "latest"), [1, 2, 3]);
      assert.deepStrictEqual(yield* between(one.blockNumber, two.blockNumber), [1, 2]);
      assert.deepStrictEqual(yield* between({ blockHash: two.blockHash }, undefined), [2, 3]);
      assert.deepStrictEqual(
        yield* between({ blockHash: one.blockHash }, { blockNumber: one.blockNumber }),
        [1],
      );
    }),
  );

  it.effect("gives the events of several definitions in one request, told apart by their tag", () =>
    Effect.gen(function* () {
      const { address, alice, bob, mint } = yield* setup;
      yield* mint(alice, 5n);
      yield* send(alice, { to: address, data: Token.approve(bob, 2n) });
      yield* send(alice, { to: address, data: Token.transfer(bob, 1n) });
      const counting = Counting.make();
      const events = yield* Ev.logs([Transfer, Approval], { address, fromBlock: 0n }).pipe(
        counting.provide,
      );
      assert.deepStrictEqual(
        events.map((event) => `${event._tag} ${event.value}`),
        ["Transfer 5", "Approval 2", "Transfer 1"],
      );
      assert.strictEqual(counting.count("eth_getLogs"), 1);
    }),
  );

  it.effect("gives no event, and asks nothing, for a list of no value", () =>
    Effect.gen(function* () {
      const { address, bob, mint } = yield* setup;
      yield* mint(bob, 1n);
      const counting = Counting.make();
      const none = yield* Effect.all([
        Ev.logs(Transfer, { address, args: { to: [] }, fromBlock: 0n }),
        Ev.logs(Transfer, { address: [], fromBlock: 0n }),
        Ev.logs([], { address, fromBlock: 0n }),
      ]).pipe(counting.provide);
      assert.deepStrictEqual(none, [[], [], []]);
      assert.deepStrictEqual(counting.requests, []);
    }),
  );

  it.effect("fails with an AbiError for a value its field does not take, and asks nothing", () =>
    Effect.gen(function* () {
      const { address } = yield* setup;
      const counting = Counting.make();
      const error = yield* Ev.logs(Transfer, {
        address,
        args: { to: "0xnot-an-address" as never },
      }).pipe(Effect.flip, counting.provide);
      assert.strictEqual(error._tag, "AbiError");
      assert.include(error.message, "to:");
      assert.deepStrictEqual(counting.requests, []);
    }),
  );

  it.effect("fails with the node's error when one block is refused", () =>
    Effect.gen(function* () {
      const { address } = yield* setup;
      const error = yield* Ev.logs(Transfer, { address, fromBlock: 0n }).pipe(
        Effect.flip,
        Refusing.over({ maxRange: 0 }),
      );
      assert.strictEqual(error._tag === "RpcError" && error.reason._tag, "LimitExceeded");
    }),
  );
});
