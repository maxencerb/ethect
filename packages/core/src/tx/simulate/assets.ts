/**
 * What an account holds: named by the logs of the calls, read before them and after them, and
 * told apart into what changed and what nobody could read.
 *
 * | A log | What is read |
 * | --- | --- |
 * | `Transfer`, `Deposit` and `Withdrawal` of WETH9 | `balanceOf(account)` |
 * | `Transfer` of an ERC-721 | `ownerOf(id)`, and `balanceOf(account)`, which counts them |
 * | `TransferSingle`, `TransferBatch`, `Transfer` of an ERC-6909 | `balanceOf(account, id)` |
 */
import { Result } from "effect";
import { ether } from "../../contract/Ev.ts";
import { decodeOutput } from "../../contract/internal/function.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import { symbol } from "../../standards/Erc20.ts";
import type { Change, Unread } from "../Tx.ts";
import type { Packed, Unpacked } from "./pack.ts";

/**
 * What the reads and the logs are told by, as the definitions of the standards derive it from
 * their signatures. A test compares them.
 */
export const known = {
  balanceOf: "0x70a08231",
  ownerOf: "0x6352211e",
  balanceOfId: "0x00fdd58e",
  symbol: "0x95d89b41",
  decimals: "0x313ce567",
  Transfer: "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
  TransferSingle: "0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62",
  TransferBatch: "0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb",
  /** `Transfer(address,address,address,uint256,uint256)`, of ERC-6909. */
  TransferOfId: "0x1b3d7edb2e9c0b0e7c525b20aaaef0f5940d2ed71663c7d39266ecafac728859",
  /** `Deposit(address,uint256)` and `Withdrawal(address,uint256)`, of WETH9: it has no `Transfer` there. */
  Deposit: "0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c",
  Withdrawal: "0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65",
} as const;

/** The most gas one read may use: a contract that burns what it is given leaves gas for some more. */
const MOST = 1_000_000n;
/** The most gas for a symbol, or for decimals, which are only read. */
const LITTLE = 100_000n;

/**
 * One thing to read: what the account has of a token, or of one id. `id` is a word, as the logs
 * have it, and empty where there is none.
 */
export interface Item {
  readonly kind: "erc20" | "erc721" | "ids";
  readonly token: Address.Address;
  readonly id: string;
  /** Read in case it is one: nothing is said when there is nothing to read. */
  readonly maybe?: true;
}

/** Items, each once. */
export type Items = ReadonlyMap<string, Item>;

/** Items, each once, with no doubt when one of the list has none. */
export const items = (list: Iterable<Item>): Items => {
  const each = new Map<string, Item>();
  for (const item of list) {
    const key = item.kind + item.token + item.id;
    if (!item.maybe || !each.has(key)) each.set(key, item);
  }
  return each;
};

export const item = (kind: Item["kind"], token: Address.Address, id: string = ""): Item => ({
  kind,
  token,
  id,
});

/** The balance of what may be a token: the target of a call, and the count of a contract's NFTs. */
export const perhaps = (token: Address.Address): Item => ({ ...item("erc20", token), maybe: true });

/** An address as one word, without its `0x`. */
export const wordOf = (address: Address.Address): string => address.slice(2).padStart(64, "0");

/** The ids of a `TransferBatch`: the first of its two arrays. One that is empty when they cannot be read. */
const idsOf = (words: ReadonlyArray<string>): ReadonlyArray<string> => {
  const at = Number.parseInt(words[0] ?? "", 16) / 32;
  const count = Number.parseInt(words[at] ?? "", 16);
  const ids = words.slice(at + 1, at + 1 + count);
  return ids.length === count ? ids : [""];
};

/**
 * What a log says may have changed for an account. An id that is a topic makes a `Transfer`
 * one of ERC-721. The others are read as ERC-20's, also when no field is a topic, as in
 * old tokens. The logs of ether (EIP-7708) name nothing: ether is always read.
 */
export const namedBy =
  (account: string) =>
  ({ address: token, topics, data }: Log.Log): ReadonlyArray<Item> => {
    const words = data.slice(2).match(/.{64}/g) ?? [];
    // the fields in their order, where those that are topics come first
    const fields = [...topics.slice(1).map((topic) => topic.slice(2)), ...words];
    if (token === ether || !fields.includes(account)) return [];
    const isNft = topics.length === 4;
    switch (topics[0]) {
      case known.Transfer:
        return isNft ? [item("erc721", token, fields[2]), perhaps(token)] : [item("erc20", token)];
      case known.Deposit:
      case known.Withdrawal:
        return [perhaps(token)]; // other contracts have events of these names
      case known.TransferSingle:
        return [item("ids", token, fields[3])];
      case known.TransferOfId:
        return [item("ids", token, topics[3]?.slice(2))];
      case known.TransferBatch:
        return idsOf(words).map((id) => item("ids", token, id));
      default:
        return [];
    }
  };

/** The call that reads an item. */
export const readOf =
  (account: string) =>
  ({ kind, token, id }: Item): Packed => {
    const data: Record<Item["kind"], Hex.Hex> = {
      erc20: `${known.balanceOf}${account}`,
      erc721: `${known.ownerOf}${id}`,
      ids: `${known.balanceOfId}${account}${id}`,
    };
    return { to: token, data: data[kind], value: MOST };
  };

/** What a contract says of itself, read by {@link describedBy}. */
export const describe = (to: Address.Address): ReadonlyArray<Packed> => [
  { to, data: known.symbol, value: LITTLE },
  { to, data: known.decimals, value: LITTLE },
];

/**
 * A symbol as a page can show it: at most 32 characters, with none that a person does not see or
 * that turns the text around. None when nothing is left.
 */
const shown = (text: string): string | undefined => {
  const characters = Array.from(text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").trim());
  const cut = characters.length > 32 ? `${characters.slice(0, 32).join("")}…` : characters.join("");
  return cut === "" ? undefined : cut;
};

/** The symbol and the decimals a contract said, each `undefined` when it is none. */
export const describedBy = (name: Unpacked, scale: Unpacked) => {
  const text = name.success ? decodeOutput(symbol, name.data) : undefined;
  const decimals = scale.success ? Number(scale.data) : 256;
  return {
    symbol: text && Result.isSuccess(text) ? shown(text.success as string) : undefined,
    decimals: decimals < 256 ? decimals : undefined, // no data is `NaN`, which is not
  };
};

/**
 * How much of an item a read says: `null` when there is nothing to hold it, no contract yet or an
 * id with no owner, and `undefined` when the answer is no amount. An id whose read used most of
 * its gas may have an owner: it is not known.
 */
export const amountIn = (
  { kind, id }: Item,
  { success, data, gasUsed }: Unpacked,
  account: string,
): bigint | null | undefined => {
  const one = kind === "erc721";
  if (kind === "ids" && id === "") return undefined;
  if (success ? data === "0x" : one && gasUsed < MOST / 2n) return null;
  if (!success || Hex.size(data) < 32) return undefined;
  const word = data.slice(2, 66);
  return one ? BigInt(word === account) : BigInt(`0x${word}`);
};

/** An item, with what was read of it before the calls and after them. */
export interface Reading {
  readonly item: Item;
  readonly before: bigint | null | undefined;
  readonly after: bigint | null | undefined;
}

export const moved = (before: bigint, after: bigint) => ({ before, after, diff: after - before });

/** What moved, or `undefined` when it is not known: one of the two could not be read, or neither found it. */
const movedIn = ({ before, after }: Reading) =>
  before === undefined || after === undefined || (before === null && after === null)
    ? undefined
    : moved(before ?? 0n, after ?? 0n);

/** An item that could not be read, as a program is told of it. */
export const unreadOf = ({ token, id }: Item): Unread => ({
  token,
  ...(id && { id: BigInt(`0x${id}`) }),
});

/** What the readings say: what changed, and what is not known. */
export const tell = (
  readings: ReadonlyArray<Reading>,
  described: ReadonlyMap<Address.Address, ReturnType<typeof describedBy>>,
) => {
  const changes: Array<Change> = [];
  const unread: Array<Unread> = [];
  // the balance of a contract of NFTs counts them: how far each contract's ids move it
  const counted = new Set<Address.Address>();
  const sums = new Map<Address.Address, bigint>();
  for (const reading of readings) {
    const { kind, token } = reading.item;
    const amounts = movedIn(reading);
    if (amounts === undefined) continue;
    if (kind === "erc20") counted.add(token);
    if (kind === "erc721" || kind === "ids") {
      sums.set(token, (sums.get(token) ?? 0n) + amounts.diff);
    }
  }
  for (const reading of readings) {
    const { item, before, after } = reading;
    const { kind, token } = item;
    const amounts = movedIn(reading);
    if (amounts === undefined) {
      const half = typeof before === "bigint" || typeof after === "bigint";
      // an id that nobody has, before or after: made and destroyed, or an amount that is a topic
      const told = kind === "erc721" && before === after && before === null && counted.has(token);
      if (half || (!item.maybe && !told)) unread.push(unreadOf(item));
      continue;
    }
    const { symbol, decimals } = described.get(token) ?? {};
    const name = described.has(token) && { symbol };
    const scale = described.has(token) && { decimals };
    const id = item.id && BigInt(`0x${item.id}`);
    if (amounts.diff !== 0n) {
      if (id !== "") changes.push({ _tag: "Nft", token, id, ...amounts, ...name });
      else if (amounts.diff !== sums.get(token)) {
        changes.push({ _tag: "Token", token, ...amounts, ...name, ...scale });
      }
    }
  }
  return { changes, unread };
};
