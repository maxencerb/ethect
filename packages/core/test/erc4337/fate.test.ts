/**
 * What the logs of a node prove of an operation. "over" lets a program sign its calls again, so a log
 * that is not of its account and its entry point proves nothing.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { fateOf } from "../../src/erc4337/operation/fate.ts";
import { DEPLOYED, outcomeOf, RAN } from "../../src/erc4337/operation/logs.ts";
import { EntryPoint } from "../../src/erc4337.ts";
import { type Address, Hash, type Hex, Transport } from "../../src/index.ts";

const entryPoint = EntryPoint.v07;
const sender = `0x${"a1".repeat(20)}` as Address.Address;
const stranger = `0x${"b2".repeat(20)}` as Address.Address;
const mine = Hash.keccak256Utf8("mine");
const theirs = Hash.keccak256Utf8("theirs");
const bundle = Hash.keccak256Utf8("bundle");

const word = (value: bigint) => value.toString(16).padStart(64, "0");
const topic = (address: Address.Address): Hex.Hex => `0x${word(BigInt(address))}`;

/** What the entry point logs of an operation with the nonce 3, as a node writes it. */
const event = {
  address: entryPoint.address as string,
  topics: [RAN, theirs, topic(sender), topic(stranger)] as ReadonlyArray<string>,
  data: `0x${word(3n)}${word(1n)}${word(1n)}${word(1n)}`,
  blockHash: Hash.keccak256Utf8("block"),
  blockNumber: "0x64",
  transactionHash: bundle,
  transactionIndex: "0x0",
  logIndex: "0x0",
};

/** A node at block 100, that says the nonce 4 is next, and gives one log whatever it is asked. */
const node = (log: typeof event, next = 4n) =>
  Layer.succeed(Transport.Transport)({
    request: (method) => {
      if (method === "eth_getLogs") return Effect.succeed([log]);
      if (method === "eth_chainId") return Effect.succeed("0x1");
      if (method === "eth_getCode") return Effect.succeed("0x60");
      return Effect.succeed(method === "eth_call" ? `0x${word(next)}` : "0x64");
    },
  });

const given = {
  chainId: 1,
  entryPoint,
  sender,
  nonce: 3n,
  hash: mine,
  since: 100n,
  deploys: false,
};

describe("The fate of an operation", () => {
  it.effect("is over when another operation of its account used the nonce", () =>
    Effect.gen(function* () {
      const fate = yield* fateOf(given);
      assert.deepStrictEqual(fate, { _tag: "over", by: bundle, usedAt: 100n });
    }).pipe(Effect.provide(node(event))),
  );

  for (const [what, log] of [
    ["of another account", { ...event, topics: event.topics.with(2, topic(stranger)) }],
    ["of another contract", { ...event, address: stranger }],
    ["of another event", { ...event, topics: event.topics.with(0, DEPLOYED) }],
    ["of a block below those it was asked for", { ...event, blockNumber: "0x1" }],
    ["that says no nonce", { ...event, data: "0x" }],
  ] as const) {
    it.effect(`is open when the node gives a log ${what}`, () =>
      Effect.gen(function* () {
        assert.strictEqual((yield* fateOf(given))._tag, "open");
      }).pipe(Effect.provide(node(log))),
    );
  }

  it.effect("is open when its hash alone is known and a log of its account says no nonce", () =>
    Effect.gen(function* () {
      const fate = yield* fateOf({ ...given, nonce: undefined });
      assert.strictEqual(fate._tag, "open");
    }).pipe(Effect.provide(node({ ...event, data: "0x" }))),
  );

  it.effect("is not over because of the deployment of another account", () =>
    Effect.gen(function* () {
      const fate = yield* fateOf({ ...given, nonce: 0n, deploys: true });
      // the account is there 10 blocks below too, and nobody says who deployed it
      assert.deepStrictEqual(fate, { _tag: "over" });
    }).pipe(Effect.provide(node({ ...event, topics: [DEPLOYED, theirs, topic(stranger)] }, 0n))),
  );
});

it("an event that does not say whether the operation succeeded says nothing of it", () => {
  const { address, topics } = event;
  const log = { address, topics: topics.with(1, mine), data: `0x${word(3n)}` };
  assert.isUndefined(outcomeOf([log as never], entryPoint.address, mine));
});
