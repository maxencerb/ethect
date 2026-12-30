/**
 * Why an operation was refused. A bundler runs the checks of the entry point before it takes an
 * operation, and adds its own. It says what is wrong in three places, read in this order:
 *
 * ```text
 * the code of the entry point     "AA21 didn't pay prefund", in the message of the answer
 * the code of the answer          -32500 to -32508 (ERC-7769)
 * the words of the bundler        "maxFeePerGas is 1 but must be at least 2"
 * ```
 *
 * The last comes before the general -32500, which says no more than that validation failed.
 */
import { Data, Option, Predicate } from "effect";
import type * as Chain from "../../chain/Chain.ts";
import type { RpcError } from "../../errors/RpcError.ts";
import { plainly } from "../../internal/quoted.ts";
import { unserved } from "../../internal/unserved.ts";
import * as Hex from "../../primitives/Hex.ts";
import { SignerError } from "../../signer/errors.ts";
import type { On, Unsigned } from "../UserOperation.ts";

/**
 * What was wrong with an operation.
 *
 * - `CannotPay`: the account has too little ether for its gas (AA21).
 * - `Signature`: the account does not accept the signature (AA24).
 * - `Nonce`: another operation has the nonce, in a block or on its way to one (AA25).
 * - `Deployment`: the account could not be deployed, is there already, or is not there and nothing
 *   deploys it (AA10 to AA20). Or it runs another contract than the one it is taken for (EIP-7702).
 * - `Validation`: the account reverted while it checked the operation (AA23).
 * - `Expired`: the operation, or what its paymaster signed, is no longer valid or not yet: by the
 *   time (AA22, AA32), or by the number of the block (AA27, AA37, from entry point 0.9).
 * - `Paymaster`: the paymaster does not pay for it (AA30 to AA35, AA50).
 * - `Gas`: a gas limit is too low, or too high for the bundler (AA26, AA36, AA40 to AA51, AA95).
 * - `Fees`: it pays less per gas than the bundler takes, or so much more that it is a mistake.
 * - `Rules`: the account or the paymaster does what no bundler lets it do while it checks an
 *   operation (ERC-7562), or was throttled for it.
 * - `Other`: anything else. The message says what the bundler said.
 */
export type Reason =
  | { readonly _tag: "CannotPay" }
  | { readonly _tag: "Signature" }
  | { readonly _tag: "Nonce" }
  | { readonly _tag: "Deployment" }
  | { readonly _tag: "Validation" }
  | { readonly _tag: "Expired" }
  | { readonly _tag: "Paymaster" }
  | { readonly _tag: "Gas" }
  | { readonly _tag: "Fees" }
  | { readonly _tag: "Rules" }
  | { readonly _tag: "Other" };

/**
 * An operation was refused, by the bundler, by the entry point it was tried on, by the paymaster,
 * or before anybody was asked. A previous send of the same operation can still run. Wait for
 * that one before preparing the calls again.
 */
export class UserOperationRefused extends Data.TaggedError("UserOperationRefused")<{
  readonly reason: Reason;
  /** What is wrong, with the account and the chain, for a person to act on. */
  readonly message: string;
  /** The code of the entry point, as `"AA21"`, when the answer has one. */
  readonly code?: string;
  /** What the account or the paymaster reverted with, when the answer has it. */
  readonly data?: Hex.Hex;
  /** The answer. */
  readonly cause?: RpcError;
}> {}

const byCode: Readonly<Record<string, Reason["_tag"]>> = {
  AA10: "Deployment",
  AA13: "Deployment",
  AA14: "Deployment",
  AA15: "Deployment",
  AA20: "Deployment",
  AA21: "CannotPay",
  AA22: "Expired",
  AA23: "Validation",
  AA24: "Signature",
  AA25: "Nonce",
  AA26: "Gas",
  AA27: "Expired",
  AA30: "Paymaster",
  AA31: "Paymaster",
  AA32: "Expired",
  AA33: "Paymaster",
  AA34: "Paymaster",
  AA35: "Paymaster",
  AA36: "Gas",
  AA37: "Expired",
  AA40: "Gas",
  AA41: "Gas",
  AA50: "Paymaster",
  AA51: "Gas",
  AA94: "Gas",
  AA95: "Gas",
};

const byAnswer: Partial<Record<RpcError["reason"]["_tag"], Reason["_tag"]>> = {
  PaymasterRejected: "Paymaster",
  ForbiddenOpcode: "Rules",
  OperationExpired: "Expired",
  Throttled: "Rules",
  StakeTooLow: "Rules",
  OperationSignatureInvalid: "Signature",
  PaymasterDepositTooLow: "Paymaster",
};

/**
 * What the two open bundlers, Alto and Rundler, write of a number they refuse. Read before the
 * code of the answer: Rundler has one code for fees that are too low and for an account it
 * throttles.
 */
const byNumber: ReadonlyArray<readonly [Reason["_tag"], RegExp]> = [
  ["CannotPay", /sender balance/i],
  ["Nonce", /underpriced|account nonce/i],
  ["Gas", /verificationGas|callGas|gas limit/i],
  ["Fees", /feePerGas|maximum cost/i],
];

/** What they write of the rest, where the code of the answer says nothing. */
const byWords: ReadonlyArray<readonly [Reason["_tag"], RegExp]> = [
  ["Paymaster", /paymaster/i],
  ["Deployment", /initCode|factory|is not a contract/i],
  ["Signature", /signature/i],
  ["Expired", /expire/i],
  // what Rundler looks at before it runs an operation: nothing better is known of the rest
  ["Other", /precheck failed/i],
];

const matching = (rows: typeof byWords, message: string): Reason["_tag"] | undefined =>
  rows.find(([, words]) => words.test(message))?.[0];

/** What Rundler says before it asks the entry point, which would say AA10: the account is there. */
const IS_THERE = /is an existing contract, but initCode is nonempty/;

const codeIn = (message: string): string | undefined =>
  /\bAA\d\d\b/.exec(message)?.[0] ?? (IS_THERE.test(message) ? "AA10" : undefined);

/** What is wrong, by what a bundler is known to say. `undefined` when it says something else. */
const tagOf = (
  { message, reason }: RpcError,
  code: string | undefined,
): Reason["_tag"] | undefined =>
  (code === undefined ? undefined : byCode[code]) ??
  matching(byNumber, message) ??
  byAnswer[reason._tag] ??
  matching(byWords, message) ??
  // what is left of the answers that say validation failed, and no more
  (reason._tag === "EntryPointRejected" ? "Validation" : undefined);

/** The words of the bundler. Some say what is wrong in the data, and "Invalid params" before it. */
const wordsOf = ({ message, data }: RpcError): string =>
  Predicate.isString(data) && !Hex.isHex(data) && !message.includes(data)
    ? `${message}: ${plainly(data)}`
    : message;

/** What a contract reverted with, as Rundler gives it, or as the data itself. */
const revertedWith = ({ data }: RpcError): Hex.Hex | undefined => {
  const value = Predicate.hasProperty(data, "revertData") ? data.revertData : data;
  return Predicate.isString(value) && Hex.isHex(value) && value !== "0x" ? value : undefined;
};

/** An operation, where it runs, and what its account can pay with when somebody read it. */
export interface About extends On {
  readonly operation: Unsigned;
  readonly chain: Chain.Chain | undefined;
}

/** The most an operation costs its account: every gas limit, at the price it gives. */
export const mostOf = (operation: Unsigned): bigint =>
  (operation.callGasLimit + operation.verificationGasLimit + operation.preVerificationGas) *
  operation.maxFeePerGas;

/** An amount to three digits, for a person: what is needed is rounded up, what is held down. */
const amount = (value: bigint, mode: "ceil" | "floor", chain: Chain.Chain | undefined): string => {
  const { symbol, decimals } = chain?.nativeCurrency ?? { symbol: "ETH", decimals: 18 };
  const unit = 10n ** BigInt(Math.max(0, value.toString().length - 3));
  const rounded = ((mode === "ceil" ? value + unit - 1n : value) / unit) * unit;
  const digits = rounded.toString().padStart(decimals + 1, "0");
  const point = digits.length - decimals;
  const fraction = digits.slice(point).replace(/0+$/, "");
  return `${digits.slice(0, point)}${fraction && `.${fraction}`} ${symbol}`;
};

const said = ({ reason, code }: Said, about: About, held: bigint | undefined): string => {
  const { operation, chain, chainId } = about;
  const { sender, nonce, factory, paymaster } = operation;
  const where = chain?.name ?? `chain ${chainId}`;
  switch (reason._tag) {
    case "CannotPay": {
      const most = mostOf(operation);
      const has = held === undefined ? undefined : amount(held, "floor", chain);
      // an estimate that was refused leaves no gas to count
      if (most === 0n) {
        return `The account ${sender} cannot pay for this operation on ${where}${has === undefined ? "" : `, with the ${has} it has`}`;
      }
      const needs = `needs up to ${amount(most, "ceil", chain)}`;
      return has === undefined
        ? `The account ${sender} cannot pay for this operation on ${where}, which ${needs}`
        : `The account ${sender} has ${has} on ${where}, and this operation ${needs}`;
    }
    case "Signature":
      return `The account ${sender} does not accept the signature: what signed is not its owner`;
    case "Nonce":
      return `Another operation of the account ${sender} has the nonce ${nonce}`;
    case "Deployment":
      if (code === "AA10") return `The account ${sender} is on ${where} already, or about to be`;
      return factory === undefined
        ? `The account ${sender} is not on ${where}, and nothing in the operation deploys it`
        : `The factory ${factory} did not deploy the account ${sender} on ${where}`;
    case "Validation":
      return `The account ${sender} reverted while it checked the operation`;
    case "Expired":
      return "What was signed for the operation is no longer valid, or not yet: prepare it again";
    case "Paymaster":
      return `The paymaster ${paymaster ?? "of the operation"} does not pay for it`;
    case "Gas":
      return "A gas limit of the operation is not one the bundler or the entry point accepts";
    case "Fees":
      return `The bundler does not take what the operation pays per gas: up to ${operation.maxFeePerGas} wei, with a tip of ${operation.maxPriorityFeePerGas}`;
    case "Rules":
      return `The account ${sender}, or its paymaster, does what bundlers forbid (ERC-7562)`;
    case "Other":
      return "The bundler refused the operation";
  }
};

type Said = Pick<UserOperationRefused, "reason" | "code">;

/** The refusal an answer is, once it is known to be one. */
export const read = (cause: RpcError, about: About, held?: bigint): UserOperationRefused => {
  const code = codeIn(cause.message);
  const reason: Reason = { _tag: tagOf(cause, code) ?? "Other" };
  const data = revertedWith(cause);
  return new UserOperationRefused({
    reason,
    message: `${said({ reason, ...(code !== undefined && { code }) }, about, held)} (the bundler said: ${wordsOf(cause)})`,
    ...(code !== undefined && { code }),
    ...(data !== undefined && { data }),
    cause,
  });
};

/**
 * Whether an answer is about the operation. A bundler that lacks the method, that has too many
 * requests or that is broken says nothing of it, unless it repeats what the entry point said.
 */
export const isRefusal = (error: RpcError): boolean =>
  codeIn(error.message) !== undefined ||
  (!unserved(error) &&
    error.reason._tag !== "LimitExceeded" &&
    error.reason._tag !== "RateLimited" &&
    error.reason._tag !== "InternalError");

/**
 * The codes that say an operation was not taken: those of ERC-7769, and of a request it cannot be.
 */
const CERTAIN: ReadonlySet<RpcError["reason"]["_tag"]> = new Set([
  "EntryPointRejected",
  "PaymasterRejected",
  "ForbiddenOpcode",
  "OperationExpired",
  "Throttled",
  "StakeTooLow",
  "AggregatorNotSupported",
  "OperationSignatureInvalid",
  "PaymasterDepositTooLow",
  "ExecutionReverted",
  "ParseError",
  "InvalidRequest",
  "InvalidParams",
]);

/**
 * What Rundler says with a code of its own, of an operation it did not take. It is the only one:
 * all else it refuses, and all that Alto does, has one of the codes above.
 */
const PRECHECK = /^precheck failed: /;

/**
 * Whether the answer to an operation that was sent says that it was not taken. A bundler that
 * breaks may have taken it first. So may the one behind a gateway that says, in words of its own,
 * that a request expired: words that only sound like a refusal are none.
 */
export const isCertain = (error: RpcError): boolean =>
  unserved(error) ||
  CERTAIN.has(error.reason._tag) ||
  codeIn(error.message) !== undefined ||
  PRECHECK.test(error.message);

/** The failure of a signer whose operation was refused: a `SignerError`, that holds why. */
class SignerRefused extends SignerError {
  readonly refusal: UserOperationRefused;
  constructor(refusal: UserOperationRefused) {
    const { message, cause } = refusal;
    super({ reason: { _tag: "Unknown" }, message, ...(cause !== undefined && { cause }) });
    this.refusal = refusal;
  }
}

export const asSignerError = (refusal: UserOperationRefused): SignerError =>
  new SignerRefused(refusal);

/**
 * The refusal behind a failure of `Tx.send` with a smart account: `Tx.send` fails with a
 * `SignerError` for every signer, and this one says why. None for a failure of another kind, and
 * for one read back from JSON, which has kept its message alone.
 */
export const reasonOf = (error: SignerError): Option.Option<UserOperationRefused> =>
  error instanceof SignerRefused ? Option.some(error.refusal) : Option.none();
