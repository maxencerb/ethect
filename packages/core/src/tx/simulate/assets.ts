/**
 * What an account holds and what it allows: named by the logs of the calls, read before them and
 * after them, and told apart into what changed, what was allowed and what nobody could read.
 *
 * | A log | What is read |
 * | --- | --- |
 * | `Transfer`, `Deposit` and `Withdrawal` of WETH9 | `balanceOf(account)` |
 * | `Transfer` of an ERC-721 | `ownerOf(id)`, and `balanceOf(account)`, which counts them |
 * | `TransferSingle`, `TransferBatch`, `Transfer` of an ERC-6909 | `balanceOf(account, id)` |
 * | `Approval` | `allowance(account, spender)`, and `getApproved` of the amount, an id in an ERC-404 |
 * | `Approval` of an ERC-721 | `getApproved(id)`, and `ownerOf(id)`: it may have been of another owner |
 * | `ApprovalForAll` | `isApprovedForAll(account, operator)` |
 * | `AuthorizedOperator` of an ERC-777 | `isOperatorFor(operator, account)` |
 * | `OperatorSet` of an ERC-6909 | `isOperator(account, operator)` |
 */
import { Result } from "effect";
import { ether } from "../../contract/Ev.ts";
import { decodeOutput } from "../../contract/internal/function.ts";
import type { Encoded } from "../../call/Call.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import { symbol } from "../../standards/Erc20.ts";
import type { Approval, Change, Unread } from "../Tx.ts";
import type { Packed, Unpacked } from "./pack.ts";

/**
 * What the reads and the logs are told by, as the definitions of the standards derive it from
 * their signatures. A test compares them.
 */
export const known = {
  balanceOf: "0x70a08231",
  ownerOf: "0x6352211e",
  balanceOfId: "0x00fdd58e",
  allowance: "0xdd62ed3e",
  getApproved: "0x081812fc",
  isApprovedForAll: "0xe985e9c5",
  /** `isOperatorFor(address,address)`, of ERC-777: the operator comes first. */
  isOperatorFor: "0xd95b6371",
  /** `isOperator(address,address)`, of ERC-6909. */
  isOperator: "0xb6363cf2",
  approve: "0x095ea7b3",
  symbol: "0x95d89b41",
  decimals: "0x313ce567",
  Transfer: "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
  TransferSingle: "0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62",
  TransferBatch: "0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb",
  /** `Transfer(address,address,address,uint256,uint256)`, of ERC-6909. */
  TransferOfId: "0x1b3d7edb2e9c0b0e7c525b20aaaef0f5940d2ed71663c7d39266ecafac728859",
  /**
   * `Deposit(address,uint256)` and `Withdrawal(address,uint256)`, of WETH9: it has no `Transfer`
   * there.
   */
  Deposit: "0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c",
  Withdrawal: "0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65",
  Approval: "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925",
  ApprovalForAll: "0x17307eab39ab6107e8899845ad3d59bd9653f200f220920489ca2b5937696c31",
  /** `AuthorizedOperator(address,address)`, of ERC-777: the operator, then the holder. */
  AuthorizedOperator: "0xf4caeb2d6ca8932a215a353d0703c326ec2d81fc68170f320eb2ab49e9df61f9",
  /** `OperatorSet(address,address,bool)`, of ERC-6909. */
  OperatorSet: "0xceb576d9f15e4e200fdb5096d64d5dfd667e16def20c1eefd14256d8e3faa267",
} as const;

/**
 * The most gas one read may use: a contract that burns what it is given leaves gas for some more.
 */
const MOST = 1_000_000n;
/** The most gas for a symbol, or for decimals, which are only read. */
const LITTLE = 100_000n;

/**
 * One thing to read: what the account has of a token, or of one id, and what it lets a spender
 * take. `id` and `spender` are words, as the logs have them, and empty where there is none.
 */
export interface Item {
  readonly kind:
    | "erc20"
    | "erc721"
    | "ids"
    | "allowance"
    | "approved"
    | "isApprovedForAll"
    | "isOperatorFor"
    | "isOperator";
  readonly token: Address.Address;
  readonly id: string;
  readonly spender: string;
  /** Read in case it is one: nothing is said when there is nothing to read. */
  readonly maybe?: true;
}

/** Items, each once. */
export type Items = ReadonlyMap<string, Item>;

/** Items, each once, with no doubt when one of the list has none. */
export const items = (list: Iterable<Item>): Items => {
  const each = new Map<string, Item>();
  for (const item of list) {
    const key = item.kind + item.token + item.id + item.spender;
    if (!item.maybe || !each.has(key)) each.set(key, item);
  }
  return each;
};

export const item = (
  kind: Item["kind"],
  token: Address.Address,
  id: string = "",
  spender: string = "",
): Item => ({ kind, token, id, spender });

/** The balance of what may be a token: the target of a call, and the count of a contract's NFTs. */
export const perhaps = (token: Address.Address): Item => ({ ...item("erc20", token), maybe: true });

/** An address as one word, without its `0x`. */
export const wordOf = (address: Address.Address): string => address.slice(2).padStart(64, "0");
const addressOf = (word: string) => `0x${word.slice(24)}` as Address.Address;

/** Whether an approval is one: the account itself and the zero address take nothing. */
const isOther = (account: string, spender: string | undefined): spender is string =>
  spender !== undefined && spender !== account && spender !== "0".repeat(64);

/**
 * The ids of a `TransferBatch`: the first of its two arrays. One that is empty when they cannot be
 * read.
 */
const idsOf = (words: ReadonlyArray<string>): ReadonlyArray<string> => {
  const at = Number.parseInt(words[0] ?? "", 16) / 32;
  const count = Number.parseInt(words[at] ?? "", 16);
  const ids = words.slice(at + 1, at + 1 + count);
  return ids.length === count ? ids : [""];
};

/** Where a node says that ether moved, when it is asked to with `traceTransfers`. */
const traced = `0x${"e".repeat(40)}`;

/**
 * What the logs say that an account got of ether, less what it gave. Since Glamsterdam the chain
 * writes them itself, and a node such as anvil gives its own beside them: those of the chain count.
 */
export const paid = (account: string, logs: ReadonlyArray<Log.Log>): bigint => {
  const from = logs.some(({ address }) => address === ether) ? ether : traced;
  return logs.reduce((sum, { address, topics: [, giver, taker], data }) => {
    if (address !== from || data === "0x") return sum;
    const amount = BigInt(data);
    const got = taker?.slice(2) === account ? amount : 0n;
    return sum + got - (giver?.slice(2) === account ? amount : 0n);
  }, 0n);
};

/**
 * What a log says may have changed for an account. An id that is a topic makes a `Transfer` or an
 * `Approval` one of ERC-721. The others are read as ERC-20's, also when no field is a topic, as in
 * old tokens. The logs of ether name nothing: ether is always read.
 */
export const namedBy =
  (account: string) =>
  ({ address: token, topics, data }: Log.Log): ReadonlyArray<Item> => {
    const words = data.slice(2).match(/.{64}/g) ?? [];
    // the fields in their order, where those that are topics come first
    const fields = [...topics.slice(1).map((topic) => topic.slice(2)), ...words];
    if (token === ether || token === traced || !fields.includes(account)) return [];
    const allowed = (kind: Item["kind"], id?: string, [owner, spender] = fields) =>
      owner === account && isOther(account, spender) ? [item(kind, token, id, spender)] : [];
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
      case known.Approval:
        return isNft
          ? allowed("approved", fields[2]).flatMap((each) => [each, held(each)])
          : [...allowed("allowance"), ...allowed("approved", fields[2]).flatMap(doubted)];
      case known.ApprovalForAll:
        return allowed("isApprovedForAll");
      case known.AuthorizedOperator:
        return allowed("isOperatorFor", "", [fields[1]!, fields[0]!]);
      case known.OperatorSet:
        return allowed("isOperator");
      default:
        return [];
    }
  };

/**
 * Who has the id that is approved: what the owner before allowed is no right over the account's.
 */
const held = ({ token, id }: Item): Item => ({ ...item("erc721", token, id), maybe: true });

/**
 * An approval of what may be an id: an ERC-404 takes one, and logs it, where an ERC-20 has an
 * amount.
 */
const doubted = (approved: Item): ReadonlyArray<Item> => [
  { ...approved, maybe: true },
  held(approved),
];

const approving = new RegExp(`^${known.approve}(.{64})(.{64})`);

/** What an `approve` allows, before any log says so: an approval alone then takes one request. */
export const allowedBy =
  (account: string) =>
  ({ to, data }: Encoded): ReadonlyArray<Item> => {
    // data written by hand, or by the app of somebody else, may have capitals
    const [, spender, id] = approving.exec(data.toLowerCase()) ?? [];
    return to && isOther(account, spender)
      ? [
          { ...item("allowance", to, "", spender), maybe: true },
          ...doubted(item("approved", to, id, spender)),
        ]
      : [];
  };

/** The call that reads an item. */
export const readOf =
  (account: string) =>
  ({ kind, token, id, spender }: Item): Packed => {
    const data: Record<Item["kind"], Hex.Hex> = {
      erc20: `${known.balanceOf}${account}`,
      erc721: `${known.ownerOf}${id}`,
      ids: `${known.balanceOfId}${account}${id}`,
      allowance: `${known.allowance}${account}${spender}`,
      approved: `${known.getApproved}${id}`,
      isApprovedForAll: `${known.isApprovedForAll}${account}${spender}`,
      isOperatorFor: `${known.isOperatorFor}${spender}${account}`,
      isOperator: `${known.isOperator}${account}${spender}`,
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
  const characters = Array.from(
    text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/gu, "").trim(),
  );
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
  { kind, id, spender }: Item,
  { success, data, gasUsed }: Unpacked,
  account: string,
): bigint | null | undefined => {
  const one = kind === "erc721" || kind === "approved";
  if (kind === "ids" && id === "") return undefined;
  if (success ? data === "0x" : one && gasUsed < MOST / 2n) return null;
  if (!success || Hex.size(data) < 32) return undefined;
  const word = data.slice(2, 66);
  return one ? BigInt(word === (kind === "erc721" ? account : spender)) : BigInt(`0x${word}`);
};

/** An item, with what was read of it before the calls and after them. */
export interface Reading {
  readonly item: Item;
  readonly before: bigint | null | undefined;
  readonly after: bigint | null | undefined;
}

export const moved = (before: bigint, after: bigint) => ({ before, after, diff: after - before });

/**
 * What moved, or `undefined` when it is not known: one of the two could not be read, or neither
 * found it.
 */
const movedIn = ({ before, after }: Reading) =>
  before === undefined || after === undefined || (before === null && after === null)
    ? undefined
    : moved(before ?? 0n, after ?? 0n);

/** An item that could not be read, as a program is told of it. */
export const unreadOf = ({ token, id, spender }: Item): Unread => ({
  token,
  ...(id && { id: BigInt(`0x${id}`) }),
  ...(spender && { spender: addressOf(spender) }),
});

/**
 * What the readings say: what changed, what somebody else may take and could not before, and the
 * rest.
 */
export const tell = (
  readings: ReadonlyArray<Reading>,
  described: ReadonlyMap<Address.Address, ReturnType<typeof describedBy>>,
) => {
  const changes: Array<Change> = [];
  const approvals: Array<Approval> = [];
  const unread: Array<Unread> = [];
  // the balance of a contract of NFTs counts them: how far each contract's ids move it
  const counted = new Set<Address.Address>();
  const nfts = new Set<Address.Address>();
  const sums = new Map<Address.Address, bigint>();
  for (const reading of readings) {
    const { kind, token } = reading.item;
    const amounts = movedIn(reading);
    if (amounts === undefined) continue;
    if (kind === "erc20") counted.add(token);
    if (kind === "approved") nfts.add(token);
    if (kind === "erc721" || kind === "ids") {
      sums.set(token, (sums.get(token) ?? 0n) + amounts.diff);
    }
  }
  const owned = new Map(
    readings.flatMap(({ item, before }) =>
      item.kind === "erc721" ? [[item.token + item.id, before] as const] : [],
    ),
  );
  for (const read of readings) {
    const { item, after } = read;
    const { kind, token } = item;
    // an id that was of somebody else: whom they allowed could take nothing from the account
    const others = kind === "approved" && read.before === 1n && !owned.get(token + item.id);
    const reading = others ? { ...read, before: 0n } : read;
    const { before } = reading;
    const amounts = movedIn(reading);
    if (amounts === undefined) {
      const half = typeof before === "bigint" || typeof after === "bigint";
      // an id that nobody has, before or after: made and destroyed, or an amount that is a topic
      const told = kind === "erc721" && before === after && before === null && counted.has(token);
      // an `approve` that no event tells of, in what has balances and approves no id
      const silent = kind === "allowance" && counted.has(token) && !nfts.has(token);
      if (half || silent || (!item.maybe && !told)) unread.push(unreadOf(item));
      continue;
    }
    const { symbol, decimals } = described.get(token) ?? {};
    const name = described.has(token) && { symbol };
    const scale = described.has(token) && { decimals };
    const id = item.id && BigInt(`0x${item.id}`);
    if (item.spender !== "") {
      if (amounts.diff <= 0n) continue;
      const right = { token, spender: addressOf(item.spender) };
      approvals.push(
        kind === "allowance"
          ? { _tag: "Token", ...right, amount: amounts.after, ...name, ...scale }
          : id !== ""
            ? { _tag: "Nft", ...right, id, ...name }
            : { _tag: "All", ...right, ...name },
      );
    } else if (amounts.diff !== 0n) {
      if (id !== "") changes.push({ _tag: "Nft", token, id, ...amounts, ...name });
      else if (amounts.diff !== sums.get(token)) {
        changes.push({ _tag: "Token", token, ...amounts, ...name, ...scale });
      }
    }
  }
  return { changes, approvals, unread };
};
