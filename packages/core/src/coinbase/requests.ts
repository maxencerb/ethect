/**
 * What a page asks of the wallet: the methods that the person decides, those that the wallet does not
 * have, and what a request says of its chain. `provider.ts` answers each of them.
 */
import { Equal, Option, Predicate, Schema } from "effect";
import * as Quantity from "../primitives/Quantity.ts";
import * as Wallet from "../rpc/namespaces/Wallet.ts";
import { type Failure, unsupported } from "./failures.ts";

/** The id of a chain, as the wire has it. */
export const idOf = Schema.decodeUnknownOption(Quantity.numberSchema);

export interface Request {
  readonly method: string;
  readonly params?: unknown;
}

/** What the person decides. */
export const PERSON = new Set([
  "eth_requestAccounts",
  "wallet_connect",
  "personal_sign",
  "personal_ecRecover",
  "eth_ecRecover",
  "eth_signTypedData",
  "eth_signTypedData_v1",
  "eth_signTypedData_v3",
  "eth_signTypedData_v4",
  "eth_signTransaction",
  "eth_sendTransaction",
  "wallet_sendCalls",
  "wallet_showCallsStatus",
  "wallet_sign",
  "wallet_switchEthereumChain",
  "wallet_addEthereumChain",
  "wallet_watchAsset",
  "wallet_grantPermissions",
  "wallet_addSubAccount",
]);

export const CONNECTS = new Set(["eth_requestAccounts", "wallet_connect"]);

/** What the wallet sends once the person approves, whether the page still hears it or not. */
export const PAYS = new Set(["eth_sendTransaction", "wallet_sendCalls"]);

/** What is worth nothing once nobody waits for it. A transaction is not in it: it may be sent. */
export const PASSING = new Set([
  ...CONNECTS,
  "personal_sign",
  "eth_signTypedData",
  "eth_signTypedData_v1",
  "eth_signTypedData_v3",
  "eth_signTypedData_v4",
  "wallet_sign",
]);

/** What this wallet does not have. */
const ABSENT = new Set(["eth_sign", "eth_signTypedData_v2", "eth_subscribe", "eth_unsubscribe"]);

/** What a transaction may say: the wallet decides the rest of it. */
const FIELDS = new Set(["from", "to", "data", "input", "value", "chainId", "type"]);

/** The first of the params, which holds a transaction, or a batch. */
export const first = (params: unknown): unknown => (Array.isArray(params) ? params[0] : undefined);

const set = (value: unknown): ReadonlyArray<string> =>
  Predicate.isObject(value)
    ? Object.entries(value).flatMap(([key, field]) => (field == null ? [] : [key]))
    : [];

/** Why the wallet cannot do what was asked, before it is asked. */
export const refusal = ({ method, params }: Request): Failure | undefined => {
  if (ABSENT.has(method)) return unsupported(`Coinbase Wallet does not have the method ${method}`);
  const asked = first(params);
  const calls =
    method === "eth_sendTransaction"
      ? [asked]
      : method === "wallet_sendCalls" && Predicate.hasProperty(asked, "calls")
        ? asked.calls
        : [];
  if (Array.isArray(calls) && calls.some((call) => !set(call).includes("to"))) {
    return unsupported("Coinbase Wallet does not send a call without `to`: it creates no contract");
  }
  const stray =
    method === "eth_sendTransaction" ? set(asked).find((field) => !FIELDS.has(field)) : undefined;
  return stray === undefined
    ? undefined
    : unsupported(`Coinbase Wallet decides \`${stray}\` itself: a transaction cannot set it`);
};

const switched = Schema.decodeUnknownOption(Wallet.switchEthereumChain.params);

/** The chain a request asks to go to, when that is what it asks. */
export const chainAsked = ({ method, params }: Request): number | undefined =>
  method === "wallet_switchEthereumChain"
    ? Option.getOrUndefined(Option.map(switched(params), ([{ chainId }]) => chainId))
    : undefined;

/** The chain a payment names, when it names one. */
export const chainNamed = ({ method, params }: Request): number | undefined => {
  const asked = first(params);
  return PAYS.has(method) && Predicate.hasProperty(asked, "chainId")
    ? Option.getOrUndefined(idOf(asked.chainId))
    : undefined;
};

/** Whether two connections ask for the same thing. */
export const isSame = (one: Request, other: Request) =>
  one.method === other.method &&
  (one.method === "eth_requestAccounts" || Equal.equals(one.params, other.params));
