/**
 * Contracts from signatures and from a JSON ABI, in a program that emits its declarations.
 *
 * It imports `Abi` and `Fn`, and no other module of the library. Everything it exports is typed
 * by modules it does not import: a function, a call, an address, an event, an error, and the
 * contract itself, which is a `Contract.Contract`. And no type that computed a contract is left
 * in what it exports: a parsed contract is written as its functions, its events and its errors.
 */
import { Abi, Fn } from "@ethect/core";
import { Effect } from "effect";

// --- declared ---------------------------------------------------------------------
// from signatures: structs, a tuple, an event with a hashed field, two errors
export const Exchange = Abi.parse([
  "struct Leg { uint8 kind; bytes data; }",
  "struct Order { address maker; uint256[2] amounts; Leg[] legs; }",
  "function fill(Order order, (uint256, bool)[] pairs) payable returns (bool filled, uint256 left)",
  "function orderOf(bytes32 id) view returns (Order)",
  "event Filled(address indexed maker, string indexed note, Order order)",
  "error TooLate(uint256 deadline, uint48)",
  "error Paused()",
]);

// from a JSON ABI: an overloaded name
const from = { name: "from", type: "address" } as const;
const to = { name: "to", type: "address" } as const;
const tokenId = { name: "tokenId", type: "uint256" } as const;
export const Erc721 = Abi.fromJson([
  {
    type: "function",
    name: "ownerOf",
    stateMutability: "view",
    inputs: [tokenId],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "safeTransferFrom",
    stateMutability: "nonpayable",
    inputs: [from, to, tokenId],
    outputs: [],
  },
  {
    type: "function",
    name: "safeTransferFrom",
    stateMutability: "nonpayable",
    inputs: [from, to, tokenId, { name: "data", type: "bytes" }],
    outputs: [],
  },
  {
    type: "event",
    name: "Transfer",
    inputs: [
      { ...from, indexed: true },
      { ...to, indexed: true },
      { ...tokenId, indexed: true },
    ],
  },
  { type: "error", name: "ERC721NonexistentToken", inputs: [tokenId] },
]);

// one function, alone and with its structs
export const balanceOf = Fn.parse("function balanceOf(address owner) view returns (uint256)");
export const open = Fn.parse("function open(Position position) payable returns (bytes32)", {
  structs: ["struct Position { address owner; uint128 collateral; }"],
});

// an ABI that is only known when the program runs
declare const loaded: ReadonlyArray<unknown>;
export const Loose = Abi.fromJson(loaded);

// --- used ---------------------------------------------------------------------------
// An address is what `at` takes: no module is imported for its type.
declare const NFT: Parameters<typeof Erc721.at>[0];
declare const user: typeof NFT;

// the functions at an address, and the calls they build
export const nft = Erc721.at(NFT);
export const exchange = Exchange.at(NFT);
export const owner = nft.ownerOf(1n);
export const sent = nft.safeTransferFrom(user, user, 1n);
export const sentWith = nft["safeTransferFrom(address,address,uint256,bytes)"](
  user,
  user,
  1n,
  "0x",
);
export const overloaded = Erc721.fn.safeTransferFrom;
export const filled = exchange.fill({ maker: user, amounts: [1n, 2n], legs: [] }, [[1n, true]], {
  value: 1n,
});
export const order = exchange.orderOf("0x");
export const balanceAt = balanceOf.at(NFT);
export const balance = balanceOf.at(NFT)(user);
export const opened = open.at(NFT)({ owner: user, collateral: 1n });

// an event and an error are classes
export const Transfer = Erc721.ev.Transfer;
export const Filled = Exchange.ev.Filled;
export const tooLate = new Exchange.err.TooLate({ deadline: 1n, arg1: 2 });
export const errors = Exchange.err;

// a read is an effect: what it fails with and what it needs are named too
export const caught = owner.pipe(
  Effect.catchTag("ERC721NonexistentToken", (failure) => Effect.succeed(failure.tokenId)),
);
export const program = Effect.gen(function* () {
  const { maker } = yield* exchange.orderOf("0x");
  return { maker, call: nft.safeTransferFrom(maker, user, 1n) };
});

// what a loose contract gives
export const anything = Loose.at(NFT)["anything"];
