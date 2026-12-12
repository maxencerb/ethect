import { afterAll, assert, describe, layer } from "@effect/vitest";
import { Effect, Layer, Result } from "effect";
import { type Address, Call } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Http, httpUrl, Node, read, report, summary } from "./harness.ts";

// What anvil cannot show of batched reads: Multicall3 as it is deployed on a real chain, and
// what a real client says of a block inside an eth_call. Read-only, and a few dozen calls.

if (httpUrl !== undefined) afterAll(() => console.log(summary()));

const [withHashes] = Eth.getBlockByNumber.variants;

const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11" as Address.Address;

/** Every value of the chain that depends on the block a call runs at, and one that does not. */
const state = Call.all({
  number: Call.blockNumber,
  time: Call.timestamp,
  limit: Call.gasLimit,
  fee: Call.baseFee,
  chain: Call.chainId,
  ether: Call.balance(MULTICALL3),
});

describe.skipIf(httpUrl === undefined)("batched reads on a real node", () => {
  layer(Layer.provideMerge(Node.layer, Http(httpUrl ?? "")), { excludeTestServices: true })(
    "over HTTP",
    (it) => {
      it.effect(
        "reads the values of the chain inside one call, as the header of its block says them",
        () =>
          Effect.gen(function* () {
            const { chainId } = yield* Node;
            const head = yield* read(Eth.blockNumber)();
            // the first group of a node also asks what it has to know of it: the second is counted
            yield* Effect.result(state);
            const before = report.calls.length;
            const seen = yield* Effect.result(state);
            const sent = report.calls.slice(before);
            const after = yield* read(Eth.blockNumber)();
            if (Result.isFailure(seen)) {
              // a chain without a base fee: the read reverts, in a group as alone
              assert.strictEqual(seen.failure._tag, "RevertUnknown");
              const alone = yield* Effect.flip(Call.read(Call.baseFee));
              assert.strictEqual(alone._tag, "RevertUnknown");
              report.notes.add(
                "no base fee on this chain: Call.baseFee reverts, in a group and alone",
              );
              return;
            }
            const { number, time, limit, fee, chain, ether } = seen.success;
            // the number is of a block the node had between the two questions
            assert.isTrue(head <= number && number <= after, `${head} <= ${number} <= ${after}`);
            // and the block the node gives that number is the one the call ran at
            const header = (yield* read(withHashes)(number, false))!;
            assert.deepStrictEqual(
              { time, limit, fee, chain, ether },
              {
                time: header.timestamp,
                limit: header.gasLimit,
                fee: header.baseFeePerGas,
                chain: chainId,
                ether: yield* read(Eth.getBalance)(MULTICALL3, number),
              },
            );
            // one request, where a call can be paid for inside. Elsewhere the header is read first
            const paid = sent.length === 1;
            assert.deepStrictEqual(
              sent,
              paid ? ["eth_call"] : ["eth_getBlockByNumber", "eth_call"],
            );
            report.notes.add(
              paid
                ? "the base fee was read inside the call, which offered a fee"
                : "the base fee is the node's here: the header first, then the group at its hash",
            );
          }),
      );

      it.effect("gives the block number the node gives, also under an override", () =>
        Effect.gen(function* () {
          const head = yield* read(Eth.blockNumber)();
          // an override that changes nothing a block number depends on
          const under = yield* Effect.result(
            Call.read(Call.blockNumber, { stateOverride: { [MULTICALL3]: { balance: 1n } } }),
          );
          const after = yield* read(Eth.blockNumber)();
          if (Result.isFailure(under)) {
            report.notes.add(`a read with a state override is refused: ${under.failure.message}`);
            return;
          }
          const number = under.success;
          // on ArbOS, Multicall3 would have said the number of an L1 block: ArbSys is asked
          assert.isTrue(head <= number && number <= after, `${head} <= ${number} <= ${after}`);
        }),
      );

      it.effect(
        "reads the hash of a block inside the call, and asks the node for one out of reach",
        () =>
          Effect.gen(function* () {
            const { block } = yield* Node;
            const number = block.number!;
            const old = (yield* read(withHashes)(number - 300n, false))!;
            const before = report.calls.length;
            const [parent, far, own] = yield* Call.all(
              [Call.blockHash(number - 1n), Call.blockHash(number - 300n), Call.blockNumber],
              { block: number },
            );
            const sent = report.calls.slice(before).filter((method) => method !== "eth_chainId");
            assert.deepStrictEqual([parent, far, own], [block.parentHash, old.hash!, number]);
            // the question to ArbSys leaves beside the first group, and its eth_call counts here too
            const calls = sent.filter((method) => method === "eth_call").length;
            const asked = sent.filter((method) => method === "eth_getBlockByNumber").length;
            report.notes.add(
              asked === 0
                ? "a hash 300 blocks back was read inside the call"
                : "a hash 300 blocks back is out of reach of a contract here: the node was asked",
            );
            assert.isAtMost(calls, 3);
            assert.isAtMost(asked, 1);
          }),
      );
    },
  );
});
