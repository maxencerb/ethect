/**
 * What an app asks, read before anybody sees it. What comes out is what is shown to the person, and
 * what is signed: the two are one object.
 *
 * | What an app sends                                   | What becomes of it                       |
 * | --------------------------------------------------- | ---------------------------------------- |
 * | an account that is not of the session on that chain | refused, 4100                            |
 * | no account                                          | the first one of the session on the chain |
 * | a transaction, a call or typed data for another chain | refused, -32602                        |
 * | `data` and `input` that differ                      | refused, -32602                          |
 * | an address with a wrong EIP-55 checksum, as `to`    | refused, -32602                          |
 * | a quantity of more than 256 bits                    | refused, -32602                          |
 * | a name in typed data that is no identifier          | refused, -32602: see `typedData.ts`      |
 * | blobs, authorizations, a type of another chain      | refused, 4200: they would be dropped     |
 * | a field of typed data that its types do not declare | taken out: it is not signed              |
 * | the fee and the nonce of a transaction to send      | not used: the wallet decides them        |
 * | the message of `personal_sign` in the second place  | read all the same                        |
 */
import { Option, Result, Schema } from "effect";
import * as Address from "@ethect/core/Address";
import type * as Call from "@ethect/core/Call";
import * as Hex from "@ethect/core/Hex";
import type * as Tx from "@ethect/core/Tx";
import * as AccessList from "@ethect/core/rpc/AccessList";
import type * as WalletCapabilities from "@ethect/core/rpc/WalletCapabilities";
import type { Refusal } from "../protocol/messages.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import * as Read from "../protocol/read.ts";
import { visible } from "../protocol/visible.ts";
import { codes, refusal } from "./codes.ts";
import { reads } from "./methods.ts";
import type { Ask } from "./service.ts";
import * as TypedData from "./typedData.ts";

/** Where a request is asked: the chain it names, and the accounts the session has there. */
export interface Place {
  readonly chainId: number;
  readonly accounts: ReadonlyArray<Address.Address>;
}

type Reading<A> = Result.Result<A, Refusal>;

const refuse = (code: number, message: string) => Result.fail(refusal(code, message));
const invalid = (message: string) => refuse(codes.invalidParams, message);

/** Bytes in hex, two digits each. */
const bytesOf = (value: unknown): Hex.Hex | undefined =>
  /^0x([0-9a-f]{2})*$/i.test(Read.text(value))
    ? (Read.text(value).toLowerCase() as Hex.Hex)
    : undefined;

/**
 * A quantity in hex, of 256 bits at most, or a JSON number. Digits in a text may be of either base:
 * they are none.
 */
const quantityOf = (value: unknown): bigint | undefined => {
  if (value === "0x") return 0n;
  if (/^0x[0-9a-f]+$/i.test(Read.text(value))) {
    const quantity = BigInt(Read.text(value));
    return quantity < 2n ** 256n ? quantity : undefined;
  }
  const count = Read.count(value);
  return count === undefined || count < 0 ? undefined : BigInt(count);
};

/** The account that signs: one the session has on the chain. */
const accountOf = (value: unknown, { accounts, chainId }: Place): Reading<Address.Address> => {
  const [first] = accounts;
  if (value === undefined || value === null) {
    return first === undefined
      ? refuse(codes.unauthorized, `This session has no account on chain ${chainId}`)
      : Result.succeed(first);
  }
  const account = Namespaces.addressOf(value);
  return account !== undefined && accounts.includes(account)
    ? Result.succeed(account)
    : refuse(
        codes.unauthorized,
        `This session has no account ${Read.short(value)} on chain ${chainId}`,
      );
};

/** Refuses what is for another chain than the one it is asked on. */
const onChain = (what: string, chainId: unknown, place: Place): Reading<void> =>
  (chainId ?? undefined) === undefined || Namespaces.chainOf(chainId) === place.chainId
    ? Result.succeed(undefined)
    : invalid(
        `${what} is for chain ${Read.short(chainId)}, and it is asked on chain ${place.chainId}`,
      );

// --- a message ---------------------------------------------------------------------------------

/**
 * Bytes as the text they are, with nothing hidden in it. There is none for bytes that are no UTF-8.
 */
const textOf = (message: Hex.Hex): string | undefined =>
  Option.getOrUndefined(
    Option.liftThrowable(() => {
      const bytes = Uint8Array.from(message.slice(2).match(/../g) ?? [], (byte) =>
        Number.parseInt(byte, 16),
      );
      return visible(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
    })(),
  );

const messageOf = (params: unknown, place: Place): Reading<Ask> => {
  const [one, other] = Read.items(params);
  // Some apps write the account first, as in `eth_sign`.
  const [message, account] =
    Namespaces.addressOf(one) !== undefined && Namespaces.addressOf(other) === undefined
      ? [other, one]
      : [one, other];
  if (typeof message !== "string") return invalid("personal_sign needs a message, in hex");
  const bytes = bytesOf(message) ?? Hex.fromUtf8(message);
  const text = textOf(bytes);
  return Result.map(accountOf(account, place), (from) => ({
    _tag: "Message",
    from,
    message: bytes,
    ...(text === undefined ? {} : { text }),
  }));
};

const typedDataOf = (params: unknown, place: Place): Reading<Ask> => {
  const [account, given] = Read.items(params);
  const data = TypedData.read(typeof given === "string" ? Read.exactJson(given) : given);
  if (typeof data === "string") return invalid(`The typed data cannot be signed: ${data}`);
  return Result.flatMap(onChain("The typed data", data.domain["chainId"], place), () =>
    Result.map(accountOf(account, place), (from) => ({ _tag: "TypedData", from, data })),
  );
};

// --- a transaction -----------------------------------------------------------------------------

/** One call: where to, with what and how much. */
const callOf = (value: unknown): Reading<Call.Encoded> => {
  const { data, input, to, value: ether } = Read.fields(value);
  const target = to ?? undefined;
  const address =
    target === undefined
      ? undefined
      : Option.getOrUndefined(Option.getSuccess(Address.makeResult(Read.text(target))));
  if (target !== undefined && address === undefined) {
    return invalid(`"to" is no address, or one with a wrong checksum: ${Read.short(target)}`);
  }
  const [written, again] = [data ?? input ?? "0x", input ?? data ?? "0x"].map(bytesOf);
  if (written === undefined || again === undefined) return invalid(`"data" is no hex`);
  if (written !== again) return invalid(`"data" and "input" are not the same: give one of them`);
  const amount = quantityOf(ether ?? "0x0");
  if (amount === undefined) return invalid(`"value" is no quantity in hex`);
  if (address === undefined && written === "0x") {
    return invalid(`A transaction needs "to", or the code of a contract as "data"`);
  }
  return Result.succeed({ to: address, data: written, value: amount });
};

/**
 * What this wallet has no place for. Left out, another transaction than the one asked would be
 * signed.
 */
const ELSEWHERE = ["authorizationList", "blobs", "blobVersionedHashes", "sidecars"] as const;

const TYPES: Readonly<Record<string, string>> = {
  "0x0": "legacy",
  "0x1": "eip2930",
  "0x2": "eip1559",
};

const isAccessList = Schema.decodeUnknownOption(AccessList.schema);

const FEES = ["gasPrice", "maxFeePerGas", "maxPriorityFeePerGas"] as const;

/**
 * The fields an app sets: the wallet decides the others. The fee and the nonce of what this wallet
 * sends are among those: a person would pay a fee nobody showed them, or have one of their
 * transactions replaced. An app that sends the transaction itself has to set them.
 */
const fieldsOf = (value: unknown, sends: boolean): Reading<Tx.Fields> => {
  const given = Read.fields(value);
  const stray = ELSEWHERE.find((name) => (given[name] ?? undefined) !== undefined);
  if (stray !== undefined) return refuse(codes.unsupported, `This wallet signs no "${stray}"`);
  const fields: Record<string, unknown> = {};
  for (const name of ["gas", ...(sends ? [] : FEES)]) {
    if ((given[name] ?? undefined) === undefined) continue;
    const quantity = quantityOf(given[name]);
    if (quantity === undefined) return invalid(`"${name}" is no quantity in hex`);
    fields[name] = quantity;
  }
  const { accessList, nonce, type } = given;
  if (!sends && (nonce ?? undefined) !== undefined) {
    const count = Read.count(Number(quantityOf(nonce)));
    if (count === undefined) return invalid(`"nonce" is no quantity in hex`);
    fields["nonce"] = count;
  }
  if ((type ?? undefined) !== undefined) {
    const known = TYPES[`0x${quantityOf(type)?.toString(16)}`];
    if (known === undefined) {
      return refuse(
        codes.unsupported,
        `This wallet signs no transaction of type ${Read.short(type)}`,
      );
    }
    if (!sends) fields["type"] = known;
  }
  if ((accessList ?? undefined) !== undefined) {
    const list = isAccessList(accessList);
    if (Option.isNone(list)) return invalid(`"accessList" is no access list`);
    fields["accessList"] = list.value;
  }
  return Result.succeed(fields as Tx.Fields);
};

const transactionOf = (params: unknown, place: Place, sends: boolean): Reading<Ask> =>
  Result.gen(function* () {
    const [transaction] = Read.items(params);
    const { chainId, from: account } = Read.fields(transaction);
    yield* onChain("The transaction", chainId, place);
    const from = yield* accountOf(account, place);
    const call = yield* callOf(transaction);
    return {
      _tag: "Transaction",
      from,
      call,
      fields: yield* fieldsOf(transaction, sends),
      sends,
    } as const;
  });

// --- several calls -----------------------------------------------------------------------------

const requestOf = (capabilities: unknown): WalletCapabilities.Request =>
  Object.fromEntries(
    Object.entries(Read.fields(capabilities)).map(([name, asked]) => [name, Read.fields(asked)]),
  );

/** How long the id of a batch may be: 4096 bytes in hex (EIP-5792). */
const LONGEST = 2 + 2 * 4096;

const callsOf = (params: unknown, place: Place): Reading<Ask> =>
  Result.gen(function* () {
    const [batch] = Read.items(params);
    const { atomicRequired, calls, capabilities, chainId, from: account, id } = Read.fields(batch);
    yield* onChain("The batch", chainId, place);
    const from = yield* accountOf(account, place);
    if (!Array.isArray(calls) || calls.length === 0) {
      return yield* invalid("wallet_sendCalls needs one call or more");
    }
    if (id !== undefined && (Read.text(id) === "" || Read.text(id).length > LONGEST)) {
      return yield* invalid(`"id" is a text of 4096 bytes in hex at most`);
    }
    // A capability of one call: there is none this wallet can give to one call alone.
    const own = calls
      .flatMap((call) => Object.entries(requestOf(Read.fields(call)["capabilities"])))
      .find(([, { optional }]) => optional !== true);
    if (own !== undefined) {
      return yield* refuse(
        codes.unsupportedCapability,
        `No call can have the capability "${Read.short(own[0])}"`,
      );
    }
    for (const call of calls) yield* onChain("A call", Read.fields(call)["chainId"], place);
    const read = yield* Result.all(calls.map(callOf));
    return {
      _tag: "Calls",
      from,
      calls: read,
      // Before version 2.0.0 of the EIP nothing said it, and all or nothing is what is safe.
      atomicRequired: atomicRequired !== false,
      capabilities: requestOf(capabilities),
      ...(id === undefined ? {} : { id: Read.text(id) }),
    } as const;
  });

/** What a request asks, or why it is refused before anybody sees it. */
export const read = (method: string, params: unknown, place: Place): Reading<Ask> => {
  if (reads.has(method)) return Result.succeed({ _tag: "Read" });
  switch (method) {
    case "personal_sign":
      return messageOf(params, place);
    case "eth_signTypedData_v4":
      return typedDataOf(params, place);
    case "eth_sendTransaction":
      return transactionOf(params, place, true);
    case "eth_signTransaction":
      return transactionOf(params, place, false);
    case "wallet_sendCalls":
      return callsOf(params, place);
    default:
      return Result.succeed({ _tag: "Other" });
  }
};
