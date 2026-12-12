import { Abi, type Address, Fn } from "../../src/index.ts";
import * as FakeNode from "./fakeNode.ts";

/** A contract of the scripted node. */
export const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

/** A function of the scripted node: it returns its argument. */
export const echo = Fn.view<[value: bigint]>()("echo", {
  inputs: [Abi.uint256],
  output: Abi.uint256,
});

/** A read of the number of the block a call runs at. */
export const height = {
  to: FakeNode.HEIGHT,
  data: Fn.view()("height", { inputs: [], output: Abi.uint256 })(),
};

/** `count` reads, all different: the first returns 0, the next 1, and so on. */
export const reads = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ to: TOKEN, data: echo(BigInt(index)) }));

/** What they return. */
export const upTo = (count: number) => Array.from({ length: count }, (_, index) => BigInt(index));
