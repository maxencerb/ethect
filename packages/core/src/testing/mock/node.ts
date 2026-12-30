/** The handlers of a node that takes a send: accounts, nonces, fees, a pool and blocks, no EVM. */
import { Cause, Effect, Result } from "effect";
import * as Call from "../../call/Call.ts";
import * as Bytes from "../../crypto/bytes.ts";
import * as Transaction from "../../crypto/Transaction.ts";
import { write as writtenV } from "../../crypto/transaction/v.ts";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Eth from "../../rpc/namespaces/Eth.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type * as Block from "../../rpc/shapes/chain/Block.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type * as Mined from "../../rpc/shapes/chain/Transaction.ts";
import type * as TransactionRequest from "../../rpc/shapes/execution/TransactionRequest.ts";
import { accounts } from "../TestSigner.ts";
import { type Failure, type Handler, handler } from "./handlers.ts";
import { read } from "./reads.ts";

/** What a transaction did: the node runs no contract, so a test says it. */
export interface Outcome {
  /** Default `"success"`. */
  readonly status?: Receipt.Status;
  /** The events it emitted. A transaction that reverted has none. */
  readonly logs?: ReadonlyArray<{
    readonly address: Address.Address;
    readonly topics: ReadonlyArray<Hex.Hex>;
    readonly data: Hex.Hex;
  }>;
  /**
   * Default: what the transaction costs before a contract runs, 21,000 for a transfer of ether. It
   * is at most the gas of the transaction, and an estimate counts no contract: to say more, send
   * with `gas`.
   */
  readonly gasUsed?: bigint;
}

/** The node a test wants. */
export interface NodeOptions {
  /** Default 31337, as anvil. */
  readonly chainId?: number;
  /** What accounts hold in wei, over the 10,000 ether of each of `TestSigner.accounts`. */
  readonly balances?: Readonly<Record<Address.Address, bigint>>;
  /**
   * What a transaction did. It is mined when this effect ends: one that waits keeps it pending.
   * Default: it succeeds, with no event.
   *
   * It is the place to check what was sent. When it dies, by an assertion that does not hold, the
   * send is refused with the message of the defect, and so is every later request to the node.
   */
  readonly outcome?: (transaction: Mined.Transaction) => Effect.Effect<Outcome>;
}

/** Where Arbitrum has a contract, which `Call.blockNumber` asks for: there is none here. */
const ARBSYS = "0x0000000000000000000000000000000000000064";

/** The fields of a block that no send reads: a real node fills them. */
const zeros = `0x${"00".repeat(32)}` as Hash.Hash;
const GWEI = 10n ** 9n;
const BASE_FEE = GWEI;
const TIP = GWEI;
const GAS_LIMIT = 30_000_000n;
/** The most bytes the code that creates a contract may have (EIP-3860). */
const MAX_INIT_CODE = 49_152;

/** A transaction the node took. */
interface Entry {
  readonly hash: Hash.Hash;
  readonly from: Address.Address;
  readonly nonce: number;
  readonly to: Address.Address | null;
  readonly value: bigint;
  readonly gas: bigint;
  /** The most it pays for a unit of gas, and what it gives over the base fee. */
  readonly cap: bigint;
  readonly tip: bigint;
  /** What the transaction costs before it runs. */
  readonly intrinsic: bigint;
  readonly transaction: Mined.Transaction;
  outcome?: Outcome;
}

interface Included {
  readonly transaction: Mined.Transaction;
  readonly receipt: Receipt.Receipt;
}

/** A transaction as it is asked for, once every field it needs is there. */
type Fields = Transaction.Unsigned & { readonly nonce: number; readonly gas: bigint };

const refused = (message: string, code = -32000) => Effect.fail<Failure>({ code, message });

/** What a transaction costs before a contract runs (EIP-2028, 2930, 3860 and 7623). */
const intrinsicOf = ({
  to,
  data,
  accessList = [],
}: Pick<Transaction.Unsigned, "to" | "data" | "accessList">) => {
  const bytes = Bytes.whole(data) ?? new Uint8Array();
  const full = bytes.reduce((count, byte) => count + (byte === 0 ? 0 : 1), 0);
  const tokens = BigInt(bytes.length - full + 4 * full);
  const creation = to === undefined ? 32_000n + 2n * BigInt(Math.ceil(bytes.length / 32)) : 0n;
  const access = accessList.reduce(
    (sum, { storageKeys }) => sum + 2_400n + 1_900n * BigInt(storageKeys.length),
    0n,
  );
  const cost = 21_000n + 4n * tokens + creation + access;
  const floor = 21_000n + 10n * tokens;
  return cost > floor ? cost : floor;
};

/** The most a transaction may take from its sender. */
const costOf = ({ value, gas, cap }: Entry) => value + gas * cap;

const tooLong = (to: Address.Address | null | undefined, data: Hex.Hex = "0x") =>
  !to && data.length > 2 + 2 * MAX_INIT_CODE;

/** What is wrong with a request that says two things: a node takes it for neither. */
const contradicts = (request: TransactionRequest.TransactionRequest) => {
  const { gasPrice, maxFeePerGas, maxPriorityFeePerGas, input, data } = request;
  if (gasPrice !== undefined && (maxFeePerGas ?? maxPriorityFeePerGas) !== undefined) {
    return "both gasPrice and (maxFeePerGas or maxPriorityFeePerGas) specified";
  }
  if (maxFeePerGas !== undefined && (maxPriorityFeePerGas ?? 0n) > maxFeePerGas) {
    return "Invalid input: `max_priority_fee_per_gas` greater than `max_fee_per_gas`";
  }
  return input !== undefined && data !== undefined && input.toLowerCase() !== data.toLowerCase()
    ? 'both "data" and "input" are set and not equal. Please use "input" to pass transaction call data'
    : undefined;
};

/** The three bits of each address and topic, where a reader of the bloom looks for them. */
const bloomOf = (logs: NonNullable<Outcome["logs"]>): Hex.Hex => {
  const bloom = new Uint8Array(256);
  for (const { address, topics } of logs) {
    for (const item of [address, ...topics]) {
      const hash = Bytes.whole(Hash.keccak256(Bytes.whole(item)!))!;
      for (const at of [0, 2, 4]) {
        const bit = ((hash[at]! << 8) | hash[at + 1]!) & 2047;
        bloom[255 - (bit >> 3)]! |= 1 << (bit & 7);
      }
    }
  }
  return Hex.fromBytes(bloom);
};

const word = (value: bigint) => Hex.fromBytes(Bytes.fromUint(value));

/** A transaction as a node returns it, before it is in a block. */
const waiting = (
  hash: Hash.Hash,
  from: Address.Address,
  { type, data, to, chainId, accessList = [], ...fields }: Fields,
  { r, s, yParity }: { readonly r: bigint; readonly s: bigint; readonly yParity: 0 | 1 },
) =>
  ({
    hash,
    from,
    to: to ?? null,
    nonce: fields.nonce,
    gas: fields.gas,
    value: fields.value,
    input: data,
    blockHash: null,
    blockNumber: null,
    transactionIndex: null,
    r: word(r),
    s: word(s),
    type,
    ...(chainId !== undefined && { chainId }),
    ...(type === "legacy"
      ? {
          gasPrice: fields.gasPrice,
          v: writtenV(chainId === undefined ? undefined : BigInt(chainId), yParity),
        }
      : { yParity, v: BigInt(yParity), accessList }),
    ...(type === "eip2930" && { gasPrice: fields.gasPrice }),
    ...(type === "eip1559" && {
      maxFeePerGas: fields.maxFeePerGas,
      maxPriorityFeePerGas: fields.maxPriorityFeePerGas,
    }),
  }) as unknown as Mined.Transaction;

/**
 * The handlers of a node that takes a transaction, so that a send over a mock needs none of its
 * own: `MockProvider.make([...reads, ...MockProvider.node()])`. The first handler that accepts a
 * call answers it: put yours before these to replace one.
 *
 * **It runs no contract.** A call succeeds and emits nothing unless `outcome` says otherwise, and an
 * estimate is what the transaction costs before a contract runs: a call that would revert on a
 * real node is taken here. It refuses what a node refuses without running anything: a nonce that
 * was used, a fee below the base fee, too little gas, too little ether for all that waits, another
 * chain.
 *
 * It mines each transaction in a block of its own as it comes, at a base fee of 1 gwei that never
 * moves. Its blocks have the time of the machine, under a `TestClock` too. Its accounts are
 * `TestSigner.accounts`, unlocked. It knows only the code of accounts: `eth_getCode` of any other
 * address is refused, and so are blobs, delegations, the state of an older block, logs and
 * signatures.
 *
 * Each call makes a new chain. Give its handlers to one provider.
 */
export const node = ({
  chainId = 31337,
  balances = {},
  outcome = () => Effect.succeed({}),
}: NodeOptions = {}): ReadonlyArray<Handler> => {
  const held = new Map<string, bigint>(accounts.map((account) => [account, 10n ** 22n]));
  for (const [account, balance] of Object.entries(balances)) {
    held.set(account.toLowerCase(), balance);
  }
  /** The accounts it says have no code: those it was given, and those that sent. */
  const plain = new Set([...held.keys(), ARBSYS]);
  const nonces = new Map<string, number>();
  /** What waits, by sender and nonce. */
  const pool = new Map<string, Entry>();
  const included = new Map<string, Included>();
  const blocks: Array<{ readonly block: Block.Block; readonly full: Block.Full }> = [];

  const key = (from: Address.Address, nonce: number) => `${from}:${nonce}`;
  const nonceOf = (account: Address.Address) => nonces.get(account) ?? 0;
  const balanceOf = (account: Address.Address) => held.get(account) ?? 0n;
  const head = () => blocks.at(-1)!.block;

  /** Adds a block that holds one transaction, or none for the first. */
  const append = (
    entry?: Entry,
    { status = "success", logs = [], gasUsed = entry?.intrinsic ?? 0n }: Outcome = {},
  ) => {
    const parent = blocks.at(-1)?.block;
    const number = BigInt(blocks.length);
    const seconds = BigInt(Math.floor(Date.now() / 1000));
    const timestamp =
      parent !== undefined && parent.timestamp >= seconds ? parent.timestamp + 1n : seconds;
    const hash = Hash.keccak256Utf8(
      `${chainId}:${number}:${timestamp}:${parent?.hash}:${entry?.hash}`,
    );
    const emitted = status === "success" ? logs : [];
    const logsBloom = bloomOf(emitted);
    const header = {
      hash,
      parentHash: parent?.hash ?? zeros,
      sha3Uncles: zeros,
      miner: Address.zero,
      stateRoot: zeros,
      transactionsRoot: zeros,
      receiptsRoot: zeros,
      logsBloom,
      number,
      gasLimit: GAS_LIMIT,
      gasUsed,
      timestamp,
      extraData: "0x" as Hex.Hex,
      baseFeePerGas: BASE_FEE,
      size: 0n,
      uncles: [],
    };
    if (entry === undefined) {
      const block = { ...header, transactions: [] };
      blocks.push({ block, full: block });
      return;
    }
    const { from, to } = entry;
    const price = entry.cap < BASE_FEE + entry.tip ? entry.cap : BASE_FEE + entry.tip;
    const place = { blockHash: hash, blockNumber: number, transactionIndex: 0 };
    const transaction = {
      ...entry.transaction,
      ...place,
      gasPrice: price,
      blockTimestamp: timestamp,
    } as Mined.Transaction;
    const contract =
      to === null ? Effect.runSync(Effect.orDie(Address.fromCreate(entry))) : undefined;
    const moved = status === "success" ? entry.value : 0n;
    held.set(from, balanceOf(from) - moved - gasUsed * price);
    const receiver = to ?? contract!;
    held.set(receiver, balanceOf(receiver) + moved);
    nonces.set(from, entry.nonce + 1);
    included.set(entry.hash, {
      transaction,
      receipt: {
        ...place,
        type: transaction.type,
        status,
        transactionHash: entry.hash,
        from,
        to,
        ...(contract !== undefined && { contractAddress: contract }),
        cumulativeGasUsed: gasUsed,
        gasUsed,
        effectiveGasPrice: price,
        logs: emitted.map((log, logIndex) => ({
          ...log,
          ...place,
          blockTimestamp: timestamp,
          transactionHash: entry.hash,
          logIndex,
          removed: false,
        })),
        logsBloom,
      },
    });
    blocks.push({
      block: { ...header, transactions: [entry.hash] },
      full: { ...header, transactions: [transaction] },
    });
  };
  append();

  /** What the next transactions of an account may take from it. The one at `nonce` is left out. */
  const waitingCost = (from: Address.Address, nonce: number) => {
    let cost = 0n;
    for (let next = nonceOf(from); ; next++) {
      const entry = pool.get(key(from, next));
      if (entry === undefined) return cost;
      if (next !== nonce) cost += costOf(entry);
    }
  };

  /**
   * Mines what is next for an account, as long as it is known what it did. One that can no longer
   * be paid, since it was taken behind a gap, is forgotten.
   */
  const settle = (from: Address.Address) => {
    for (;;) {
      const at = key(from, nonceOf(from));
      const entry = pool.get(at);
      if (entry?.outcome === undefined) return;
      pool.delete(at);
      if (balanceOf(from) < costOf(entry)) return;
      append(entry, entry.outcome);
    }
  };

  /** Why the node answers nothing any more: `outcome` died. */
  let broken: Failure | undefined;

  /** What a transaction did, as the test says it. */
  const outcomeOf = ({ transaction, gas }: Entry) =>
    Effect.suspend(() => outcome(transaction)).pipe(
      Effect.tap(({ gasUsed = 0n }) =>
        gasUsed > gas
          ? Effect.die(
              new globalThis.Error(
                `it says ${gasUsed} gas used, and the transaction has ${gas}: send it with more \`gas\``,
              ),
            )
          : Effect.void,
      ),
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          const defect = Cause.squash(cause);
          const why = defect instanceof globalThis.Error ? defect.message : String(defect);
          // the code of a request that is not taken: with that of an internal error, a signer
          // would look for the transaction for two minutes
          broken = { code: -32602, message: `\`outcome\` of MockProvider.node died: ${why}` };
        }),
      ),
    );

  /** Takes a transaction in the pool, or says why not, in the words of a node. */
  const take = (entry: Entry) => {
    const { from, to, nonce, gas, cap, tip } = entry;
    const at = key(from, nonce);
    const there = pool.get(at);
    if (there?.hash === entry.hash) return refused("already known");
    if (nonce < nonceOf(from)) return refused("nonce too low", -32003);
    if (gas > GAS_LIMIT) return refused("exceeds block gas limit");
    if (tooLong(to, entry.transaction.input)) return refused("max initcode size exceeded", -32003);
    if (gas < entry.intrinsic) return refused("intrinsic gas too low");
    if (tip > cap) return refused("max priority fee per gas higher than max fee per gas");
    if (cap < BASE_FEE) return refused("max fee per gas less than block base fee", -32003);
    if (balanceOf(from) < costOf(entry) + waitingCost(from, nonce)) {
      return refused("insufficient funds for gas * price + value", -32003);
    }
    // Geth asks for a tenth more of both
    if (there && (cap * 10n < there.cap * 11n || tip * 10n < there.tip * 11n)) {
      return refused("replacement transaction underpriced");
    }
    pool.set(at, entry);
    plain.add(from);
    return outcomeOf(entry).pipe(
      Effect.map((did) => {
        entry.outcome = did;
        settle(from);
      }),
      // a transaction that is waiting is answered with its hash, as one that is mined
      Effect.forkDetach({ startImmediately: true }),
      Effect.flatMap(() =>
        broken === undefined ? Effect.succeed(entry.hash) : Effect.fail(broken),
      ),
    );
  };

  const entryOf = (
    from: Address.Address,
    hash: Hash.Hash,
    fields: Fields,
    signature: Parameters<typeof waiting>[3],
  ): Entry => {
    const cap = fields.maxFeePerGas ?? fields.gasPrice ?? 0n;
    return {
      hash,
      from,
      nonce: fields.nonce,
      to: fields.to ?? null,
      value: fields.value,
      gas: fields.gas,
      cap,
      tip: fields.gasPrice === undefined ? (fields.maxPriorityFeePerGas ?? 0n) : cap,
      intrinsic: intrinsicOf(fields),
      transaction: waiting(hash, from, fields, signature),
    };
  };

  /** Blobs and delegations ask for what this node does not have: proofs, and accounts with code. */
  const isServed = (type: string | undefined) =>
    type === "legacy" || type === "eip2930" || type === "eip1559";
  const unserved = (type: string | undefined) =>
    refused(`transaction type not supported by MockProvider.node: ${type}`);

  const taken = (raw: Hex.Hex) => {
    const read = Transaction.parseResult(raw);
    if (Result.isFailure(read)) return refused(read.failure.message, -32602);
    const { transaction, signature } = read.success;
    if (!isServed(transaction.type)) return unserved(transaction.type);
    if (transaction.chainId !== undefined && transaction.chainId !== chainId) {
      return refused(`invalid chain id for signer: have ${transaction.chainId} want ${chainId}`);
    }
    const from = Transaction.senderResult(raw);
    if (signature === undefined || Result.isFailure(from)) return refused("invalid sender");
    const hash = Hash.keccak256(Bytes.whole(raw)!);
    return take(entryOf(from.success, hash, transaction as Fields, signature));
  };

  /** The nonce after what waits, with no gap. */
  const nextNonce = (account: Address.Address) => {
    let nonce = nonceOf(account);
    while (pool.has(key(account, nonce))) nonce++;
    return nonce;
  };

  /** What a request without them is sent with. */
  const filled = (request: TransactionRequest.TransactionRequest, from: Address.Address) => {
    const call = {
      to: request.to ?? undefined,
      data: request.input ?? request.data ?? "0x",
      value: request.value ?? 0n,
      accessList: request.accessList,
    };
    const priced =
      request.gasPrice === undefined
        ? {
            type: "eip1559" as const,
            maxFeePerGas: request.maxFeePerGas ?? 2n * BASE_FEE + TIP,
            maxPriorityFeePerGas: request.maxPriorityFeePerGas ?? TIP,
          }
        : {
            type: request.accessList ? ("eip2930" as const) : ("legacy" as const),
            gasPrice: request.gasPrice,
          };
    return {
      ...call,
      ...priced,
      chainId,
      nonce: request.nonce ?? nextNonce(from),
      gas: request.gas ?? intrinsicOf(call),
    } as Fields;
  };

  /** Why a request is neither estimated nor sent, whoever it is from. */
  const unfit = (request: TransactionRequest.TransactionRequest) => {
    if (request.authorizationList) return unserved("eip7702");
    if (request.blobVersionedHashes ?? request.blobs) return unserved("eip4844");
    if (request.chainId !== undefined && request.chainId !== chainId) {
      return refused("invalid chain id for signer", -32003);
    }
    const contradiction = contradicts(request);
    return contradiction === undefined ? undefined : refused(contradiction, -32602);
  };

  const sent = (request: TransactionRequest.TransactionRequest) => {
    const from = request.from;
    if (from === undefined || !(accounts as ReadonlyArray<string>).includes(from)) {
      return refused("unknown account");
    }
    if (request.type !== undefined && !isServed(request.type)) return unserved(request.type);
    const why = unfit(request);
    if (why !== undefined) return why;
    const fields = filled(request, from);
    return Transaction.digest(fields).pipe(
      Effect.catch((error) => refused(error.message, -32602)),
      Effect.flatMap((digest) =>
        // nobody signed it: its hash is one of its content and its sender
        take(
          entryOf(from, Hash.keccak256Utf8(`${from}:${digest}`), fields, {
            r: 0n,
            s: 0n,
            yParity: 0,
          }),
        ),
      ),
    );
  };

  /** The block that is named, `undefined` when there is none. */
  const blockAt = (id: BlockId.BlockId = "latest") => {
    if (typeof id === "object" && "blockHash" in id) {
      return blocks.find(({ block }) => block.hash === id.blockHash);
    }
    const named = typeof id === "object" ? id.blockNumber : id;
    if (typeof named === "bigint") return blocks[Number(named)];
    return named === "latest" || named === "pending" ? blocks.at(-1) : blocks[0];
  };
  /** Answers from the state it has, which is that of the last block. */
  const now = <A>(id: BlockId.BlockId | undefined, state: () => Effect.Effect<A, Failure>) => {
    const at = blockAt(id);
    if (at === undefined) return refused("header not found");
    return at.block === head()
      ? state()
      : refused("MockProvider.node keeps no state of an older block");
  };

  const estimate = (request: TransactionRequest.TransactionRequest) => {
    const why = unfit(request);
    if (why !== undefined) return why;
    const { from = Address.zero } = request;
    const { value, ...call } = filled(request, from);
    if (tooLong(call.to, call.data)) return refused("max initcode size exceeded", -32003);
    const cost = intrinsicOf(call);
    const { gas = cost } = request;
    if (gas < cost) {
      return refused(`Out of gas: gas required exceeds allowance: ${gas}`, -32003);
    }
    const price = request.maxFeePerGas ?? request.gasPrice ?? 0n;
    // a call that names no price is run for nothing
    if (price > 0n && price < BASE_FEE) {
      return refused("max fee per gas less than block base fee", -32003);
    }
    return balanceOf(from) < value + gas * price
      ? refused("insufficient funds for gas * price + value")
      : Effect.succeed(cost);
  };

  const [block, blockInFull] = Eth.getBlockByNumber.variants;
  const [byHash, byHashInFull] = Eth.getBlockByHash.variants;
  const found = <K extends "block" | "full">(id: BlockId.BlockId, as: K) =>
    id === "pending"
      ? refused("MockProvider.node has no pending block")
      : Effect.succeed(
          (blockAt(id)?.[as] ?? null) as { block: Block.Block; full: Block.Full }[K] | null,
        );

  // where the calls of the state go, Multicall3 and a contract of Arbitrum, is the library's to pick
  const state = { at: "any" } as const;
  const handlers = [
    handler(Eth.chainId, () => Effect.succeed(chainId)),
    handler(Eth.accounts, () => Effect.succeed(accounts)),
    handler(Eth.blockNumber, () => Effect.sync(() => head().number!)),
    handler(block, (id) => found(id, "block")),
    handler(blockInFull, (id) => found(id, "full")),
    handler(byHash, (blockHash) => found({ blockHash }, "block")),
    handler(byHashInFull, (blockHash) => found({ blockHash }, "full")),
    handler(Eth.gasPrice, () => Effect.succeed(BASE_FEE + TIP)),
    handler(Eth.maxPriorityFeePerGas, () => Effect.succeed(TIP)),
    handler(Eth.estimateGas, estimate),
    handler(Eth.getBalance, (account, id) => now(id, () => Effect.succeed(balanceOf(account)))),
    handler(Eth.getTransactionCount, (account, id) =>
      id === "pending"
        ? Effect.succeed(nextNonce(account))
        : now(id, () => Effect.succeed(nonceOf(account))),
    ),
    handler(Eth.getCode, (address, id) =>
      now(id, () =>
        plain.has(address)
          ? Effect.succeed<Hex.Hex>("0x")
          : refused(`MockProvider.node knows no code at ${address}: answer eth_getCode`, 4200),
      ),
    ),
    handler(Eth.sendRawTransaction, taken),
    handler(Eth.sendTransaction, sent),
    handler(Eth.getTransactionByHash, (hash) =>
      Effect.sync(
        () =>
          included.get(hash)?.transaction ??
          [...pool.values()].find((entry) => entry.hash === hash)?.transaction ??
          null,
      ),
    ),
    handler(Eth.getTransactionReceipt, (hash) =>
      Effect.sync(() => included.get(hash)?.receipt ?? null),
    ),
    // the state of the chain, when it is read in the same call as contracts
    read(Call.chainId.data.fn, () => Effect.succeed(chainId), state),
    read(Call.blockNumber.data.fn, () => Effect.sync(() => head().number!), state),
    read(Call.timestamp.data.fn, () => Effect.sync(() => head().timestamp), state),
    read(Call.baseFee.data.fn, () => Effect.succeed(BASE_FEE), state),
    read(Call.gasLimit.data.fn, () => Effect.succeed(GAS_LIMIT), state),
    read(
      Call.balance(Address.zero).data.fn,
      (account: Address.Address) => Effect.sync(() => balanceOf(account)),
      state,
    ),
  ];
  return handlers.map(({ respond, ...rest }) => ({
    ...rest,
    respond: (params) =>
      Effect.suspend(() => (broken === undefined ? respond(params) : Effect.fail(broken))),
  }));
};
