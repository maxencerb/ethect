/** A mock provider's handlers are typed by the definitions they answer for. */
import { Address, Erc20 } from "@ethect/core";
import { type Block, type BlockId, Eth } from "@ethect/core/rpc";
import { MockProvider } from "@ethect/core/testing";
import { Effect } from "effect";
import { expectType, type Same } from "./assert.js";

declare const block: Block.Block;
declare const full: Block.Full;

export const handlers = [
  MockProvider.handler(Eth.getBalance, (address, at) => {
    expectType<Same<typeof address, Address.Address>>();
    expectType<Same<typeof at, BlockId.BlockId | undefined>>();
    return Effect.succeed(1n);
  }),
  // one handler for every variant of an overloaded method
  MockProvider.handler(Eth.getBlockByNumber, (_at, transactions) => {
    expectType<Same<typeof transactions, boolean>>();
    return Effect.succeed(transactions ? full : block);
  }),
  MockProvider.handler(Eth.getBlockByNumber.variants[0], () => Effect.succeed(null)),
  MockProvider.handler(Eth.chainId, () => Effect.fail({ code: 4900, message: "Disconnected" })),
  // @ts-expect-error the answer has to be the method's result
  MockProvider.handler(Eth.chainId, () => Effect.succeed("0x1")),
  MockProvider.read(Erc20.balanceOf, () => Effect.succeed(1n), { at: Address.zero }),
  MockProvider.read(Erc20.balanceOf, () => Effect.succeed(1n), { at: "any" }),
  // @ts-expect-error a read says which contract answers
  MockProvider.read(Erc20.balanceOf, () => Effect.succeed(1n)),
];
