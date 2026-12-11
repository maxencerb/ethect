/**
 * Hand-written validating decoders for the hot node answers: blocks with full
 * transactions, receipts, logs, fee history. They accept what the built
 * package's schemas accept and give the same values, with the same keys in the
 * same order; anything they do not take (an unknown transaction type, a bad
 * field) returns `undefined`, and the proposal is to decode that answer with
 * the Schema then, for its `CodecError`. So the Schema stays the definition and
 * the error path, and this is a fast path in front of it.
 *
 * It is the floor of "validate every field" in plain JavaScript: what is left
 * of the gap to viem here is the cost of validating, not of Schema.
 */
import { isHexOf } from "./shapes.ts";

/** Thrown inside, caught at the top: a field this path does not take. */
const REFUSED = Symbol("refused");
const refuse = (): never => {
  throw REFUSED;
};

type Obj = Record<string, unknown>;

const object = (value: unknown): Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Obj) : refuse();
const array = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : refuse());

const hash = (value: unknown): string =>
  isHexOf(value, 66, true) ? value.toLowerCase() : refuse();
const hex = (value: unknown): string => (isHexOf(value, -1, true) ? value.toLowerCase() : refuse());
const address = (value: unknown): string =>
  isHexOf(value, 42, true) ? value.toLowerCase() : refuse();
const digits = (value: string) => (value === "0x" ? "0x0" : value);
const quantity = (value: unknown): bigint =>
  isHexOf(value, -1) ? BigInt(digits(value)) : refuse();
const quantityNumber = (value: unknown): number => {
  if (!isHexOf(value, -1)) return refuse();
  const number = Number(digits(value));
  return number <= Number.MAX_SAFE_INTEGER ? number : refuse();
};
const number = (value: unknown): number => (typeof value === "number" ? value : refuse());

/** `Schema.NullOr`: the key is required, `null` stays `null`. */
const nullOr = <A>(value: unknown, decode: (value: unknown) => A): A | null =>
  value === null ? null : decode(value);

/** `nullish(…)`: an absent, `undefined` or `null` value leaves the key out. */
const setNullish = <A>(out: Obj, key: string, value: unknown, decode: (value: unknown) => A) => {
  if (value !== undefined && value !== null) out[key] = decode(value);
};

/** `emptyIfAbsent(…)`: an absent or `null` list is an empty one. */
const listOr = <A>(value: unknown, decode: (value: unknown) => A): Array<A> =>
  value === undefined || value === null ? [] : array(value).map(decode);

const unpadded = (wire: string) => wire.replace(/^0x0+(?=[0-9a-fA-F])/, "0x");
const TYPES: Readonly<Record<string, string>> = {
  "0x0": "legacy",
  "0x1": "eip2930",
  "0x2": "eip1559",
  "0x3": "eip4844",
  "0x4": "eip7702",
};

const accessListEntry = (value: unknown) => {
  const entry = object(value);
  return { address: address(entry.address), storageKeys: array(entry.storageKeys).map(hash) };
};

const authorization = (value: unknown) => {
  const entry = object(value);
  return {
    chainId: quantityNumber(entry.chainId),
    nonce: quantityNumber(entry.nonce),
    address: address(entry.address),
    yParity: quantityNumber(entry.yParity),
    r: hex(entry.r),
    s: hex(entry.s),
  };
};

const withdrawal = (value: unknown) => {
  const entry = object(value);
  return {
    index: quantity(entry.index),
    validatorIndex: quantity(entry.validatorIndex),
    address: address(entry.address),
    amount: quantity(entry.amount),
  };
};

/** The fields every transaction has, in the order of the schema. */
const base = (tx: Obj, out: Obj, toRequired: boolean) => {
  out.hash = hash(tx.hash);
  out.from = address(tx.from);
  out.to = toRequired ? address(tx.to) : nullOr(tx.to, address);
  out.nonce = quantityNumber(tx.nonce);
  out.gas = quantity(tx.gas);
  out.value = quantity(tx.value);
  out.input = hex(tx.input);
  out.blockHash = nullOr(tx.blockHash, hash);
  out.blockNumber = nullOr(tx.blockNumber, quantity);
  setNullish(out, "blockTimestamp", tx.blockTimestamp, quantity);
  out.transactionIndex = nullOr(tx.transactionIndex, quantityNumber);
  out.r = hex(tx.r);
  out.s = hex(tx.s);
  setNullish(out, "v", tx.v, quantity);
};

const envelope = (tx: Obj, out: Obj) => {
  out.chainId = quantityNumber(tx.chainId);
  setNullish(out, "yParity", tx.yParity, quantityNumber);
  out.accessList = listOr(tx.accessList, accessListEntry);
};

const fees = (tx: Obj, out: Obj) => {
  out.maxFeePerGas = quantity(tx.maxFeePerGas);
  out.maxPriorityFeePerGas = quantity(tx.maxPriorityFeePerGas);
  setNullish(out, "gasPrice", tx.gasPrice, quantity);
};

const transaction = (value: unknown): Obj => {
  const tx = object(value);
  const wire = tx.type;
  // a type this path does not know, or no string: the schema decides
  const name =
    wire === undefined ? "legacy" : typeof wire === "string" ? TYPES[unpadded(wire)] : undefined;
  const out: Obj = {};
  switch (name) {
    case "legacy":
      base(tx, out, false);
      out.type = "legacy";
      out.gasPrice = quantity(tx.gasPrice);
      setNullish(out, "chainId", tx.chainId, quantityNumber);
      return out;
    case "eip2930":
      base(tx, out, false);
      envelope(tx, out);
      out.type = "eip2930";
      out.gasPrice = quantity(tx.gasPrice);
      return out;
    case "eip1559":
      base(tx, out, false);
      envelope(tx, out);
      fees(tx, out);
      out.type = "eip1559";
      return out;
    case "eip4844":
      base(tx, out, true);
      envelope(tx, out);
      fees(tx, out);
      out.type = "eip4844";
      out.maxFeePerBlobGas = quantity(tx.maxFeePerBlobGas);
      out.blobVersionedHashes = array(tx.blobVersionedHashes).map(hash);
      return out;
    case "eip7702":
      base(tx, out, true);
      envelope(tx, out);
      fees(tx, out);
      out.type = "eip7702";
      out.authorizationList = array(tx.authorizationList).map(authorization);
      return out;
    default:
      return refuse();
  }
};

const fullBlock = (value: unknown): Obj => {
  const block = object(value);
  const out: Obj = {};
  out.hash = nullOr(block.hash, hash);
  out.parentHash = hash(block.parentHash);
  out.sha3Uncles = hash(block.sha3Uncles);
  out.miner = nullOr(block.miner, address);
  out.stateRoot = hash(block.stateRoot);
  out.transactionsRoot = hash(block.transactionsRoot);
  out.receiptsRoot = hash(block.receiptsRoot);
  out.logsBloom = nullOr(block.logsBloom, hex);
  setNullish(out, "difficulty", block.difficulty, quantity);
  out.number = nullOr(block.number, quantity);
  out.gasLimit = quantity(block.gasLimit);
  out.gasUsed = quantity(block.gasUsed);
  out.timestamp = quantity(block.timestamp);
  out.extraData = hex(block.extraData);
  setNullish(out, "mixHash", block.mixHash, hash);
  setNullish(out, "nonce", block.nonce, hex);
  setNullish(out, "totalDifficulty", block.totalDifficulty, quantity);
  setNullish(out, "baseFeePerGas", block.baseFeePerGas, quantity);
  setNullish(out, "withdrawalsRoot", block.withdrawalsRoot, hash);
  setNullish(out, "blobGasUsed", block.blobGasUsed, quantity);
  setNullish(out, "excessBlobGas", block.excessBlobGas, quantity);
  setNullish(out, "parentBeaconBlockRoot", block.parentBeaconBlockRoot, hash);
  setNullish(out, "requestsHash", block.requestsHash, hash);
  setNullish(out, "blockAccessListHash", block.blockAccessListHash, hash);
  setNullish(out, "slotNumber", block.slotNumber, quantity);
  out.size = quantity(block.size);
  out.uncles = array(block.uncles).map(hash);
  setNullish(out, "withdrawals", block.withdrawals, (list) => array(list).map(withdrawal));
  out.transactions = array(block.transactions).map(transaction);
  return out;
};

const log = (value: unknown): Obj => {
  const entry = object(value);
  const out: Obj = {
    address: address(entry.address),
    topics: array(entry.topics).map(hash),
    data: hex(entry.data),
    blockHash: nullOr(entry.blockHash, hash),
    blockNumber: nullOr(entry.blockNumber, quantity),
  };
  setNullish(out, "blockTimestamp", entry.blockTimestamp, quantity);
  out.transactionHash = nullOr(entry.transactionHash, hash);
  out.transactionIndex = nullOr(entry.transactionIndex, quantityNumber);
  out.logIndex = nullOr(entry.logIndex, quantityNumber);
  if (entry.removed !== undefined) {
    out.removed = typeof entry.removed === "boolean" ? entry.removed : refuse();
  }
  return out;
};

const STATUS: Readonly<Record<string, string>> = { "0x1": "success", "0x0": "reverted" };

const receipt = (value: unknown): Obj => {
  const entry = object(value);
  const out: Obj = {};
  setNullish(out, "type", entry.type, (type) => {
    if (typeof type !== "string") return refuse();
    // a type with no name is its type byte, lowercased
    return TYPES[unpadded(type)] ?? hex(type);
  });
  setNullish(out, "status", entry.status, (status) =>
    typeof status === "string" ? (STATUS[unpadded(status)] ?? refuse()) : refuse(),
  );
  setNullish(out, "root", entry.root, hash);
  out.transactionHash = hash(entry.transactionHash);
  out.transactionIndex = quantityNumber(entry.transactionIndex);
  out.blockHash = hash(entry.blockHash);
  out.blockNumber = quantity(entry.blockNumber);
  out.from = address(entry.from);
  out.to = nullOr(entry.to, address);
  setNullish(out, "contractAddress", entry.contractAddress, address);
  out.cumulativeGasUsed = quantity(entry.cumulativeGasUsed);
  out.gasUsed = quantity(entry.gasUsed);
  setNullish(out, "effectiveGasPrice", entry.effectiveGasPrice, quantity);
  setNullish(out, "blobGasUsed", entry.blobGasUsed, quantity);
  setNullish(out, "blobGasPrice", entry.blobGasPrice, quantity);
  out.logs = array(entry.logs).map(log);
  out.logsBloom = hex(entry.logsBloom);
  return out;
};

const feeHistory = (value: unknown): Obj => {
  const entry = object(value);
  const out: Obj = {
    oldestBlock: quantity(entry.oldestBlock),
    baseFeePerGas: listOr(entry.baseFeePerGas, quantity),
    gasUsedRatio: listOr(entry.gasUsedRatio, number),
  };
  setNullish(out, "reward", entry.reward, (rows) =>
    array(rows).map((row) => array(row).map(quantity)),
  );
  setNullish(out, "baseFeePerBlobGas", entry.baseFeePerBlobGas, (list) =>
    array(list).map(quantity),
  );
  setNullish(out, "blobGasUsedRatio", entry.blobGasUsedRatio, (list) => array(list).map(number));
  return out;
};

/** A decoder that gives `undefined` where the schema has to be asked. */
const guarded =
  <A>(decode: (value: unknown) => A) =>
  (value: unknown): A | undefined => {
    try {
      return decode(value);
    } catch (error) {
      if (error === REFUSED) return undefined;
      throw error;
    }
  };

export const hand = {
  getBlockFull: guarded((value) => nullOr(value, fullBlock)),
  getBlockReceipts: guarded((value) => nullOr(value, (list) => array(list).map(receipt))),
  getLogs: guarded((value) => array(value).map(log)),
  feeHistory: guarded(feeHistory),
  getTransaction: guarded((value) => nullOr(value, transaction)),
  getTransactionReceipt: guarded((value) => nullOr(value, receipt)),
};

/** The values alone, for the per-value groups. */
export const handPrimitives = {
  hash: guarded(hash),
  hex: guarded(hex),
  address: guarded(address),
  quantity: guarded(quantity),
  quantityNumber: guarded(quantityNumber),
};
