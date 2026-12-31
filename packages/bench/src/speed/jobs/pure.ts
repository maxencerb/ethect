/** What asks no node: calldata, results, logs, signatures. */
import { Abi, Address, Fn, Signature, Signer, SignOnly } from "@ethect/core";
import { Effect, ManagedRuntime, Redacted } from "effect";
import * as Ethers from "ethers";
import * as Ox from "ox";
import * as Viem from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { address, type Job, text, times, word } from "./job.ts";

/** The first key of anvil: public, worthless. */
const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const run = Effect.runSync;

// ---------- the same definitions, as each library parses them

const signatures = [
  "struct Position { address owner; uint256 amount; int24 tick; bool active; bytes32 id; }",
  "function transfer(address to, uint256 value) returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
  "function positions() view returns (Position[])",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
] as const;
const position =
  "tuple(address owner, uint256 amount, int24 tick, bool active, bytes32 id)[] positions";

const Token = Abi.parse(signatures);
const Position = Abi.struct({
  owner: Abi.address,
  amount: Abi.uint256,
  tick: Abi.int24,
  active: Abi.bool,
  id: Abi.bytes32,
});
const viemAbi = Viem.parseAbi(signatures);
const oxAbi = Ox.Abi.from(signatures);
const ox = {
  transfer: Ox.AbiFunction.fromAbi(oxAbi, "transfer"),
  positions: Ox.AbiFunction.fromAbi(oxAbi, "positions"),
};
const ethers = new Ethers.Interface([
  signatures[1],
  signatures[2],
  `function positions() view returns (${position})`,
  signatures[4],
]);

let parsed = 0;
/**
 * The five signatures under names that no library has parsed yet: a program parses a contract once, and
 * viem and ox keep what they parsed.
 */
const unseen = (): ReadonlyArray<string> => {
  const n = parsed++;
  return [
    `struct Position${n} { address owner${n}; uint256 amount${n}; int24 tick${n}; bool active${n}; bytes32 id${n}; }`,
    `function transfer${n}(address to${n}, uint256 value${n}) returns (bool)`,
    `function balanceOf${n}(address owner${n}) view returns (uint256)`,
    `function positions${n}() view returns (Position${n}[])`,
    `event Transfer${n}(address indexed from${n}, address indexed to${n}, uint256 value${n})`,
  ];
};

// ---------- values

const to = Address.makeUnsafe(address(1));
const value = 123_456_789n;
const positions = Array.from({ length: 100 }, (_, index) => ({
  owner: address(index),
  amount: BigInt(word(index)),
  tick: ((index * 7919) % 887_272) - 443_636,
  active: index % 2 === 0,
  id: word(index),
}));
const encoded = Viem.encodeFunctionResult({
  abi: viemAbi,
  functionName: "positions",
  result: positions,
});
const amount = Viem.encodeAbiParameters([{ type: "uint256" }], [value]);

/** The positions as text, whichever way a library gives them. */
const positionsOf = (list: ReadonlyArray<any>) =>
  list
    .map((it) =>
      [String(it.owner).toLowerCase(), it.amount, Number(it.tick), it.active, it.id].join(),
    )
    .join(";");

// ---------- an order to sign

const order = {
  domain: {
    name: "Exchange",
    version: "1",
    chainId: 1,
    verifyingContract: address(2),
  },
  types: {
    Asset: [
      { name: "token", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    Order: [
      { name: "maker", type: "address" },
      { name: "offer", type: "Asset[]" },
      { name: "ask", type: "Asset[]" },
      { name: "deadline", type: "uint256" },
      { name: "salt", type: "bytes32" },
    ],
  },
  primaryType: "Order",
  message: {
    maker: address(3),
    offer: [
      { token: address(4), amount: 1_000n },
      { token: address(5), amount: 2_000n },
    ],
    ask: [{ token: address(6), amount: 3_000n }],
    deadline: 1_900_000_000n,
    salt: word(7),
  },
} as const;

const MESSAGE = "Sign in to Example";
const signer = ManagedRuntime.make(SignOnly.privateKey(Redacted.make(KEY)));
const account = privateKeyToAccount(KEY);
const wallet = new Ethers.Wallet(KEY);
const signature = await account.signMessage({ message: MESSAGE });
const oxPayload = () => Ox.PersonalMessage.getSignPayload(Ox.Hex.fromString(MESSAGE));
await signer.runPromise(Effect.void);

export const pure: Readonly<Record<string, Job>> = {
  "parse-abi": {
    title: "parse a contract of five signatures",
    contenders: {
      ethect: () => Abi.parse(unseen()),
      viem: () => Viem.parseAbi(unseen()),
      ethers: () => {
        const [, transfer, balanceOf, , event] = unseen();
        const positions = `function positions() view returns (${position})`;
        return new Ethers.Interface([transfer!, balanceOf!, positions, event!]);
      },
      ox: () => Ox.Abi.from(unseen()),
    },
    same: () => "",
  },
  "encode-call": {
    title: "encode a token transfer",
    per: 100,
    contenders: {
      ethect: times(100, () => run(Fn.encodeCall(Token.transfer(to, value)))),
      viem: times(100, () =>
        Viem.encodeFunctionData({ abi: viemAbi, functionName: "transfer", args: [to, value] }),
      ),
      ethers: times(100, () => ethers.encodeFunctionData("transfer", [to, value])),
      ox: times(100, () => Ox.AbiFunction.encodeData(ox.transfer, [to, value])),
    },
    same: text,
  },
  "decode-amount": {
    title: "decode a balance",
    per: 100,
    contenders: {
      ethect: times(100, () => run(Fn.decodeOutput(Token.balanceOf, amount))),
      viem: times(100, () =>
        Viem.decodeFunctionResult({ abi: viemAbi, functionName: "balanceOf", data: amount }),
      ),
      ethers: times(100, () => ethers.decodeFunctionResult("balanceOf", amount)[0]),
      ox: times(100, () => Ox.AbiFunction.decodeResult(oxAbi[1], amount)),
    },
    same: text,
  },
  "encode-structs": {
    title: "encode 100 structs of five fields",
    contenders: {
      ethect: () => run(Abi.encode([Abi.array(Position)], [positions as never])),
      viem: () => Viem.encodeAbiParameters(ox.positions.outputs, [positions]),
      ethers: () => Ethers.AbiCoder.defaultAbiCoder().encode([position], [positions]),
      ox: () => Ox.AbiParameters.encode(ox.positions.outputs, [positions]),
    },
    same: text,
  },
  "decode-structs": {
    title: "decode 100 structs of five fields",
    contenders: {
      ethect: () => run(Fn.decodeOutput(Token.positions, encoded)),
      viem: () =>
        Viem.decodeFunctionResult({ abi: viemAbi, functionName: "positions", data: encoded }),
      ethers: () => ethers.decodeFunctionResult("positions", encoded)[0],
      ox: () => Ox.AbiFunction.decodeResult(ox.positions, encoded),
    },
    same: positionsOf,
  },
  "hash-typed-data": {
    title: "hash an order (EIP-712)",
    contenders: {
      ethect: () => run(Signature.hashTypedData(order)),
      viem: () => Viem.hashTypedData(order),
      ethers: () =>
        Ethers.TypedDataEncoder.hash(
          order.domain,
          order.types as unknown as Record<string, Array<Ethers.TypedDataField>>,
          order.message,
        ),
      ox: () => Ox.TypedData.getSignPayload(order),
    },
    same: text,
  },
  "sign-message": {
    title: "sign a message with a key",
    contenders: {
      ethect: () => signer.runPromise(Signer.signMessage(MESSAGE)),
      viem: () => account.signMessage({ message: MESSAGE }),
      ethers: () => wallet.signMessage(MESSAGE),
      ox: () => Ox.Signature.toHex(Ox.Secp256k1.sign({ payload: oxPayload(), privateKey: KEY })),
    },
    same: text,
  },
  recover: {
    title: "recover who signed a message",
    contenders: {
      ethect: () => run(Signature.recoverMessage(MESSAGE, signature)),
      viem: () => Viem.recoverMessageAddress({ message: MESSAGE, signature }),
      ethers: () => Ethers.verifyMessage(MESSAGE, signature),
      ox: () =>
        Ox.Secp256k1.recoverAddress({
          payload: oxPayload(),
          signature: Ox.Signature.fromHex(signature),
        }),
    },
    same: (found: string) => found.toLowerCase(),
  },
};
