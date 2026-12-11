/**
 * The ABI scenarios of the speed suite, each defined once for ethect, viem and
 * ox: the same types, the same values, the same bytes.
 */
import { Abi, Err, Erc20, Ev, Fn } from "@ethect/core";
import { AbiError as OxAbiError, AbiEvent as OxAbiEvent, AbiFunction as OxAbiFunction } from "ox";
import {
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  encodeFunctionResult,
  erc20Abi,
  type Hex,
} from "viem";
import { address, addresses, amount, bytes, text, word } from "./data.ts";

const hexOf = (b: Uint8Array): Hex => `0x${Buffer.from(b).toString("hex")}`;

// ------------------------------------------------------------ (uint256,address)

export const pair = {
  ethect: [Abi.uint256, Abi.address] as const,
  viem: [{ type: "uint256" }, { type: "address" }] as const,
  values: [amount(1), address(1)] as const,
};
export const pairData = encodeAbiParameters(pair.viem, pair.values);

// ------------------------------------------------------------ ERC-20

export const erc20 = {
  transfer: {
    ox: OxAbiFunction.from("function transfer(address to, uint256 value) returns (bool)"),
    viemItem: erc20Abi.filter((item) => item.type === "function" && item.name === "transfer"),
    args: [address(2), amount(2)] as const,
  },
  balanceOf: {
    ox: OxAbiFunction.from("function balanceOf(address owner) view returns (uint256)"),
    data: encodeAbiParameters([{ type: "uint256" }], [amount(3)]),
  },
};
export { erc20Abi, Erc20 };

// ------------------------------------------------------------ a dynamic array of structs

export const Position = Abi.struct({
  owner: Abi.address,
  amount: Abi.uint256,
  tick: Abi.int24,
  active: Abi.bool,
  id: Abi.bytes32,
});
export const positionComponents = [
  { name: "owner", type: "address" },
  { name: "amount", type: "uint256" },
  { name: "tick", type: "int24" },
  { name: "active", type: "bool" },
  { name: "id", type: "bytes32" },
] as const;
export const positionsFn = {
  ethect: Fn.view()("positions", { inputs: [], output: Abi.array(Position) }),
  viem: [
    {
      type: "function",
      name: "positions",
      inputs: [],
      outputs: [{ name: "", type: "tuple[]", components: positionComponents }],
      stateMutability: "view",
    },
  ] as const,
};
export const positionsOx = OxAbiFunction.from(positionsFn.viem[0]);
export const positions = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    owner: address(index, 5),
    amount: amount(index, 6),
    tick: ((index * 7919) % 887272) - 443636,
    active: index % 2 === 0,
    id: word(index, 7),
  }));
export const positionsData = (count: number): Hex =>
  encodeFunctionResult({
    abi: positionsFn.viem,
    functionName: "positions",
    result: positions(count),
  });

// ------------------------------------------------------------ nested dynamic types

export const Leg = Abi.struct({ token: Abi.address, amount: Abi.uint256, payload: Abi.bytes });
export const Order = Abi.struct({
  maker: Abi.address,
  data: Abi.bytes,
  memo: Abi.string,
  legs: Abi.array(Leg),
  amounts: Abi.array(Abi.uint256),
});
const legComponents = [
  { name: "token", type: "address" },
  { name: "amount", type: "uint256" },
  { name: "payload", type: "bytes" },
] as const;
export const orderParameter = {
  name: "order",
  type: "tuple",
  components: [
    { name: "maker", type: "address" },
    { name: "data", type: "bytes" },
    { name: "memo", type: "string" },
    { name: "legs", type: "tuple[]", components: legComponents },
    { name: "amounts", type: "uint256[]" },
  ],
} as const;
export const submitFn = {
  ethect: Fn.nonpayable()("submit", { inputs: [Order], output: Order }),
  viem: [
    {
      type: "function",
      name: "submit",
      inputs: [orderParameter],
      outputs: [orderParameter],
      stateMutability: "nonpayable",
    },
  ] as const,
};
export const submitOx = OxAbiFunction.from(submitFn.viem[0]);
export const order = {
  maker: address(9),
  data: hexOf(bytes(100, 9)),
  memo: text(40),
  legs: Array.from({ length: 10 }, (_, index) => ({
    token: address(index, 10),
    amount: amount(index, 10),
    payload: hexOf(bytes(36, 10 + index)),
  })),
  amounts: Array.from({ length: 10 }, (_, index) => amount(index, 11)),
};
export const orderData = encodeAbiParameters([orderParameter], [order]);

// ------------------------------------------------------------ events

export const Swap = Ev.make("Swap", {
  sender: Abi.indexed(Abi.address),
  recipient: Abi.indexed(Abi.address),
  amount0: Abi.int256,
  amount1: Abi.int256,
  sqrtPriceX96: Abi.uint160,
  liquidity: Abi.uint128,
  tick: Abi.int24,
});
export const swapEvent = {
  type: "event",
  name: "Swap",
  inputs: [
    { name: "sender", type: "address", indexed: true },
    { name: "recipient", type: "address", indexed: true },
    { name: "amount0", type: "int256", indexed: false },
    { name: "amount1", type: "int256", indexed: false },
    { name: "sqrtPriceX96", type: "uint160", indexed: false },
    { name: "liquidity", type: "uint128", indexed: false },
    { name: "tick", type: "int24", indexed: false },
  ],
} as const;
export const transferEvent = erc20Abi.find(
  (item) => item.type === "event" && item.name === "Transfer",
)!;
export const approvalEvent = erc20Abi.find(
  (item) => item.type === "event" && item.name === "Approval",
)!;
export const eventsAbi = [transferEvent, approvalEvent, swapEvent] as const;
export const ox = {
  Transfer: OxAbiEvent.from(transferEvent),
  Approval: OxAbiEvent.from(approvalEvent),
  Swap: OxAbiEvent.from(swapEvent),
};
export const ethectEvents = [Erc20.ev.Transfer, Erc20.ev.Approval, Swap] as const;

/** A log as a node sends it once decoded from JSON: what `Ev.decode` and viem's `parseEventLogs` take. */
export interface Log {
  readonly address: `0x${string}`;
  readonly topics: ReadonlyArray<Hex>;
  readonly data: Hex;
  readonly blockHash: Hex;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
  readonly transactionIndex: number;
  readonly logIndex: number;
  readonly removed: boolean;
}

const place = (index: number) => ({
  blockHash: word(Math.floor(index / 100), 20),
  blockNumber: 20_000_000n + BigInt(Math.floor(index / 100)),
  transactionHash: word(index, 21),
  transactionIndex: index % 100,
  logIndex: index % 300,
  removed: false,
});

const tokens = addresses(16, 30);
const holders = addresses(512, 31);

export const transferLog = (index: number): Log => ({
  address: tokens[index % tokens.length]!,
  topics: encodeEventTopics({
    abi: [transferEvent],
    args: { from: holders[index % 512]!, to: holders[(index * 7) % 512]! },
  }) as ReadonlyArray<Hex>,
  data: encodeAbiParameters([{ type: "uint256" }], [amount(index, 32)]),
  ...place(index),
});
export const approvalLog = (index: number): Log => ({
  address: tokens[index % tokens.length]!,
  topics: encodeEventTopics({
    abi: [approvalEvent],
    args: { owner: holders[index % 512]!, spender: holders[(index * 3) % 512]! },
  }) as ReadonlyArray<Hex>,
  data: encodeAbiParameters([{ type: "uint256" }], [amount(index, 33)]),
  ...place(index),
});
export const swapLog = (index: number): Log => ({
  address: tokens[index % tokens.length]!,
  topics: encodeEventTopics({
    abi: [swapEvent],
    args: { sender: holders[index % 512]!, recipient: holders[(index * 5) % 512]! },
  }) as ReadonlyArray<Hex>,
  data: encodeAbiParameters(swapEvent.inputs.slice(2), [
    amount(index, 34) - 2n ** 127n,
    2n ** 120n - amount(index, 35),
    amount(index, 36) >> 32n,
    amount(index, 37) >> 8n,
    ((index * 104729) % 887272) - 443636,
  ]),
  ...place(index),
});
/** `count` logs: 60% transfers, 20% approvals, 20% swaps, interleaved. */
export const mixedLogs = (count: number): ReadonlyArray<Log> =>
  Array.from({ length: count }, (_, index) =>
    index % 5 === 3 ? approvalLog(index) : index % 5 === 4 ? swapLog(index) : transferLog(index),
  );

// ------------------------------------------------------------ errors

export const InsufficientBalance = Err.make("InsufficientBalance", {
  account: Abi.address,
  balance: Abi.uint256,
  needed: Abi.uint256,
});
export const insufficientBalanceItem = {
  type: "error",
  name: "InsufficientBalance",
  inputs: [
    { name: "account", type: "address" },
    { name: "balance", type: "uint256" },
    { name: "needed", type: "uint256" },
  ],
} as const;
export const insufficientBalanceOx = OxAbiError.from(insufficientBalanceItem);
export const customErrorData = encodeErrorResult({
  abi: [insufficientBalanceItem],
  errorName: "InsufficientBalance",
  args: [address(40), amount(40), amount(41)],
});
export const reasonData = encodeErrorResult({
  abi: [{ type: "error", name: "Error", inputs: [{ name: "message", type: "string" }] }],
  errorName: "Error",
  args: ["ERC20: transfer amount exceeds balance"],
});
