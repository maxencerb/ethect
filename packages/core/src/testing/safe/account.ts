/**
 * The account of a Safe on a test node: the code of `contracts/TestSafe.sol` at its address, and
 * what the owners do with it.
 *
 * ```text
 * place      eth_getCode, anvil_setCode. The code it had is put back when the scope closes
 * execute    eth_accounts. An owner the node has not unlocked: anvil_impersonateAccount, and an
 *            ether to pay the gas with when they have less
 *            eth_sendTransaction { from: the owner, to: the Safe, data: execute(hash, calls, keep) }
 *            eth_getTransactionReceipt, until it is in a block: the node answers with the hash
 *            before that. Not waited for on a node that does not mine by itself, which
 *            anvil_getAutomine and anvil_getMiningPaused say
 * standing   eth_getTransactionReceipt, and what the account told in its logs
 * sign       anvil_setStorageAt: the account says the signature of a digest is good
 * ```
 */
import { Effect, type Scope } from "effect";
import * as Bytes from "../../crypto/bytes.ts";
import { ask } from "../../internal/ask.ts";
import { runtime } from "../../internal/bytecode/TestSafe.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { impersonateAccount } from "../../rpc/namespaces/anvil/accounts.ts";
import { getAutomine, getMiningPaused } from "../../rpc/namespaces/anvil/mining.ts";
import { setBalance, setCode, setStorageAt } from "../../rpc/namespaces/anvil/state.ts";
import { accounts } from "../../rpc/namespaces/eth/client.ts";
import { sendTransaction } from "../../rpc/namespaces/eth/sending.ts";
import { getBalance, getCode } from "../../rpc/namespaces/eth/state.ts";
import { getTransactionReceipt } from "../../rpc/namespaces/eth/transactions.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { pack, type Packed } from "../../tx/simulate/pack.ts";

/** `execute(bytes32,bytes,bool)`, and the event of calls that failed in a transaction that did not. */
const EXECUTE = Hash.keccak256Utf8("execute(bytes32,bytes,bool)").slice(0, 10);
const FAILURE = Hash.keccak256Utf8("ExecutionFailure(bytes32,uint256)");

/** Enough for any calls of a test. An estimate would fail for calls that revert. */
const GAS = 16_000_000n;
const ETHER = 10n ** 18n;

const word = (value: bigint | number | string): string =>
  (typeof value === "string" ? value.slice(2) : value.toString(16)).padStart(64, "0");

/** Puts the code of a Safe at an address, for as long as the scope. */
export const place = (
  address: Address.Address,
): Effect.Effect<void, Error, Transport | Scope.Scope> =>
  Effect.acquireRelease(
    Effect.tap(ask(getCode(address, "latest")), () => ask(setCode(address, runtime))),
    // the node may be gone already: there is nothing left to put back then
    (own) => Effect.ignore(ask(setCode(address, own))),
  );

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
  const head = [safeTxHash, 96, keep ? 1 : 0, Hex.size(packed)].map(word).join("");
  const data: Hex.Hex = `0x${EXECUTE.slice(2)}${head}${bytes}`;
  const hash = yield* ask(sendTransaction({ from: owner, to: safe, data, gas: GAS }));
  yield* mined(hash);
  return hash;
});

/** What became of the transaction of an execution. One that reverted, or is not mined, used nothing up. */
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
): Effect.Effect<void, Error, Transport> => {
  // the slot of a key of the first variable of the contract, which is a mapping
  const slot = Hash.keccak256(Bytes.fromDigits(`${digest.slice(2)}${word(0)}`));
  return Effect.asVoid(
    ask(setStorageAt(safe, slot, Hash.keccak256(Bytes.fromDigits(signature, 2)))),
  );
};
