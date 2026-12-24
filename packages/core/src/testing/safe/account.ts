/**
 * The account of a Safe on a test node: the code of `contracts/TestSafe.sol` at its address, and
 * what the owners do with it.
 *
 * ```text
 * free       eth_getCode, until an address has none
 * place      eth_getCode, anvil_setCode. The code it had is put back when the scope closes
 *            anvil_setStorageAt: its owners and its threshold
 *            eth_getStorageAt: its nonce, which goes on where an earlier Safe of the address left it
 * execute    eth_accounts. An owner the node has not unlocked: anvil_impersonateAccount, and an
 *            ether to pay the gas with when they have less
 *            eth_sendTransaction { from: the owner, to: the Safe, data: execute(hash, calls, keep) }
 *            eth_getTransactionReceipt, until it is in a block: the node answers with the hash
 *            before that. Not waited for on a node that does not mine by itself, which
 *            anvil_getAutomine and anvil_getMiningPaused say
 * standing   eth_getTransactionReceipt, and what the account told in its logs
 * approve    eth_signTypedData_v4, for an owner whose key the node has
 *            anvil_setStorageAt for any other: the account says that they approved the hash
 * sign       anvil_setStorageAt: the account says the signature of a digest is good
 * ```
 */
import { Effect, Result, type Scope } from "effect";
import * as Bytes from "../../crypto/bytes.ts";
import { ask } from "../../internal/ask.ts";
import { runtime } from "../../internal/bytecode/TestSafe.ts";
import { word } from "../../internal/integer.ts";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { impersonateAccount } from "../../rpc/namespaces/anvil/accounts.ts";
import { getAutomine, getMiningPaused } from "../../rpc/namespaces/anvil/mining.ts";
import { setBalance, setCode, setStorageAt } from "../../rpc/namespaces/anvil/state.ts";
import { accounts } from "../../rpc/namespaces/eth/client.ts";
import { sendTransaction, signTypedDataV4 } from "../../rpc/namespaces/eth/sending.ts";
import { getBalance, getCode, getStorageAt } from "../../rpc/namespaces/eth/state.ts";
import { getTransactionReceipt } from "../../rpc/namespaces/eth/transactions.ts";
import { typedData } from "../../safe/hash.ts";
import type * as Safe from "../../safe/Safe.ts";
import { toJson } from "../../signer/wallet/typedData.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { pack, type Packed } from "../../tx/simulate/pack.ts";

/**
 * `execute(bytes32,bytes,bool)`, and the event of calls that failed in a transaction that did not.
 */
const EXECUTE = Hash.keccak256Utf8("execute(bytes32,bytes,bool)").slice(0, 10);
const FAILURE = Hash.keccak256Utf8("ExecutionFailure(bytes32,uint256)");

/** Enough for any calls of a test. An estimate would fail for calls that revert. */
const GAS = 16_000_000n;
const ETHER = 10n ** 18n;

/** A word of the storage: a number, or the digits of an address or of a hash. */
const stored = (value: bigint | number | Hex.Hex): string =>
  word(typeof value === "string" ? BigInt(value) : value);

/** The slots of the contract, in the order of its variables. */
const SIGNATURES = 0;
const NONCE = 1;
const THRESHOLD = 2;
const OWNERS = 3;
const APPROVED = 4;

/** Where a mapping has the value of a key. */
const slotOf = (key: Hex.Hex, mapping: number | Hex.Hex): Hash.Hash =>
  Hash.keccak256(Bytes.fromDigits(`${stored(key)}${stored(mapping)}`));

const store = (safe: Address.Address, slot: bigint | Hex.Hex, value: bigint | number | Hex.Hex) =>
  ask(setStorageAt(safe, `0x${stored(slot)}`, `0x${stored(value)}`));

/** An address for a Safe of these owners that has no code yet: two Safes on one node are two. */
export const free = Effect.fnUntraced(function* (
  owners: ReadonlyArray<Address.Address>,
  threshold: number,
): Effect.fn.Return<Address.Address, Error, Transport> {
  for (let salt = 0; ; salt++) {
    const hash = Hash.keccak256Utf8(`${threshold} of ${owners.join()}, ${salt}`);
    const address = Address.makeUnsafe(`0x5afe${hash.slice(2, 38)}`);
    if ((yield* ask(getCode(address, "latest"))) === "0x") return address;
  }
});

/** Puts the code of a Safe at an address, for as long as the scope, and gives its nonce. */
export const place = Effect.fnUntraced(function* (
  address: Address.Address,
  owners: ReadonlyArray<Address.Address>,
  threshold: number,
): Effect.fn.Return<number, Error, Transport | Scope.Scope> {
  yield* Effect.acquireRelease(
    Effect.tap(ask(getCode(address, "latest")), () => ask(setCode(address, runtime))),
    // the node may be gone already: there is nothing left to put back then
    (own) => Effect.ignore(ask(setCode(address, own))),
  );
  yield* store(address, BigInt(THRESHOLD), threshold);
  yield* store(address, BigInt(OWNERS), owners.length);
  const first = BigInt(Hash.keccak256(Bytes.fromDigits(word(OWNERS))));
  for (const [index, owner] of owners.entries()) {
    yield* store(address, first + BigInt(index), owner);
  }
  return Number(yield* ask(getStorageAt(address, `0x${word(NONCE)}`, "latest")));
});

/** A node that mines by itself, and did not put a transaction in a block. */
interface NotMined {
  readonly message: string;
}

/** Whether the node puts a transaction in a block as soon as it has it. */
const minesByItself = Effect.gen(function* () {
  return (yield* ask(getAutomine())) && !(yield* ask(getMiningPaused()));
});

/** 20 milliseconds of real time, as the node counts it: a test may hold the `Clock`. */
const pause = Effect.callback<void>((resume) => {
  const timer = setTimeout(() => resume(Effect.void), 20);
  return Effect.sync(() => clearTimeout(timer));
});

/** Waits for the block of a transaction, 5 seconds at least, on a node that mines by itself. */
const mined = Effect.fnUntraced(function* (
  hash: Hash.Hash,
): Effect.fn.Return<void, Error | NotMined, Transport> {
  for (let asked = 0; asked < 250; asked++) {
    if ((yield* ask(getTransactionReceipt(hash))) !== null) return;
    if (!(yield* minesByItself)) return;
    yield* pause;
  }
  return yield* Effect.fail({
    message: `The node mines by itself, and the transaction ${hash} is in no block after 5 seconds`,
  });
});

/**
 * Has an owner run calls as the Safe. `keep`: calls that fail are in a transaction that succeeds.
 * It is in a block when this is done, or in the pool of a node that does not mine by itself.
 */
export const execute = Effect.fnUntraced(function* (
  safe: Address.Address,
  owner: Address.Address,
  safeTxHash: Hash.Hash,
  calls: ReadonlyArray<Packed>,
  keep: boolean,
): Effect.fn.Return<Hash.Hash, Error | NotMined, Transport> {
  if (!(yield* ask(accounts())).includes(owner)) yield* ask(impersonateAccount(owner));
  if ((yield* ask(getBalance(owner, "latest"))) < ETHER) yield* ask(setBalance(owner, ETHER));
  const packed = pack(calls);
  const bytes = packed.slice(2).padEnd(Math.ceil(Hex.size(packed) / 32) * 64, "0");
  const head = `${safeTxHash.slice(2)}${[96, keep ? 1 : 0, Hex.size(packed)].map(word).join("")}`;
  const data: Hex.Hex = `0x${EXECUTE.slice(2)}${head}${bytes}`;
  const hash = yield* ask(sendTransaction({ from: owner, to: safe, data, gas: GAS }));
  yield* mined(hash);
  return hash;
});

/**
 * What became of the transaction of an execution. One that reverted, or is not mined, used nothing
 * up.
 */
export const standing = (
  hash: Hash.Hash,
): Effect.Effect<"executed" | "failed" | "none", Error, Transport> =>
  Effect.map(ask(getTransactionReceipt(hash)), (receipt) => {
    if (receipt?.status !== "success") return "none";
    return receipt.logs.some((log) => log.topics[0] === FAILURE) ? "failed" : "executed";
  });

/** Has the Safe say that a digest was signed, with this signature. */
export const sign = (
  safe: Address.Address,
  digest: Hash.Hash,
  signature: Hex.Hex,
): Effect.Effect<void, Error, Transport> =>
  Effect.asVoid(
    store(safe, slotOf(digest, SIGNATURES), Hash.keccak256(Bytes.fromDigits(signature, 2))),
  );

/**
 * Has an owner approve a transaction: with their signature when the node has their key, or else on
 * chain, where the Safe says it.
 */
export const approve = Effect.fnUntraced(function* (
  transaction: Safe.Transaction,
  owner: Address.Address,
): Effect.fn.Return<Safe.Confirmation | undefined, Error, Transport> {
  const text = toJson(typedData(transaction));
  if (Result.isSuccess(text) && (yield* ask(accounts())).includes(owner)) {
    return { owner, signature: yield* ask(signTypedDataV4(owner, text.success)) };
  }
  const { safe, safeTxHash } = transaction;
  yield* store(safe, slotOf(safeTxHash, slotOf(owner, APPROVED)), 1);
  return undefined;
});
