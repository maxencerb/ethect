import { Array, Effect, Option, Result, Schema } from "effect";
import { Address, Call, Erc20, Fn, Transport } from "@ethect/core";
import { Ens } from "@ethect/core/ens";
import { type ChainSettings, known, type Settings } from "./settings.ts";

/** An account the visitor asked for, as they typed it, and what was found of it. */
export const Account = Schema.Struct({
  typed: Schema.String,
  address: Schema.optionalKey(Address.schema),
  name: Schema.optionalKey(Schema.String),
  /** Why there is no address, in words. */
  problem: Schema.optionalKey(Schema.String),
});
export type Account = typeof Account.Type;

/** What one account holds of one token. Ether has no `token`. */
export const Holding = Schema.Struct({
  owner: Address.schema,
  token: Schema.optionalKey(Address.schema),
  symbol: Schema.String,
  /** Absent when the token does not say: its units cannot be shown as an amount. */
  decimals: Schema.optionalKey(Schema.Number),
  units: Schema.BigInt,
});
export type Holding = typeof Holding.Type;

/** What was read of a chain. */
export const ChainState = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  holdings: Schema.Array(Holding),
  /** The chain did not answer: nothing is known of it. */
  problem: Schema.optionalKey(Schema.String),
  /** Tokens that did not answer, while the others did. */
  silent: Schema.Array(Schema.String),
});
export type ChainState = typeof ChainState.Type;

export const Portfolio = Schema.Struct({
  accounts: Schema.Array(Account),
  chains: Schema.Array(ChainState),
});
export type Portfolio = typeof Portfolio.Type;

// The standard says a token may have no symbol and no decimals.
const symbolOf = Fn.optional(Erc20.symbol);
const decimalsOf = Fn.optional(Erc20.decimals);

const short = (address: Address.Address) => {
  const text = Address.checksum(address);
  return `${text.slice(0, 6)}…${text.slice(-4)}`;
};

/** What a visitor waits for a name or a chain, whatever is asked for it. */
const PATIENCE = "4 seconds";

/** Several effects at once: their reads leave as one request per chain. */
const together = { concurrency: "unbounded" } as const;

/** Finds the address of what was typed, and the name of an address. */
const findAccount = (typed: string): Effect.Effect<Account, never, Ens.Ens> =>
  Result.match(Address.makeResult(typed), {
    onSuccess: (address) =>
      Ens.name(address).pipe(
        Effect.timeout(PATIENCE),
        Effect.map((name) => ({
          typed,
          address,
          ...(Option.isSome(name) && { name: name.value }),
        })),
        Effect.catch(() => Effect.succeed({ typed, address })), // the address is enough
      ),
    onFailure: () =>
      Ens.address(typed).pipe(
        Effect.timeout(PATIENCE),
        Effect.map((address) =>
          Option.isSome(address)
            ? { typed, address: address.value, name: typed }
            : { typed, problem: "This name has no address." },
        ),
        Effect.catchReason("EnsError", "InvalidName", () =>
          Effect.succeed({ typed, problem: "This is neither an address nor a name." }),
        ),
        Effect.catch(() =>
          Effect.succeed({ typed, problem: "This name cannot be looked up now." }),
        ),
      ),
  });

/** How a contract answers that is not what it should be. */
const ODD = ["AbiError", "RevertReason", "RevertPanic", "RevertUnknown"] as const;

/** One token, for every owner. */
const readToken = (token: Address.Address, owners: ReadonlyArray<Address.Address>) =>
  Call.all({
    symbol: symbolOf().at(token),
    decimals: decimalsOf().at(token),
    balances: owners.map((owner) => Erc20(token).balanceOf(owner)),
  }).pipe(
    Effect.map(({ symbol, decimals, balances }) =>
      balances.map((units, i) => ({
        owner: owners[i]!,
        token,
        symbol: Option.getOrElse(symbol, () => short(token)),
        ...(Option.isSome(decimals) && { decimals: decimals.value }),
        units,
      })),
    ),
  );

/** Everything on one chain, in one request. A chain that does not answer is said, and no more. */
const readChain = (
  settings: ChainSettings,
  owners: ReadonlyArray<Address.Address>,
): Effect.Effect<ChainState, never, Transport.Chains | Call.Reader> => {
  const chain = known.find(({ id }) => id === settings.id);
  const name = chain?.name ?? `Chain ${settings.id}`;
  const without = (problem: string) =>
    Effect.succeed({ id: settings.id, name, holdings: [], silent: [], problem });
  return Effect.all(
    {
      ether: Call.all(owners.map((owner) => Call.balance(owner))),
      // A token that reverts is left out, and named. A node that fails is the chain's problem.
      tokens: Effect.forEach(
        settings.tokens,
        (token) =>
          readToken(token, owners).pipe(Effect.catchTag(ODD, () => Effect.succeed(short(token)))),
        together,
      ),
    },
    together,
  ).pipe(
    Effect.map(({ ether, tokens }) => ({
      id: settings.id,
      name,
      holdings: [
        ...ether.map((units, i) => ({ owner: owners[i]!, symbol: "ETH", decimals: 18, units })),
        ...tokens.flatMap((token) => (typeof token === "string" ? [] : token)),
      ].filter(({ units }) => units > 0n),
      silent: tokens.filter((token) => typeof token === "string"),
    })),
    Transport.on(settings.id),
    Effect.timeout(PATIENCE),
    // Each by its name: a mistake of this program is not taken for a chain that is away.
    Effect.catchTag("TransportUnknownChain", () => without(`${name} has no node.`)),
    Effect.catchReason("TransportError", "WrongChain", () =>
      without(`${name} is not where its node is.`),
    ),
    Effect.catchTag(["TransportError", "RpcError", "TimeoutError"], () =>
      without(`${name} does not answer.`),
    ),
    Effect.catchTag(ODD, () => without(`${name} answers what cannot be read.`)),
  );
};

/** What these accounts hold, on every chain. It never fails: what is missing is said in it. */
export const portfolio = (settings: Settings, typed: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    // One account can be typed as a name and as its address: it is shown once.
    const accounts = Array.dedupeWith(
      yield* Effect.forEach(typed, findAccount, together),
      (a, b) => a.address !== undefined && a.address === b.address && a.name === b.name,
    );
    const owners = [...new Set(accounts.flatMap(({ address }) => address ?? []))];
    const chains =
      owners.length === 0
        ? []
        : yield* Effect.forEach(settings.chains, (chain) => readChain(chain, owners), together);
    const found: Portfolio = { accounts, chains };
    return found;
  });
