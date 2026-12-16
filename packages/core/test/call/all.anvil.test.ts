import { assert, expectTypeOf } from "@effect/vitest";
import { Effect, Result } from "effect";
import { encodeFunctionData, encodeFunctionResult } from "viem";
import { Address, Call, Erc20, type Hex, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Failed, Nft, NonexistentToken, Probe, Token } from "../contract/definitions.ts";
import * as CompiledNft from "../fixtures/contracts/Nft.ts";
import * as CompiledProbe from "../fixtures/contracts/Probe.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { ARBSYS, callsOf, hex, HISTORY, MULTICALL3 } from "./aggregates.ts";
import { deployed, funded, holders, send } from "./onAnvil.ts";

anvil("Call.all on a node", (it) => {
  it.effect("reads a tuple, a record and an array in one eth_call each", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
      const counting = Counting.make();
      const [tuple, record, array] = yield* Effect.all([
        Call.all([
          { to: address, data: Token.name() },
          { to: address, data: Token.decimals() },
          { to: address, data: Token.balanceOf(holders[1]!) },
        ]),
        Call.all({
          symbol: { to: address, data: Token.symbol() },
          supply: { to: address, data: Token.totalSupply() },
        }),
        Call.all(holders.map((holder) => ({ to: address, data: Token.balanceOf(holder) }))),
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
      const nft = yield* deploy(CompiledNft);
      const probe = yield* deploy(CompiledProbe);
      const calls = [
        { to: address, data: Token.totalSupply() },
        { to: nft, data: Nft.ownerOf(42n) },
        { to: probe, data: Probe.fail() },
      ] as const;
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

  it.effect("reads a function, the block number and a balance in one eth_call, at one block", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
      const [alice] = yield* Eth.accounts();
      const read = Call.all([
        { to: address, data: Erc20.balanceOf(holders[1]!) },
        Call.blockNumber,
        Call.balance(alice!),
      ]);
      expectTypeOf(read).toEqualTypeOf<
        Effect.Effect<
          readonly [bigint, bigint, bigint],
          Call.Error,
          Transport.Transport | Call.Reader
        >
      >();
      const expected = [2n, yield* Eth.blockNumber(), yield* Eth.getBalance(alice!)] as const;
      const counting = Counting.make();
      yield* Effect.gen(function* () {
        // the first group of a node also asks what it has to know of it
        assert.deepStrictEqual(yield* read, expected);
        const asked = counting.requests.length;
        assert.deepStrictEqual(yield* read, expected);
        assert.deepStrictEqual(
          counting.requests.slice(asked).map(({ method }) => method),
          ["eth_call"],
        );
      }).pipe(counting.provide);
      assert.deepStrictEqual(
        callsOf(counting)
          .slice(-1)
          .map(({ block, calls }) => [block, calls]),
        [["latest", [address, MULTICALL3, MULTICALL3]]],
      );
    }),
  );

  it.effect("gives the bytes a raw entry returned, beside what a function returns", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
      const data = encodeFunctionData({
        abi: CompiledToken.abi,
        functionName: "balanceOf",
        args: [holders[2]!],
      });
      const three = encodeFunctionResult({
        abi: CompiledToken.abi,
        functionName: "balanceOf",
        result: 3n,
      });
      const counting = Counting.make();
      const [raw, supply] = yield* Call.all([
        { to: address, data },
        { to: address, data: Token.totalSupply() },
      ]).pipe(counting.provide);
      expectTypeOf(raw).toEqualTypeOf<Hex.Hex>();
      assert.deepStrictEqual([raw, supply], [three, 15n]);
      assert.deepStrictEqual(
        callsOf(counting).map(({ calls }) => calls),
        [[address, address]],
      );
      const { bytes } = yield* Call.all({ bytes: { to: address, data } });
      assert.strictEqual(bytes, three);
    }),
  );

  it.effect("reads the state of the chain inside the call that reads the rest", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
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
        supply: Token(address).totalSupply(),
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
      assert.isAbove(Number(expected.fee), 0);
      const together = Counting.make();
      yield* Effect.gen(function* () {
        // the first group of a node also asks what it has to know of it
        assert.deepStrictEqual(yield* Call.all(state), expected);
        const asked = together.requests.length;
        assert.deepStrictEqual(yield* Call.all(state), expected);
        // from then on, every value is in the one eth_call that reads the token, at "latest"
        assert.deepStrictEqual(
          together.requests.slice(asked).map(({ method }) => method),
          ["eth_call"],
        );
      }).pipe(together.provide);
      const [group] = callsOf(together).slice(-1);
      assert.deepStrictEqual(
        [group?.block, group?.calls],
        [
          "latest",
          // the number, the time, the chain id, the base fee, the gas limit and the balance, the
          // hash from the contract that holds the last blocks and from blockhash, then the token
          [...Array<string>(6).fill(MULTICALL3), HISTORY, MULTICALL3, address],
        ],
      );
      // the call offers a fee, so that the node runs it with the base fee of the block
      assert.deepStrictEqual(
        [group?.fee, group?.funded],
        ["0xffffffffffffffff", ["0x0000000000000000000000000000000000000000"]],
      );
      // each one alone is the plain method, with the same answer
      const alone = Counting.make();
      const reads: ReadonlyArray<Call.Read<unknown, unknown>> = Object.values(state);
      const each = Effect.forEach(reads, (call) => call);
      assert.deepStrictEqual(yield* each.pipe(alone.provide), Object.values(expected));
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

  it.effect("reads the hash of a block a contract no longer sees, in the same call", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
      yield* Chain.mine(300);
      const head = (yield* Eth.getBlockByNumber("latest", false))!;
      const old = (yield* Eth.getBlockByNumber(3n, false))!;
      const read = Call.all([
        Call.blockHash(3n),
        Call.blockHash(head.number! - 1n),
        Call.blockNumber,
        { to: address, data: Token.totalSupply() },
      ]);
      const counting = Counting.make();
      yield* Effect.gen(function* () {
        yield* read;
        const asked = counting.requests.length;
        // blockhash holds the last 256 blocks: the contract of EIP-2935 holds the block 3
        assert.deepStrictEqual(yield* read, [old.hash!, head.parentHash, head.number!, 15n]);
        assert.deepStrictEqual(
          counting.requests.slice(asked).map(({ method }) => method),
          ["eth_call"],
        );
      }).pipe(counting.provide);
    }),
  );

  it.effect("reads the state of the chain as a contract sees it under an override", () =>
    Effect.gen(function* () {
      const [alice] = yield* Eth.accounts();
      const stateOverride = { [alice!]: { balance: 123n } };
      // the getter needs Multicall3: without it nothing comes back
      const without = yield* Effect.flip(
        Call.balance(alice!).pipe(Call.stateOverride(stateOverride)),
      );
      assert.strictEqual(
        without.message,
        `getEthBalance: it returned no data: there may be no contract at ${MULTICALL3}`,
      );
      yield* deployed();
      const head = (yield* Eth.getBlockByNumber("latest", false))!;
      const counting = Counting.make();
      const [ether, number, fee, real] = yield* Effect.all([
        Call.balance(alice!).pipe(Call.stateOverride(stateOverride)),
        Call.blockNumber.pipe(Call.stateOverride(stateOverride)),
        Call.baseFee.pipe(Call.stateOverride(stateOverride)),
        Call.balance(alice!),
      ]).pipe(counting.provide);
      // the balance the override says, and the number and the base fee of the block
      assert.deepStrictEqual([ether, number], [123n, head.number!]);
      // the base fee the header has, not the zero of a call that offers nothing
      assert.strictEqual(fee, head.baseFeePerGas);
      assert.notStrictEqual(head.baseFeePerGas, 0n);
      assert.strictEqual(real, yield* Eth.getBalance(alice!));
      // each read under the override is an eth_call that carries it
      const carried = counting.requests.filter(({ method, params }) => {
        const [, , override] = params as ReadonlyArray<{ [address: string]: unknown } | undefined>;
        // the override is keyed by the address in EIP-55, as every address is written
        return method === "eth_call" && override?.[Address.checksum(alice!)] !== undefined;
      });
      assert.lengthOf(carried, 3);
      assert.strictEqual(counting.count("eth_getBalance"), 1);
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
      const counting = Counting.make();
      // a block is mined after every request: a piece at "latest" would read a later one
      const mining = Effect.updateService(Transport.Transport, (inner) =>
        Transport.Transport.of({
          request: (method, params) =>
            Effect.tap(inner.request(method, params), () => inner.request("anvil_mine", ["0x1"])),
        }),
      );
      const [number, supply, time, ...balances] = yield* Call.all([
        Call.blockNumber,
        { to: address, data: Token.totalSupply() },
        Call.timestamp,
        { to: address, data: Token.balanceOf(holders[0]!) },
        { to: address, data: Token.balanceOf(holders[1]!) },
      ]).pipe(counting.provide, mining, Effect.provide(Call.batching({ maxCalls: 2 })));
      const block = (yield* Eth.getBlockByNumber(number, false))!;
      assert.deepStrictEqual([supply, time, balances], [15n, block.timestamp, [1n, 2n]]);
      assert.isAbove(Number(yield* Eth.blockNumber()), Number(number));
      // the number of the block is asked once, and every piece runs at that number: two
      // aggregates of two calls, and the fifth call as the request it is alone
      assert.strictEqual(counting.count("eth_blockNumber"), 1);
      assert.sameDeepMembers(
        callsOf(counting)
          .filter(({ to }) => to !== ARBSYS)
          .map(({ block, calls }) => [block, calls?.length]),
        [
          [hex(number), 2],
          [hex(number), 2],
          [hex(number), undefined],
        ],
      );
    }),
  );

  it.effect("reads at the block of its options, and of Call.block piped around it", () =>
    Effect.gen(function* () {
      yield* deployed();
      const token = yield* deploy(CompiledToken);
      const minted = yield* send({ to: token, data: Token.mint(holders[0]!, 10n) });
      yield* send({ to: token, data: Token.mint(holders[0]!, 5n) });
      const calls = [
        { to: token, data: Token.balanceOf(holders[0]!) },
        Call.blockNumber,
        { to: token, data: Token.totalSupply() },
      ] as const;
      const then = [10n, minted.blockNumber, 10n] as const;
      assert.deepStrictEqual(yield* Call.all(calls, { block: minted.blockNumber }), then);
      assert.deepStrictEqual(yield* Call.all(calls).pipe(Call.block(minted.blockNumber)), then);
      assert.deepStrictEqual(yield* Call.all(calls), [15n, minted.blockNumber + 1n, 15n]);
    }),
  );

  it.effect("sends each call alone when the options keep it out of a group", () =>
    Effect.gen(function* () {
      yield* deployed();
      const probe = yield* deploy(CompiledProbe);
      const [alice] = yield* Eth.accounts();
      const counting = Counting.make();
      const [who, value] = yield* Call.all(
        [
          { to: probe, data: Probe.who() },
          { to: probe, data: Probe.value() },
        ],
        { from: alice! },
      ).pipe(counting.provide);
      assert.deepStrictEqual(who, { sender: alice!, origin: alice! });
      assert.strictEqual(value, 0n);
      assert.deepStrictEqual(
        callsOf(counting).map(({ calls }) => calls),
        [undefined, undefined],
      );
    }),
  );

  it.effect("is one request per call on Call.direct", () =>
    Effect.gen(function* () {
      yield* deployed();
      const address = yield* funded;
      const supply = Token(address).totalSupply();
      const counting = Counting.make();
      const read = Effect.all(
        [
          Call.all([supply, { to: address, data: Token.balanceOf(holders[0]!) }]),
          Effect.all([supply, Token(address).balanceOf(holders[1]!)], { concurrency: "unbounded" }),
        ],
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual(yield* read.pipe(counting.provide, Effect.provide(Call.direct)), [
        [15n, 1n],
        [15n, 2n],
      ]);
      // the supply is read twice at once: the second waits for the first, on any reader
      assert.deepStrictEqual(
        callsOf(counting).map(({ calls }) => calls),
        [undefined, undefined, undefined],
      );
    }),
  );
});
