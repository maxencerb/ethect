/** A method is a function from its params to an effect of its result, typed by its schemas. */
import {
  Address,
  type CodecError,
  type Hex,
  Quantity,
  type RpcError,
  type Transport,
  type TransportError,
} from "@ethect/core";
import {
  type AccessList,
  type Block,
  type BlockId,
  type ChainConfig,
  Eth,
  type Log,
  Method,
  Proof,
  type Receipt,
  Subscription,
  type Transaction,
} from "@ethect/core/rpc";
import { type Effect, Schema, type Stream } from "effect";
import { expectType, type Same } from "./assert.js";

type Failure = RpcError.RpcError | TransportError.TransportError | CodecError.CodecError;
type Call<A> = Effect.Effect<A, Failure, Transport.Transport>;
type Pushed<A> = Stream.Stream<A, Failure, Transport.Subscriptions>;

const address = Address.zero;

const balance = Eth.getBalance(address);
const atBlock = Eth.getBalance(address, 1n);
const atHash = Eth.getBalance(address, { blockHash: "0x" });
expectType<Same<typeof balance, Call<bigint>>>();
expectType<Same<typeof atBlock, Call<bigint>>>();
expectType<Same<typeof atHash, Call<bigint>>>();
expectType<Same<ReturnType<typeof Eth.chainId>, Call<number>>>();
expectType<Same<typeof Eth.getBalance.method, "eth_getBalance">>();

// @ts-expect-error a plain string is not a validated address
void Eth.getBalance("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed");
// @ts-expect-error a block is a number, a tag or a hash object
void Eth.getBalance(address, "newest");
// @ts-expect-error quantities are bigints
void Eth.call({ to: address, value: 1 });
// @ts-expect-error an address is required
void Eth.getBalance();

// an overloaded method: the result follows the params
const withHashes = Eth.getBlockByNumber("latest", false);
const inFull = Eth.getBlockByNumber(1n, true);
const either = Eth.getBlockByNumber("latest", true as boolean);
expectType<Same<typeof withHashes, Call<Block.Block | null>>>();
expectType<Same<typeof inFull, Call<Block.Full | null>>>();
expectType<Same<typeof either, Call<Block.Any | null>>>();
expectType<Same<Block.Block["transactions"], ReadonlyArray<Hex.Hex>>>();
expectType<Same<Block.Full["transactions"], ReadonlyArray<Transaction.Transaction>>>();
expectType<Same<Block.Block["miner"], Address.Address | null>>();

// a transaction is narrowed by its type, whatever the order its union is held in
declare const transaction: Transaction.Transaction;
if (transaction.type === "eip1559") {
  expectType<Same<typeof transaction.maxFeePerGas, bigint>>();
  expectType<Same<typeof transaction.gasPrice, bigint | undefined>>();
}
if (transaction.type === "legacy") {
  expectType<Same<typeof transaction.gasPrice, bigint>>();
  expectType<Same<typeof transaction.chainId, number | undefined>>();
}
if (transaction.type === "eip4844") {
  expectType<Same<typeof transaction.blobVersionedHashes, ReadonlyArray<Hex.Hex>>>();
  expectType<Same<typeof transaction.to, Address.Address>>();
}
// a type with no name may leave out what the others always have; a known one never does
declare const strange: Transaction.Unknown;
expectType<Same<typeof strange.nonce, number | undefined>>();
expectType<Same<typeof strange.to, Address.Address | null | undefined>>();
expectType<Same<typeof strange.gas, bigint | undefined>>();
expectType<Same<typeof strange.value, bigint | undefined>>();
expectType<Same<typeof strange.input, Hex.Hex | undefined>>();
expectType<Same<Transaction.Legacy["nonce"], number>>();
expectType<Same<Transaction.Eip1559["to"], Address.Address | null>>();
expectType<Same<Transaction.Transaction["nonce"], number | undefined>>();
expectType<
  Same<
    Extract<Transaction.Transaction["type"], Transaction.Type>,
    "legacy" | "eip2930" | "eip1559" | "eip4844" | "eip7702"
  >
>();
expectType<Same<Receipt.Receipt["effectiveGasPrice"], bigint | undefined>>();
expectType<Same<Receipt.Receipt["status"], "success" | "reverted" | undefined>>();

// what some clients answer less of is nullable or optional, the same for every checker
const blobBaseFee = Eth.blobBaseFee();
expectType<Same<typeof blobBaseFee, Call<bigint | null>>>();
expectType<Same<Proof.Proof["codeHash"], Hex.Hex | undefined>>();
// a proof is checked without a node, and what does not hold is a value
declare const answered: Proof.Proof;
const verified = Proof.verify(answered, answered.storageHash);
expectType<Same<typeof verified, Effect.Effect<Proof.Proof, Proof.Invalid>>>();
expectType<Same<Proof.Invalid["part"], "account" | "storage">>();
expectType<Same<ChainConfig.ChainConfig["current"], ChainConfig.Fork | null>>();
expectType<Same<ChainConfig.Fork["activationTime"], number | undefined>>();
if (transaction.type === "eip2930") {
  expectType<Same<typeof transaction.accessList, ReadonlyArray<AccessList.Entry>>>();
}

// a subscription is a stream that needs a transport that can push
const heads = Eth.subscribe.newHeads();
const logs = Eth.subscribe.logs({ address });
const pendingHashes = Eth.subscribe.newPendingTransactions();
const pending = Eth.subscribe.newPendingTransactions(true);
const receipts = Eth.subscribe.transactionReceipts();
expectType<Same<typeof heads, Pushed<Block.Header>>>();
expectType<Same<typeof logs, Pushed<Log.Log>>>();
expectType<Same<typeof pendingHashes, Pushed<Hex.Hex>>>();
expectType<Same<typeof pending, Pushed<Transaction.Transaction>>>();
expectType<Same<typeof receipts, Pushed<ReadonlyArray<Receipt.Receipt>>>>();

// a method of one's own is typed from its schemas, under the names it gives its params
const setBalance = Method.make<[address: unknown, balance: unknown]>()(
  "anvil_setBalance",
  [Address.wireSchema, Quantity.schema],
  Schema.Null,
);
const set = setBalance(address, 1n);
expectType<Same<typeof set, Call<null>>>();
// @ts-expect-error both params are required
void setBalance(address);
const misordered = [Schema.optionalKey(Quantity.schema), Quantity.schema] as const;
// @ts-expect-error a required param cannot follow an optional one
Method.make()("misordered", misordered, Schema.Null);
// @ts-expect-error nor in a subscription
Subscription.make()("misordered", misordered, Schema.Null);
// @ts-expect-error a param is left without a name
Method.make<[address: unknown]>()("unnamed", [Address.wireSchema, Quantity.schema], Schema.Null);
const every = [Schema.optionalKey(Quantity.schema)] as const;
// @ts-expect-error an optional param has an optional name
Subscription.make<[every: unknown]>()("ticks", every, Quantity.schema);

// without names, the arguments are those of the schemas all the same
const getAutomine = Method.make()("anvil_getAutomine", [], Schema.Boolean);
expectType<Same<ReturnType<typeof getAutomine>, Call<boolean>>>();
const ticks = Subscription.make<[every?: unknown]>()("ticks", every, Quantity.schema);
expectType<Same<ReturnType<typeof ticks>, Pushed<bigint>>>();
expectType<Same<Parameters<typeof ticks>, [every?: bigint]>>();
expectType<
  Same<Parameters<typeof Eth.getStorageAt>, [Address.Address, Hex.Hex, BlockId.BlockId?]>
>();
