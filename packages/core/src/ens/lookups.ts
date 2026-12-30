/**
 * The lookups: a name to an address and back, and a text record. Each is one read of the Universal
 * Resolver.
 */
import { Effect, Option, Result } from "effect";
import type * as Call from "../call/Call.ts";
import { LOCAL_BATCH } from "../call/ccip/batch.ts";
import * as Fn from "../contract/Fn.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { quoted } from "../internal/quoted.ts";
import * as Address from "../primitives/Address.ts";
import * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/service.ts";
import { type EnsError, invalidName, resolver } from "./errors.ts";
import { dnsEncoded, namehash } from "./name.ts";
import { normalize } from "./normalize/normalize.ts";
import * as Resolver from "./resolver.ts";
import type { Resolving } from "./resolving.ts";

/** What a lookup gives: an answer, or none when the name has none. */
type Lookup<A> = Effect.Effect<Option.Option<A>, EnsError | Transport.Error>;

const none = () => Effect.succeedNone;

/**
 * The answer of the Universal Resolver, or none when it says there is none, as
 * viem reads it: the name has no resolver, the resolver does not know the
 * record or reverts, a gateway refuses the lookup, or the primary name does
 * not point back. Any other revert, and an answer that does not decode, is a
 * resolver that misbehaves.
 */
export const answered = <A>(
  read: Effect.Effect<A, Resolver.Refusal | Call.Error | EnsError>,
): Lookup<A> =>
  Effect.catchTags(Effect.asSome(read), {
    ResolverNotFound: none,
    ResolverNotContract: none,
    UnsupportedResolverProfile: none,
    ReverseAddressMismatch: none,
    ResolverError: none,
    HttpError: none,
    RevertReason: ({ message }) =>
      Effect.fail(resolver(`The Universal Resolver reverted: ${message}`)),
    RevertPanic: ({ message }) => Effect.fail(resolver(`The Universal Resolver: ${message}`)),
    RevertUnknown: ({ message }) => Effect.fail(resolver(`The Universal Resolver: ${message}`)),
    AbiError: ({ message }) => Effect.fail(resolver(message)),
  });

/** A private key where a name goes: the whole of what was typed, once normalised. */
const KEY = /^(?:0x)?[0-9a-f]{64}$/;

const NO_NAME = "Not a valid name: 64 hex digits, which may be a private key. Nothing was sent";

/**
 * An address where a name goes, whole or not: no dot, and `0x` first or as many hex digits as an
 * address has. `0x1234.eth` is a name.
 */
const ADDRESS = /^(?:0x[^.]*|[0-9a-f]{40,})$/i;

/**
 * A name with nothing before or after one of its dots, as each is while it is typed. It is answered
 * before `normalize` is asked, which reads its tables to say so.
 */
const UNFINISHED = /^\.|\.\.|\.$/;

const MISSING =
  "Not a valid name: a part of it is missing, before or after a dot. A name reads as alice.eth";

/** What is wrong with an address typed where a name goes, as `Address.make` says it. */
const noName = (typed: string): string =>
  Result.match(Address.makeResult(typed), {
    onFailure: ({ message }) => message,
    onSuccess: () => `${typed} is an address, not a name`,
  });

/**
 * The name as ENSIP-15 spells it, or why it has no spelling. Every name that is asked about goes
 * through here: a name is sent to the node as it is written, so a private key is no name. What
 * looks like an address is refused as one: asked about, it would have no address, and somebody
 * who mistyped one would read that the name is fine.
 */
const spelled = (name: string): Result.Result<string, EnsError> => {
  if (UNFINISHED.test(name)) return Result.fail(invalidName(MISSING));
  const normal = normalize(name);
  // full width letters are normalised to those of an address
  const read = Result.getOrElse(normal, () => name);
  if (KEY.test(read)) return Result.fail(invalidName(NO_NAME));
  if (ADDRESS.test(name) || ADDRESS.test(read)) return Result.fail(invalidName(noName(name)));
  return Result.mapError(normal, (reason) => invalidName(`Not a valid name: ${reason}`));
};

/** {@link spelled}, as an effect. */
export const normalized = (name: string): Effect.Effect<string, EnsError> =>
  Effect.fromResult(spelled(name));

/** The coin type of Ethereum (SLIP-44). */
export const ETH = 60;

/** Where the coin types of the other EVM chains start: `0x80000000 + chainId` (ENSIP-11). */
const EVM = 0x80000000;

/**
 * The coin type a resolver knows a chain by: 60 for Ethereum, and
 * `0x80000000 + chainId` for any other EVM chain. A chain id is a whole number
 * below 2^31: what is not one is no chain, and nothing is asked about it.
 */
export const coinTypeOf = (chainId: number): Effect.Effect<bigint, EnsError> =>
  Number.isInteger(chainId) && chainId >= 0 && chainId < EVM
    ? Effect.succeed(BigInt(chainId === 1 ? ETH : EVM + chainId))
    : Effect.fail(
        resolver(`${chainId} is not a chain id: one is a whole number from 0 to ${EVM - 1}`),
      );

/**
 * A coin type as SLIP-44 numbers them: a whole number below 2^31. An EVM chain is asked for by its
 * id and by nothing else, so its coin type is refused, with the id to ask for.
 */
export const coin = (coinType: bigint): Effect.Effect<bigint, EnsError> => {
  const evm = coinType === BigInt(ETH) ? 1n : coinType - BigInt(EVM);
  if (coinType >= 0n && evm < 0n) return Effect.succeed(coinType);
  return Effect.fail(
    resolver(
      evm >= 0n && evm < EVM
        ? `${coinType} is the coin type of an EVM chain: ask for it with { chainId: ${evm} }`
        : `${coinType} is not a coin type: one is a whole number from 0 to ${EVM - 1}`,
    ),
  );
};

/**
 * What the resolver of a normalised name answers to a call of one of its functions, given
 * the node of the name: the bytes it returned, or none.
 */
const record = Effect.fnUntraced(function* (
  { resolver: universal, read }: Pick<Resolving, "resolver" | "read">,
  normal: string,
  call: (node: Hex.Hex) => Effect.Effect<Hex.Hex, AbiError>,
): Effect.fn.Return<Option.Option<Hex.Hex>, EnsError | Transport.Error> {
  // what is asked of the resolver does not encode: a key that is no text
  const data = yield* Effect.mapError(call(namehash(normal)), ({ message }) => resolver(message));
  const resolve = Resolver.resolve(dnsEncoded(normal), data, [LOCAL_BATCH]);
  const answer = yield* answered(read({ to: universal, data: resolve }));
  return Option.filter(
    Option.map(answer, ({ result }) => result),
    (result) => result !== "0x",
  );
});

/** What a function of a resolver returned, from the bytes the Universal Resolver passed on. */
const decoded = <A>(fn: Fn.Fn<string, any, A, any, any>, data: Hex.Hex) =>
  Effect.mapError(Fn.decodeOutput(fn, data), ({ message }) =>
    resolver(`The resolver of the name answered what is not a record: ${message}`),
  );

export const isZero = (data: Hex.Hex): boolean => /^0x0*$/.test(data);

/**
 * Some resolvers answer `addr(node, coinType)` with the address itself, as
 * twenty bytes or as one word, where the ABI says `bytes`.
 */
const bareAddress = (data: Hex.Hex): Hex.Hex | undefined => {
  const digits = data.slice(2).replace(/^(?:00)+/, "");
  const whole = Hex.size(data) === 20 || Hex.size(data) === 32;
  return whole && digits.length <= 40 ? `0x${digits.padStart(40, "0")}` : undefined;
};

/** The address of a chain's record: its twenty bytes. */
const addressOf = (data: Hex.Hex) =>
  Effect.catchTag(decoded(Resolver.addrOf, data), "EnsError", (failure) => {
    const bare = bareAddress(data);
    return bare === undefined ? Effect.fail(failure) : Effect.succeed(bare);
  }).pipe(
    Effect.filterOrFail(
      (bytes) => bytes === "0x" || Hex.size(bytes) === 20,
      (bytes) =>
        resolver(
          `The resolver of the name answered ${Hex.size(bytes)} bytes, where an address is twenty`,
        ),
    ),
    Effect.map((bytes) => bytes.toLowerCase() as Address.Address),
  );

/** The address a normalised name is written with: `0xd8da…6045.eth`, or the same without `0x`. */
const writtenWith = (name: string): string | undefined => {
  const digits = /^(?:0x)?([0-9a-f]{40})\./.exec(name)?.[1];
  return digits && `0x${digits}`;
};

/** What is wrong with a name written with an address: what was typed, and what is after the address. */
const addressAsName = (name: string, normal: string): string =>
  `${quoted(name)} is an address with ${quoted(normal.slice(normal.indexOf(".")))} after it`;

/**
 * The address a name points to: `addr(node)`, or `addr(node, coinType)` for
 * its address on the chain asked for. None when the record is empty or zero.
 *
 * Anybody can register `0xd8da…6045.eth`, and strangers hold those of well known accounts. Somebody
 * who typed it means the address: a name written with one that leads elsewhere is refused.
 */
export const address: (
  ens: Resolving,
) => (name: string, options?: { readonly chainId?: number }) => Lookup<Address.Address> = (ens) =>
  Effect.fnUntraced(function* (name, options) {
    const chainId = options?.chainId;
    const coinType = chainId === undefined ? undefined : yield* coinTypeOf(chainId);
    const normal = yield* normalized(name);
    const answer = yield* record(ens, normal, (node) =>
      coinType === undefined
        ? Fn.encodeCall(Resolver.addr(node))
        : Fn.encodeCall(Resolver.addrOf(node, coinType)),
    );
    const found = Option.isNone(answer)
      ? Option.none()
      : Option.some(
          yield* coinType === undefined
            ? decoded(Resolver.addr, answer.value)
            : addressOf(answer.value),
        ).pipe(Option.filter((to) => !isZero(to)));
    const meant = writtenWith(normal);
    if (meant !== undefined && Option.getOrUndefined(found) !== meant) {
      const leads = Option.isNone(found) ? "nowhere" : `to another account, ${found.value}`;
      return yield* Effect.fail(
        invalidName(
          `${addressAsName(name, normal)}. As a name it leads ${leads}: write the address alone`,
        ),
      );
    }
    return found;
  });

/**
 * The address of a name on a chain that is no EVM chain, as the bytes its resolver keeps:
 * `addr(node, coinType)`. None when the record is empty or zero.
 *
 * A name written with an Ethereum address is refused before anything is asked. That address says
 * nothing of another coin: what the name holds for one was chosen by whoever registered it.
 */
export const addressBytes: (
  ens: Resolving,
) => (name: string, coinType: bigint) => Lookup<Hex.Hex> = (ens) =>
  Effect.fnUntraced(function* (name, coinType) {
    const asked = yield* coin(coinType);
    const normal = yield* normalized(name);
    if (writtenWith(normal) !== undefined) {
      return yield* Effect.fail(
        invalidName(
          `${addressAsName(name, normal)}. It is one of Ethereum, and none of coin type ${asked}`,
        ),
      );
    }
    const answer = yield* record(ens, normal, (node) =>
      Fn.encodeCall(Resolver.addrOf(node, asked)),
    );
    if (Option.isNone(answer)) return answer;
    const bytes = yield* decoded(Resolver.addrOf, answer.value);
    return isZero(bytes) ? Option.none() : Option.some(bytes);
  });

/**
 * The primary name of an address, on Ethereum or on the chain asked for. The
 * Universal Resolver checks that the name resolves back to the address. A name that is not in
 * normalised form is no answer either: it only looks like the name it would normalise to. Nor is
 * one written with the address of somebody else, which would be shown in place of this one.
 */
export const name: (
  ens: Resolving,
) => (address: Address.Address, options?: { readonly chainId?: number }) => Lookup<string> = (
  ens,
) =>
  Effect.fnUntraced(function* (address, options) {
    // without a chain, the primary name is the one on Ethereum
    const coinType = yield* coinTypeOf(options?.chainId ?? 1);
    const reverse = Resolver.reverse(address, coinType, [LOCAL_BATCH]);
    const answer = yield* answered(ens.read({ to: ens.resolver, data: reverse }));
    return Option.filter(
      Option.map(answer, (primary) => primary.name),
      (primary) =>
        primary !== "" &&
        Result.getOrUndefined(spelled(primary)) === primary &&
        (writtenWith(primary) ?? address) === address,
    );
  });

/** A text record of a name. None when the record is empty. */
export const text: (ens: Resolving) => (name: string, key: string) => Lookup<string> = (ens) =>
  Effect.fnUntraced(function* (name, key) {
    const normal = yield* normalized(name);
    const answer = yield* record(ens, normal, (node) => Fn.encodeCall(Resolver.text(node, key)));
    if (Option.isNone(answer)) return answer;
    const value = yield* decoded(Resolver.text, answer.value);
    return value === "" ? Option.none() : Option.some(value);
  });
