import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Address, Call, Delegation, Tx } from "../../src/index.ts";
import { Eth, Txpool } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice, bob, carol } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";

/** Where Multicall3 is, on every chain that has it. */
const MULTICALL3 = Address.makeUnsafe("0xca11bde05977b3631167028862be2a173976ca11");
/** Another address, for a program that names its aggregator. */
const ELSEWHERE = Address.makeUnsafe("0xe1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1");

const methods = (counting: ReturnType<typeof Counting.make>) =>
  counting.requests.map((request) => request.method);

/** The hash of the block at a height. */
const hashAt = (number: bigint) =>
  Effect.map(Eth.getBlockByNumber(number, false), (block) => block!.hash);

anvil("AnvilNode.reorg", (it) => {
  it.effect("replaces the last blocks by others, at the same heights", () =>
    Effect.gen(function* () {
      yield* Chain.mine(3);
      const before = yield* Effect.forEach([1n, 2n, 3n], hashAt);
      yield* AnvilNode.reorg(2);
      assert.strictEqual(yield* Eth.blockNumber(), 3n);
      const after = yield* Effect.forEach([1n, 2n, 3n], hashAt);
      // the block that stayed, and the two that were replaced: empty ones, and still not the same
      assert.strictEqual(after[0], before[0]);
      assert.notStrictEqual(after[1], before[1]);
      assert.notStrictEqual(after[2], before[2]);
      assert.strictEqual((yield* Eth.getBlockByNumber(2n, false))!.parentHash, before[0]);
    }),
  );

  it.effect("takes back what the replaced blocks held: neither mined nor pending", () =>
    Effect.gen(function* () {
      const [, bob] = yield* Eth.accounts();
      const kept = yield* Chain.transfer;
      const lost = yield* Chain.transfer;
      assert.strictEqual(yield* Eth.getBalance(bob!, "latest"), 10n ** 22n + 2n);
      yield* AnvilNode.reorg(1);
      assert.isNull(yield* Eth.getTransactionReceipt(lost.transactionHash));
      assert.isNull(yield* Eth.getTransactionByHash(lost.transactionHash));
      assert.strictEqual((yield* Txpool.status()).pending, 0);
      assert.strictEqual(yield* Eth.getBalance(bob!, "latest"), 10n ** 22n + 1n);
      // the block before the reorg is as it was
      const still = yield* Eth.getTransactionReceipt(kept.transactionHash);
      assert.strictEqual(still?.blockHash, kept.blockHash);
    }),
  );

  it.effect("is four requests to anvil, in this order", () =>
    Effect.gen(function* () {
      yield* Chain.mine(2);
      const head = (yield* Eth.getBlockByNumber("latest", false))!;
      const counting = Counting.make();
      yield* AnvilNode.reorg(2).pipe(counting.provide);
      assert.deepStrictEqual(counting.requests, [
        { method: "eth_getBlockByNumber", params: ["latest", false] },
        { method: "anvil_rollback", params: ["0x2"] },
        // one second after the head: the same blocks would come back otherwise
        {
          method: "anvil_setNextBlockTimestamp",
          params: [`0x${(head.timestamp + 1n).toString(16)}`],
        },
        { method: "anvil_mine", params: ["0x2"] },
      ]);
    }),
  );

  it.effect("fails as the node does for more blocks than the chain has", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(AnvilNode.reorg(5));
      assert.strictEqual(error._tag, "RpcError");
    }),
  );
});

anvil("AnvilNode.placeMulticall3", (it) => {
  /** Two reads issued together, with what they sent. */
  const together = (token: Address.Address, holder: Address.Address) => {
    const counting = Counting.make();
    const reads = Call.all([
      { to: token, data: Token.balanceOf(holder) },
      { to: token, data: Token.totalSupply() },
    ]);
    return Effect.map(reads.pipe(counting.provide), (values) => ({ values, counting }));
  };

  it.effect("puts Multicall3 where every chain has it: merged reads are one plain eth_call", () =>
    Effect.gen(function* () {
      const [alice] = yield* Eth.accounts();
      const token = yield* deploy(CompiledToken);
      assert.strictEqual(yield* Eth.getCode(MULTICALL3, "latest"), "0x");
      yield* AnvilNode.placeMulticall3();
      assert.notStrictEqual(yield* Eth.getCode(MULTICALL3, "latest"), "0x");

      const { values, counting } = yield* together(token, alice!);
      assert.deepStrictEqual(values, [0n, 0n]);
      assert.deepStrictEqual(methods(counting), ["eth_call"]);
      // to Multicall3 itself, with no state override: as on a chain that has it
      const [request, , override] = counting.requests[0]!.params as ReadonlyArray<unknown>;
      assert.strictEqual((request as { readonly to: string }).to, Address.checksum(MULTICALL3));
      assert.isUndefined(override);
    }),
  );

  it.effect("without it, a fresh anvil answers nothing first: two requests, and an override", () =>
    Effect.gen(function* () {
      const [alice] = yield* Eth.accounts();
      const token = yield* deploy(CompiledToken);
      const { values, counting } = yield* together(token, alice!);
      assert.deepStrictEqual(values, [0n, 0n]);
      assert.deepStrictEqual(methods(counting), ["eth_call", "eth_call"]);
    }),
  );

  it.effect("is one request to anvil, and takes another address", () =>
    Effect.gen(function* () {
      const counting = Counting.make();
      yield* AnvilNode.placeMulticall3().pipe(counting.provide);
      yield* AnvilNode.placeMulticall3(ELSEWHERE).pipe(counting.provide);
      assert.deepStrictEqual(methods(counting), ["anvil_setCode", "anvil_setCode"]);
      assert.deepStrictEqual(
        counting.requests.map((request) => (request.params as ReadonlyArray<unknown>)[0]),
        [MULTICALL3, ELSEWHERE].map(Address.checksum),
      );
      assert.strictEqual(
        yield* Eth.getCode(ELSEWHERE, "latest"),
        yield* Eth.getCode(MULTICALL3, "latest"),
      );
    }),
  );
});

anvil("AnvilNode.placeDelegate", (it) => {
  it.effect("lets a key send several calls as one transaction on a fresh anvil", () =>
    Effect.gen(function* () {
      const calls = [
        { to: bob.address, value: 1n },
        { to: carol.address, value: 2n },
      ];
      const pay = Tx.send(calls, { batch: "atomic" }).pipe(
        Effect.provide(Alice.pipe(Delegation.batching(Delegation.simple7702))),
        quickly,
      );
      const refused = yield* Effect.flip(pay);
      assert.strictEqual(refused._tag === "TxUnsupported" && refused.reason._tag, "Atomic");

      const counting = Counting.make();
      yield* AnvilNode.placeDelegate(Delegation.simple7702).pipe(counting.provide);
      assert.deepStrictEqual(methods(counting), ["anvil_setCode"]);
      assert.lengthOf(yield* pay, 1);
      assert.strictEqual(yield* Eth.getBalance(carol.address, "latest"), 10n ** 22n + 2n);
    }),
  );

  it("takes the delegate whose code it has, and no other", () => {
    // @ts-expect-error the code of MetaMask's is not here
    void AnvilNode.placeDelegate(Delegation.metaMask);
    // @ts-expect-error nor that of any other contract
    void AnvilNode.placeDelegate(Delegation.erc7821(Delegation.simple7702.address));
  });
});
