/**
 * Contracts from signatures and from a JSON ABI, in a program that emits its declarations.
 *
 * It imports `Abi`, `Call`, `Fn` and `Tx`, and no other module of the library. Everything it exports
 * is typed by modules it does not import: a function, its data, an address, an event, an error,
 * the contract at an address, and the contract itself, a record of its definitions. And no type that computed a contract is
 * left in what it exports: a parsed contract is written as its functions, events and errors.
 */
import { Abi, Call, Ev, Fn, Tx } from "@ethect/core";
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

// a JSON ABI held in a constant, typed by its own name
const wethLike = [
  { type: "function", name: "deposit", inputs: [], outputs: [], stateMutability: "payable" },
] as const;

// an ABI that is only known when the program runs
declare const loaded: ReadonlyArray<unknown>;
export const Loose = Abi.fromJson(loaded);

// an anonymous event: it has no topic
export const Notes = Abi.parse([
  "event LogNote(bytes4 indexed sig, address indexed usr, bytes data) anonymous",
]);
export const Note = Notes.LogNote;
export class LogNote extends Ev.make(
  "LogNote",
  { sig: Abi.indexed(Abi.bytes4), data: Abi.bytes },
  { anonymous: true },
) {}

// a name that a function, an event and an error share is none of theirs, and neither is `then`
export const Merged = Abi.fromJson([
  { type: "function", name: "f", inputs: [], outputs: [], stateMutability: "nonpayable" },
  { type: "function", name: "then", inputs: [], outputs: [], stateMutability: "view" },
  {
    type: "event",
    name: "Moved",
    inputs: [{ name: "amount", type: "uint256", indexed: false }],
    anonymous: false,
  },
  { type: "error", name: "Moved", inputs: [] },
] as const);
export const moved = Merged["event Moved(uint256)"];
export const movedError = Merged["error Moved()"];
export const then = Merged["function then()"];

// a function of your own that loads an ABI: its contract is named, as `Abi.FromJson`
export const load = <const Json extends ReadonlyArray<unknown>>(abi: Json) => Abi.fromJson(abi);
export const Loaded = load([
  {
    type: "function",
    name: "total",
    inputs: [],
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
  },
] as const);
export const named: Abi.FromJson<typeof wethLike> = Abi.fromJson(wethLike);

// --- used ---------------------------------------------------------------------------
// An address is what a call's `to` takes: no module is imported for its type.
declare const NFT: Call.Read["to"];
declare const user: typeof NFT;

// the data of each function, and the calls that put it at an address
export const owner = { to: NFT, data: Erc721.ownerOf(1n) };
export const sent = { to: NFT, data: Erc721.safeTransferFrom(user, user, 1n) };
export const sentWith = {
  to: NFT,
  data: Erc721["safeTransferFrom(address,address,uint256,bytes)"](user, user, 1n, "0x"),
};
export const overloaded = Erc721.safeTransferFrom;
export const filled = {
  to: NFT,
  data: Exchange.fill({ maker: user, amounts: [1n, 2n], legs: [] }, [[1n, true]]),
  value: 1n,
};
export const order = { to: NFT, data: Exchange.orderOf("0x") };
export const balance = { to: NFT, data: balanceOf(user) };
export const opened = { to: NFT, data: open({ owner: user, collateral: 1n }), value: 1n };

// an event and an error are classes
export const Transfer = Erc721.Transfer;
export const Filled = Exchange.Filled;
export const tooLate = new Exchange.TooLate({ deadline: 1n, arg1: 2 });
export const Paused = Exchange.Paused;

// a read is an effect: what it fails with and what it needs are named too
export const caught = Erc721(NFT)
  .ownerOf(1n)
  .pipe(Effect.catchTag("ERC721NonexistentToken", (failure) => Effect.succeed(failure.tokenId)));
export const pinned = Erc721(NFT).ownerOf(1n).pipe(Call.block("safe"));
export const program = Effect.gen(function* () {
  const { maker } = yield* Exchange(NFT).orderOf("0x");
  return { maker, call: Erc721(NFT).safeTransferFrom(maker, user, 1n) };
});
// a parsed contract at an address, and a call of it there
export const exchange = Exchange(NFT);
export const filling = Exchange(NFT)
  .fill({ maker: user, amounts: [1n, 2n], legs: [] }, [[1n, true]])
  .pipe(Tx.value(1n));

// what a loose contract gives, and how its definitions are told apart
export const anything = Loose["anything"];
export const anyData = Fn.isFn(anything) ? anything(1n) : undefined;
