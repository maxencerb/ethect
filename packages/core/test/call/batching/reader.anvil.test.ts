import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, Call } from "../../../src/index.ts";
import { Eth } from "../../../src/rpc.ts";
import { Failed, Nft, NonexistentToken, Probe, Token } from "../../contract/definitions.ts";
import * as CompiledNft from "../../fixtures/contracts/Nft.ts";
import * as CompiledProbe from "../../fixtures/contracts/Probe.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Chain from "../../harness/chain.ts";
import * as Counting from "../../harness/counting.ts";
import { deploy } from "../../harness/deploy.ts";
import * as Refusing from "../../harness/refusing.ts";
import { callsOf, hex, MULTICALL3 } from "../aggregates.ts";
import { balances, deployed, funded, holders } from "../onAnvil.ts";

anvil("batched reads on a node", (it) => {
  it.effect("merges fifty reads issued separately into one eth_call to Multicall3", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
      const counting = Counting.make();
      const read = yield* balances(address).pipe(counting.provide);
      assert.deepStrictEqual(read.slice(0, 6), [1n, 2n, 3n, 4n, 5n, 0n]);
      assert.lengthOf(counting.requests, 1);
      assert.deepStrictEqual(
        callsOf(counting).map(({ to, block, placed, calls }) => [to, block, placed, calls?.length]),
        [[MULTICALL3, "latest", false, 50]],
      );
    }),
  );

  it.effect("sends the same call once, and answers it twice", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
      const counting = Counting.make();
      const read = Call.read({ to: address, data: Token.balanceOf(holders[2]!) });
      const supply = Call.read({ to: address, data: Token.totalSupply() });
      const answers = yield* Effect.all([read, read, supply, read], {
        concurrency: "unbounded",
      }).pipe(counting.provide);
      assert.deepStrictEqual(answers, [3n, 3n, 15n, 3n]);
      assert.deepStrictEqual(
        callsOf(counting).map(({ calls }) => calls?.length),
        [2],
      );
    }),
  );

  it.effect("keeps a read with a sender, or with batch: false, out of the group", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
      const probe = yield* deploy(CompiledProbe);
      const [alice] = yield* Eth.accounts();
      const counting = Counting.make();
      const [who, , , supply] = yield* Effect.all(
        [
          Call.read({ to: probe, data: Probe.who() }, { from: alice! }),
          Call.read({ to: address, data: Token.balanceOf(holders[0]!) }),
          Call.read({ to: address, data: Token.balanceOf(holders[1]!) }),
          Call.read({ to: address, data: Token.totalSupply() }, { batch: false }),
        ],
        { concurrency: "unbounded" },
      ).pipe(counting.provide);
      assert.deepStrictEqual(who, { sender: alice!, origin: alice! });
      assert.strictEqual(supply, 15n);
      const sent = callsOf(counting);
      // the two that can share a request do, and the two others are sent as they are
      assert.lengthOf(sent, 3);
      assert.lengthOf(sent.find(({ calls }) => calls !== undefined)?.calls ?? [], 2);
      assert.sameMembers(
        sent.filter(({ calls }) => calls === undefined).map(({ to }) => to),
        [probe, address],
      );
    }),
  );

  it.effect("fails only the read that reverts, with its typed error", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
      const nft = yield* deploy(CompiledNft);
      const probe = yield* deploy(CompiledProbe);
      const counting = Counting.make();
      const [balance, owner, failed, missing] = yield* Effect.all(
        [
          Call.read({ to: address, data: Token.balanceOf(holders[4]!) }),
          Effect.flip(Call.read({ to: nft, data: Nft.ownerOf(42n) })),
          Effect.flip(Call.read({ to: probe, data: Probe.fail() })),
          // an address with no code returns nothing: the read says so
          Effect.flip(Call.read({ to: holders[9]!, data: Token.totalSupply() })),
        ],
        { concurrency: "unbounded" },
      ).pipe(counting.provide);
      assert.strictEqual(balance, 5n);
      assert.instanceOf(owner, NonexistentToken);
      assert.strictEqual(owner.message, "ERC721NonexistentToken(tokenId: 42)");
      // the sender of a call in a group is the aggregator
      assert.instanceOf(failed, Failed);
      assert.strictEqual(failed instanceof Failed && failed.sender, MULTICALL3);
      assert.strictEqual(missing._tag, "AbiError");
      assert.strictEqual(
        missing.message,
        `totalSupply: it returned no data: there may be no contract at ${holders[9]}`,
      );
      assert.lengthOf(counting.requests, 1);
    }),
  );
});

anvil("the three tiers", (it) => {
  it.effect("places Multicall3 by a state override on a chain that has none, and remembers", () =>
    Effect.gen(function* () {
      const address = yield* funded;
      const counting = Counting.make();
      const [first, second] = yield* Effect.all([balances(address), balances(address)]).pipe(
        counting.provide,
      );
      assert.deepStrictEqual(first.slice(0, 6), [1n, 2n, 3n, 4n, 5n, 0n]);
      assert.deepStrictEqual(second, first);
      // the first group asks where Multicall3 would be, then places it: the second places it at once
      assert.deepStrictEqual(
        callsOf(counting).map(({ to, placed, calls }) => [to, placed, calls?.length]),
        [
          [MULTICALL3, false, 50],
          [MULTICALL3, true, 50],
          [MULTICALL3, true, 50],
        ],
      );
      assert.lengthOf(counting.requests, 3);
    }),
  );

  it.effect("sends every read alone to a node that refuses overrides, and remembers", () =>
    Effect.gen(function* () {
      const address = yield* funded;
      const counting = Counting.make();
      const [first, second] = yield* Effect.all([balances(address), balances(address)]).pipe(
        counting.provide,
        Refusing.over({ stateOverrides: true }),
      );
      assert.deepStrictEqual(first.slice(0, 6), [1n, 2n, 3n, 4n, 5n, 0n]);
      assert.deepStrictEqual(second, first);
      const sent = callsOf(counting);
      // tier 1, tier 2, and the smallest aggregate there is: it is the override that is refused
      assert.deepStrictEqual(
        sent.slice(0, 3).map(({ placed, calls }) => [placed, calls?.length]),
        [
          [false, 50],
          [true, 50],
          [true, 1],
        ],
      );
      // then each read alone: twice fifty, and no aggregate the second time
      assert.lengthOf(sent, 103);
      assert.isTrue(sent.slice(3).every(({ calls }) => calls === undefined));
      // each fifty at one block, whose number was asked first
      assert.strictEqual(counting.count("eth_blockNumber"), 2);
      assert.deepStrictEqual(
        [...new Set(sent.slice(3).map(({ block }) => block))],
        [hex(yield* Eth.blockNumber())],
      );
    }),
  );

  it.effect("places Multicall3 at a block before it was deployed, and asks no block twice", () =>
    Effect.gen(function* () {
      const address = yield* funded;
      const before = yield* Eth.blockNumber();
      yield* Chain.mine(3);
      yield* deployed();
      yield* Chain.mine(2);
      const counting = Counting.make();
      const at = (block: bigint | "latest") =>
        Call.all(
          [
            { to: address, data: Token.totalSupply() },
            { to: address, data: Token.balanceOf(holders[0]!) },
          ],
          { block },
        );
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* at("latest"), [15n, 1n]);
        assert.deepStrictEqual(yield* at(before + 1n), [15n, 1n]);
        assert.deepStrictEqual(yield* at(before), [15n, 1n]);
        assert.deepStrictEqual(yield* at("latest"), [15n, 1n]);
      }).pipe(counting.provide);
      assert.deepStrictEqual(
        callsOf(counting).map(({ block, placed }) => [block, placed]),
        [
          ["latest", false],
          // not there yet at that block: placed
          [hex(before + 1n), false],
          [hex(before + 1n), true],
          // nor at a lower one: not asked
          [hex(before), true],
          ["latest", false],
        ],
      );
    }),
  );

  it.effect("uses the aggregator it is given, and looks for none when told there is none", () =>
    Effect.gen(function* () {
      const address = yield* funded;
      const elsewhere = "0x00000000000000000000000000000000000000cc" as Address.Address;
      yield* deployed(elsewhere);
      const [alice] = yield* Eth.accounts();
      const read = Call.all([
        { to: address, data: Token.totalSupply() },
        Call.chainId,
        Call.balance(alice!),
      ]);
      const expected = [15n, 31337, yield* Eth.getBalance(alice!)] as const;
      const given = Counting.make();
      assert.deepStrictEqual(
        yield* read.pipe(given.provide, Effect.provide(Call.batching({ multicall: elsewhere }))),
        expected,
      );
      // the state of the chain is asked of that aggregator too
      assert.deepStrictEqual(
        callsOf(given).map(({ to, placed, calls }) => [to, placed, calls]),
        [[elsewhere, false, [address, elsewhere, elsewhere]]],
      );
      const none = Counting.make();
      assert.deepStrictEqual(
        yield* read.pipe(none.provide, Effect.provide(Call.batching({ multicall: "deployless" }))),
        expected,
      );
      assert.deepStrictEqual(
        callsOf(none).map(({ to, placed }) => [to, placed]),
        [[MULTICALL3, true]],
      );
    }),
  );
});
