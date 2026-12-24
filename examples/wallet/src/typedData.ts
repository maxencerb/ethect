import { Address, type Signer } from "@ethect/core";
import { Wallet } from "@ethect/walletconnect/wallet";
import { amountOf, isUnlimited, nameOf } from "./tokens.ts";
import { short, type Words } from "./words.ts";

const PERMIT2 = Address.makeUnsafe("0x000000000022D473030F116dDEE9F6B43aC78BA3");

type Struct = Readonly<Record<string, unknown>>;
const isStruct = (value: unknown): value is Struct => typeof value === "object" && value !== null;

/** A number the app wrote as `1`, `"1"` or `"0x1"`, which are signed the same. */
const numberOf = (value: unknown) => {
  try {
    return BigInt(value as string);
  } catch {
    return undefined;
  }
};
const addressOf = (value: unknown) =>
  typeof value === "string" && /^0x[0-9a-f]{40}$/i.test(value)
    ? (value.toLowerCase() as Address.Address)
    : undefined;

/** Who a signature lets take what. */
interface Grant {
  readonly spender: Address.Address;
  readonly token: Address.Address;
  /** Absent for all of it. */
  readonly amount?: bigint;
}

/**
 * What the typed data gives away, for the forms this wallet knows: the permit of a token (ERC-2612,
 * and the one of DAI) and those of Permit2. A contract checks the names and the types of the fields, so
 * a permit that is written another way is good for nothing.
 */
const grantsOf = ({ domain, message }: Signer.TypedData): ReadonlyArray<Grant> => {
  const contract = addressOf(domain["verifyingContract"]);
  const spender = addressOf(message["spender"]);
  if (contract === undefined || spender === undefined) return [];
  if (contract === PERMIT2) {
    const given = message["details"] ?? message["permitted"];
    return (Array.isArray(given) ? given : [given]).filter(isStruct).flatMap((one) => {
      const token = addressOf(one["token"]);
      const amount = numberOf(one["amount"]);
      return token === undefined ? [] : [{ spender, token, ...limit(amount) }];
    });
  }
  if ("allowed" in message) return message["allowed"] ? [{ spender, token: contract }] : [];
  if (!("value" in message)) return [];
  return [{ spender, token: contract, ...limit(numberOf(message["value"])) }];
};
const limit = (amount: bigint | undefined) =>
  amount === undefined || isUnlimited(amount) ? {} : { amount };

const taken = ({ amount, token }: Grant) =>
  amount === undefined ? `all your ${nameOf(token)}` : amountOf(amount, token);

/** Each field on a line of its own, by its type: `details.amount`, `20000000`. */
const linesOf = (
  types: Signer.TypedData["types"],
  type: string,
  value: unknown,
  path: string,
): ReadonlyArray<readonly [string, string]> => {
  const item = /^(.*)\[\d*\]$/.exec(type)?.[1];
  if (item !== undefined && Array.isArray(value)) {
    if (value.length === 0) return [[path, "none"]];
    return value.flatMap((one, index) => linesOf(types, item, one, `${path} ${index + 1}`));
  }
  if (types[type] !== undefined && isStruct(value)) {
    return types[type].flatMap((field) =>
      linesOf(types, field.type, value[field.name], path ? `${path}, ${field.name}` : field.name),
    );
  }
  if (type.startsWith("uint") || type.startsWith("int")) {
    return [[path, String(numberOf(value) ?? Wallet.visible(String(value)))]];
  }
  const address = type === "address" ? addressOf(value) : undefined;
  return [[path, address ? Address.checksum(address) : Wallet.visible(String(value))]];
};

/** Typed data to sign: who may take what when the wallet knows the form, and every field of it. */
export const typedData = (data: Signer.TypedData): Words => {
  const grants = grantsOf(data);
  const [first] = grants;
  const contract = addressOf(data.domain["verifyingContract"]);
  const fields = linesOf(data.types, data.primaryType, data.message, "");
  const warnings = [
    first
      ? "It costs nothing to sign, and the tokens can be taken later without asking you again"
      : "This wallet does not know what this allows. An order that sells what you hold looks like this too",
  ];
  if (data.domain["chainId"] === undefined)
    warnings.push("It names no chain: it may be used on all");
  return {
    title: first
      ? `Let ${short(first.spender)} take ${grants.map(taken).join(" and ")}`
      : "Sign terms that may give away what you hold",
    warnings,
    facts: [
      ...grants.flatMap(({ spender, token }) => [
        ["Who may take it", Address.checksum(spender)] as const,
        ["The token", Address.checksum(token)] as const,
      ]),
      ["For the contract", contract ? Address.checksum(contract) : "it names none"],
    ],
    quote: fields.map(([name, value]) => `${name}: ${value}`).join("\n"),
    yes: "Sign",
  };
};
