import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { anvil } from "../../../src/chains.ts";
import { Abi, type Address, Call, Chain, Fn } from "../../../src/index.ts";
import { register } from "../../../src/internal/chain.ts";
import * as FakeNode from "../fakeNode.ts";
import { ran, wire } from "./machines.ts";

const AT = "0x00000000000000000000000000000000000000a1" as Address.Address;

/** Kept for good, as `Erc20.decimals` is. */
const decimals = Fn.view()("decimals", {
  inputs: [],
  output: Abi.uint8,
  cache: { timeToLive: "Infinity" },
});
const read = decimals().at(AT);

/** A fresh node given for `chain`, whose contracts answer `value`: a node a test starts. */
const started = (chain: Chain.Any, value: number) => {
  const node = FakeNode.make({ chainId: chain.id, contract: () => FakeNode.word(value) });
  register(node.transport, chain);
  return node;
};

/** A store in memory that says what it was asked and given. */
const recording = () => {
  const asked: Array<string> = [];
  const written: Array<string> = [];
  const store: Call.Store = {
    get: (key) => Effect.sync(() => void asked.push(key)),
    set: (key) => Effect.sync(() => void written.push(key)),
  };
  return { asked, written, store };
};

describe("a local chain, as anvil", () => {
  it("is said so by the registry, and by Chain.make", () => {
    assert.isTrue(anvil.local);
    assert.isTrue(Chain.make({ ...anvil, id: 1337, name: "Hardhat" }).local);
    assert.isFalse(Chain.make({ ...anvil, local: false }).local);
  });

  it.effect(
    "keeps answers per transport: a contract at an address a node before used reads its own",
    () =>
      Effect.gen(function* () {
        // the memory of the process, shared by chain by default
        const first = started(anvil, 6);
        assert.deepStrictEqual(yield* Effect.all([read, read]).pipe(first.provide), [6, 6]);
        // a node started again, where another contract is at the same address
        const second = started(anvil, 18);
        assert.strictEqual(yield* read.pipe(second.provide), 18);
        assert.deepStrictEqual([ran(first), ran(second)], [1, 1]);
      }),
  );

  it.effect("a chain of the same id that is not local shares its memory by chain", () =>
    Effect.gen(function* () {
      const shared = { ...anvil, local: false };
      const caching = Call.caching({});
      const first = started(Chain.make(shared), 6);
      yield* read.pipe(Effect.provide(caching), first.provide);
      const second = started(Chain.make(shared), 18);
      assert.strictEqual(yield* read.pipe(Effect.provide(caching), second.provide), 6);
      assert.deepStrictEqual([ran(first), ran(second)], [1, 0]);
    }),
  );

  it.effect("asks no store and writes none", () =>
    Effect.gen(function* () {
      const kept = recording();
      const caching = Call.caching({ store: Effect.succeed(kept.store) });
      yield* read.pipe(Effect.provide(caching), started(anvil, 6).provide);
      assert.deepStrictEqual([kept.asked, kept.written], [[], []]);
    }),
  );

  it.effect("sends nothing by Call.dehydrate or Call.recorded", () =>
    Effect.gen(function* () {
      const server = started(anvil, 6);
      const [recorded, sent] = yield* Effect.all([
        Call.recorded(read),
        Effect.andThen(read, Call.dehydrate),
      ]).pipe(Effect.provide(Call.caching({})), server.provide);
      assert.deepStrictEqual(recorded, [{}, 6]);
      assert.deepStrictEqual(sent, {});
      assert.strictEqual(ran(server), 1);
    }),
  );

  it.effect("takes no entry of Call.hydrate: its node is asked", () =>
    Effect.gen(function* () {
      // an entry under the chain id and the key, as a server of a chain that is not local sends
      const key = yield* Call.cacheKey(read);
      const entry = { [`${anvil.id}:${key}`]: { answer: FakeNode.word(6) } };
      const browser = started(anvil, 18);
      const value = yield* Effect.andThen(Call.hydrate(wire(entry)), read).pipe(
        Effect.provide(Call.caching({})),
        browser.provide,
      );
      assert.strictEqual(value, 18);
      assert.strictEqual(ran(browser), 1);
    }),
  );
});
