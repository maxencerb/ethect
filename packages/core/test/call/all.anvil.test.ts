import { assert } from "@effect/vitest";
import { Effect, Result } from "effect";
import { Call, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Failed, Nft, NonexistentToken, Probe, Token } from "../contract/definitions.ts";
import * as CompiledNft from "../fixtures/contracts/Nft.ts";
import * as CompiledProbe from "../fixtures/contracts/Probe.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { callsOf, hex, MULTICALL3 } from "./aggregates.ts";
import { deployed, funded, holders, send } from "./onAnvil.ts";

anvil("Call.all on a node", (it) => {
  it.effect("reads a tuple, a record and an array in one eth_call each", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
      const token = Token.at(address);
      const counting = Counting.make();
      const [tuple, record, array] = yield* Effect.all([
        Call.all([token.name(), token.decimals(), token.balanceOf(holders[1]!)]),
        Call.all({ symbol: token.symbol(), supply: token.totalSupply() }),
        Call.all(holders.map((holder) => token.balanceOf(holder))),
      ]).pipe(counting.provide);
      assert.deepStrictEqual(tuple, ["Test Token", 18, 2n]);
      assert.deepStrictEqual(record, { symbol: "TEST", supply: 15n });
      assert.deepStrictEqual(array.slice(0, 6), [1n, 2n, 3n, 4n, 5n, 0n]);
      assert.deepStrictEqual(
        callsOf(counting).map(({ calls }) => calls?.length),
        [3, 2, 50],
      );
      assert.lengthOf(counting.requests, 3);
    }),
  );

  it.effect("fails as a whole with the first failure, or gives each call its outcome", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
      const token = Token.at(address);
      const nft = Nft.at(yield* deploy(CompiledNft));
      const probe = Probe.at(yield* deploy(CompiledProbe));
      const calls = [token.totalSupply(), nft.ownerOf(42n), probe.fail()] as const;
      const failure = yield* Effect.flip(Call.all(calls));
      assert.instanceOf(failure, NonexistentToken);
      const counting = Counting.make();
      const [supply, owner, failed] = yield* Call.all(calls, { mode: "result" }).pipe(
        counting.provide,
      );
      assert.deepStrictEqual(supply, Result.succeed(15n));
      assert.instanceOf(Result.isFailure(owner) && owner.failure, NonexistentToken);
      assert.instanceOf(Result.isFailure(failed) && failed.failure, Failed);
      assert.lengthOf(counting.requests, 1);
    }),
  );

  it.effect("reads the state of the chain beside a call, at the block of that call", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
      const token = Token.at(address);
      const [alice] = yield* Eth.accounts();
      const head = (yield* Eth.getBlockByNumber("latest", false))!;
      const state = {
        number: Call.blockNumber,
        time: Call.timestamp,
        chain: Call.chainId,
        fee: Call.baseFee,
        limit: Call.gasLimit,
        ether: Call.balance(alice!),
        parent: Call.blockHash(head.number! - 1n),
        supply: token.totalSupply(),
      };
      const expected = {
        number: head.number!,
        time: head.timestamp,
        chain: 31337,
        fee: head.baseFeePerGas!,
        limit: head.gasLimit,
        ether: yield* Eth.getBalance(alice!),
        parent: head.parentHash,
        supply: 15n,
      };
      const together = Counting.make();
      assert.deepStrictEqual(yield* Call.all(state).pipe(together.provide), expected);
      // what a contract sees as the node says it is one eth_call, at the number of the block
      assert.deepStrictEqual(
        callsOf(together).map(({ block, calls }) => [block, calls]),
        [[hex(head.number!), [MULTICALL3, MULTICALL3, MULTICALL3, MULTICALL3, address]]],
      );
      // the number and the base fee are the node's, and so is the hash of a block
      assert.sameMembers(
        together.requests.map(({ method, params }) =>
          method === "eth_call"
            ? method
            : [method, ...(params as ReadonlyArray<unknown>)].join(" "),
        ),
        [
          "eth_blockNumber",
          `eth_getBlockByNumber ${hex(head.number! - 1n)} false`,
          `eth_getBlockByNumber ${hex(head.number!)} false`,
          "eth_call",
        ],
      );
      // each one alone is the plain method, with the same answer
      const alone = Counting.make();
      assert.deepStrictEqual(yield* Effect.all(state).pipe(alone.provide), expected);
      assert.deepStrictEqual(
        alone.requests.map(({ method }) => method),
        [
          "eth_blockNumber",
          "eth_getBlockByNumber",
          "eth_chainId",
          "eth_getBlockByNumber",
          "eth_getBlockByNumber",
          "eth_getBalance",
          "eth_getBlockByNumber",
          "eth_call",
        ],
      );
    }),
  );

  it.effect("reads the state of the chain as a contract sees it under an override", () =>
    Effect.gen(function* () {
      const [alice] = yield* Eth.accounts();
      const stateOverride = { [alice!]: { balance: 123n } };
      // the getter needs Multicall3: without it nothing comes back
      const without = yield* Effect.flip(Call.read(Call.balance(alice!), { stateOverride }));
      assert.strictEqual(
        without.message,
        `getEthBalance: it returned no data: there may be no contract at ${MULTICALL3}`,
      );
      yield* deployed();
      const head = (yield* Eth.getBlockByNumber("latest", false))!;
      const counting = Counting.make();
      const [ether, number, fee, real] = yield* Effect.all([
        Call.read(Call.balance(alice!), { stateOverride }),
        Call.read(Call.blockNumber, { stateOverride }),
        Call.read(Call.baseFee, { stateOverride }),
        Call.balance(alice!),
      ]).pipe(counting.provide);
      // the balance the override says, and the block number a contract sees
      assert.deepStrictEqual([ether, number], [123n, head.number!]);
      // inside an eth_call a node runs with a base fee of zero: that is what the getter sees
      assert.strictEqual(fee, 0n);
      assert.notStrictEqual(head.baseFeePerGas, 0n);
      assert.strictEqual(real, yield* Eth.getBalance(alice!));
      assert.deepStrictEqual(
        counting.requests.map(({ method, params }) => [method, params.length]),
        [
          ["eth_call", 3],
          ["eth_call", 3],
          ["eth_call", 3],
          ["eth_getBalance", 2],
        ],
      );
      // in Call.all too: an override sends each call alone, to its getter
      assert.deepStrictEqual(
        yield* Call.all([Call.balance(alice!), Call.chainId], { stateOverride }),
        [123n, 31337],
      );
    }),
  );

  it.effect("reads every piece of a group that is cut at one block", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
      const token = Token.at(address);
      const head = (yield* Eth.getBlockByNumber("latest", false))!;
      const counting = Counting.make();
      // a block is mined after every request: a piece at "latest" would read a later one
      const mining = Effect.updateService(Transport.Transport, (inner) =>
        Transport.Transport.of({
          request: (method, params) =>
            Effect.tap(inner.request(method, params), () => inner.request("anvil_mine", ["0x1"])),
        }),
      );
      const answers = yield* Call.all([
        Call.blockNumber,
        token.totalSupply(),
        Call.timestamp,
        token.balanceOf(holders[0]!),
        token.balanceOf(holders[1]!),
      ]).pipe(counting.provide, mining, Effect.provide(Call.batching({ maxCalls: 2 })));
      assert.deepStrictEqual(answers, [head.number!, 15n, head.timestamp, 1n, 2n]);
      assert.strictEqual(yield* Eth.blockNumber(), head.number! + 3n);
      // the number of the block is asked first, and every piece runs at that number
      assert.deepStrictEqual(
        counting.requests.map(({ method }) => method),
        ["eth_blockNumber", "eth_call", "eth_call"],
      );
      assert.deepStrictEqual(
        callsOf(counting).map(({ block, calls }) => [block, calls?.length]),
        [
          [hex(head.number!), 2],
          [hex(head.number!), 2],
        ],
      );
    }),
  );

  it.effect("reads at the block of its options, and of Call.withBlock", () =>
    Effect.gen(function* () {
      yield* deployed();
      const token = Token.at(yield* deploy(CompiledToken));
      const minted = yield* send(token.mint(holders[0]!, 10n));
      yield* send(token.mint(holders[0]!, 5n));
      const calls = [token.balanceOf(holders[0]!), Call.blockNumber, token.totalSupply()] as const;
      const then = [10n, minted.blockNumber, 10n] as const;
      assert.deepStrictEqual(yield* Call.all(calls, { block: minted.blockNumber }), then);
      assert.deepStrictEqual(yield* Call.all(calls).pipe(Call.withBlock(minted.blockNumber)), then);
      assert.deepStrictEqual(yield* Call.all(calls), [15n, minted.blockNumber + 1n, 15n]);
    }),
  );

  it.effect("sends each call alone when the options keep it out of a group", () =>
    Effect.gen(function* () {
      yield* deployed();
      const probe = Probe.at(yield* deploy(CompiledProbe));
      const [alice] = yield* Eth.accounts();
      const counting = Counting.make();
      const [who, value] = yield* Call.all([probe.who(), probe.value()], { from: alice! }).pipe(
        counting.provide,
      );
      assert.deepStrictEqual(who, { sender: alice!, origin: alice! });
      assert.strictEqual(value, 0n);
      assert.deepStrictEqual(
        callsOf(counting).map(({ calls }) => calls),
        [undefined, undefined],
      );
    }),
  );

  it.effect("is one request per call with batching turned off", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
      const token = Token.at(address);
      const counting = Counting.make();
      const read = Effect.all(
        [
          Call.all([token.totalSupply(), token.balanceOf(holders[0]!)]),
          Effect.all([token.totalSupply(), token.balanceOf(holders[1]!)], {
            concurrency: "unbounded",
          }),
        ],
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual(
        yield* read.pipe(counting.provide, Effect.provide(Call.batching(false))),
        [
          [15n, 1n],
          [15n, 2n],
        ],
      );
      assert.deepStrictEqual(
        callsOf(counting).map(({ calls }) => calls),
        [undefined, undefined, undefined, undefined],
      );
    }),
  );
});
