import { afterAll, assert, describe, layer } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { type Address, Call } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Http, httpUrl, Node, read, report, summary } from "./harness.ts";

// What anvil cannot show of batched reads: Multicall3 as it is deployed on a real chain, and
// what a real client says of a block inside an eth_call. Read-only, and a handful of calls.

if (httpUrl !== undefined) afterAll(() => console.log(summary()));

const [withHashes] = Eth.getBlockByNumber.variants;

const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11" as Address.Address;

describe.skipIf(httpUrl === undefined)("batched reads on a real node", () => {
  layer(Layer.provideMerge(Node.layer, Http(httpUrl ?? "")), { excludeTestServices: true })(
    "over HTTP",
    (it) => {
      it.effect("reads the state of a block as one eth_call, and says what its header says", () =>
        Effect.gen(function* () {
          const { block, chainId } = yield* Node;
          const number = block.number!;
          if ((yield* read(Eth.getCode)(MULTICALL3, number)) === "0x") {
            report.notes.add(
              "Multicall3 is not deployed on this chain: it was placed, or not used",
            );
          }
          const before = report.calls.length;
          const state = yield* Call.all(
            {
              time: Call.timestamp,
              chain: Call.chainId,
              limit: Call.gasLimit,
              ether: Call.balance(MULTICALL3),
              number: Call.blockNumber,
              fee: Call.baseFee,
            },
            { block: number },
          );
          const sent = report.calls.slice(before);
          assert.deepStrictEqual(state, {
            time: block.timestamp,
            chain: chainId,
            limit: block.gasLimit,
            ether: yield* read(Eth.getBalance)(MULTICALL3, number),
            number,
            // the header's, where a contract inside an eth_call would see zero
            fee: block.baseFeePerGas!,
          });
          // the four that a contract sees as the node says them are one request
          assert.sameMembers(sent, ["eth_call", "eth_getBlockByNumber"]);
        }),
      );

      it.effect("gives the reads of a group the block the node numbers, at the head", () =>
        Effect.gen(function* () {
          const before = report.calls.length;
          const [number, time, limit] = yield* Call.all([
            Call.blockNumber,
            Call.timestamp,
            Call.gasLimit,
          ]);
          // the block of that number is the one the two others were read at
          const header = yield* read(withHashes)(number, false);
          assert.deepStrictEqual([header?.timestamp, header?.gasLimit], [time, limit]);
          assert.deepStrictEqual(report.calls.slice(before), [
            "eth_blockNumber",
            "eth_call",
            "eth_getBlockByNumber",
          ]);
        }),
      );
    },
  );
});
