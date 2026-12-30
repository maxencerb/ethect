/**
 * A Safe as the node knows it: what it is, and what its owners approved on chain. All of it is
 * read together, at one block.
 *
 * ```text
 * what it is       VERSION, getOwners, getThreshold, nonce, and the number of the block
 * all of it        with its modules, and its guard and fallback handler, from their slots
 * approved         approvedHashes(owner, hash), for the owners who did not sign
 * ```
 */
import { Effect } from "effect";
import * as Call from "../call/Call.ts";
import { unpiped } from "../call/read.ts";
import { chainId } from "../internal/chainId.ts";
import { SafeError } from "../internal/safeError.ts";
import * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Transport from "../transport/service.ts";
import { TransportUnknownChain } from "../transport/unknownChain.ts";
import { Contract } from "./contract.ts";
import type { Of } from "./hash.ts";
import type * as Safe from "./Safe.ts";

/** What a Safe is asked with. */
export type Reads = Call.Reader | Transport.Transport;

/** `keccak256("guard_manager.guard.address")` */
const GUARD = 0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8n;
/** `keccak256("fallback_manager.handler.address")` */
const HANDLER = 0x6c9a6c4a39284e37ed1cf53d337577d14212a4870fb976a4366c693b939918d5n;

/** Where the lists of a Safe start: its owners, its modules. */
export const SENTINEL = "0x0000000000000000000000000000000000000001" as Address.Address;

/** How many modules are read at once, and how many at most. */
const PAGE = 50;
const MOST = 1_000;

/** What signing and running a transaction takes to know of a Safe. */
export interface Standing {
  readonly version: string;
  readonly owners: ReadonlyArray<Address.Address>;
  readonly threshold: number;
  readonly nonce: number;
  /** The block it was read at. */
  readonly block: bigint;
}

const notASafe = (safe: Address.Address, why: string) =>
  new SafeError({
    reason: { _tag: "NotASafe" },
    message: `${safe} is no Safe this can work with: ${why}`,
  });

/** What a read of an address that is no Safe gives: no code, or a contract without the function. */
const reading =
  (safe: Address.Address) =>
  <A, E extends { readonly _tag: string }, R>(read: Effect.Effect<A, E, R>) =>
    Effect.mapError(read, (error): SafeError | Transport.Error =>
      error._tag === "RpcError" || error._tag === "TransportError"
        ? (error as never)
        : notASafe(safe, "it does not answer as one. It may not be deployed on this chain"),
    );

const basics = (safe: Address.Address) => {
  const contract = Contract(safe);
  return {
    version: contract.VERSION(),
    owners: contract.getOwners(),
    threshold: contract.getThreshold(),
    nonce: contract.nonce(),
    block: Call.blockNumber,
  };
};

/** The version as numbers: `1.4.1` is `[1, 4]`. A fork adds to it: `1.3.0+L2`. */
const minorOf = (version: string): readonly [number, number] => {
  const [major = 0, minor = 0] = version.split(".").map((part) => Number.parseInt(part, 10));
  return [major, minor];
};

/** Whether a Safe asks a contract that owns it with bytes and not with a hash: before 1.5.0. */
export const isLegacy = (version: string): boolean => {
  const [major, minor] = minorOf(version);
  return major === 1 && minor < 5;
};

const standingOf = (
  safe: Address.Address,
  {
    version,
    owners,
    threshold,
    nonce,
    block,
  }: {
    readonly version: string;
    readonly owners: ReadonlyArray<Address.Address>;
    readonly threshold: bigint;
    readonly nonce: bigint;
    readonly block: bigint;
  },
): Effect.Effect<Standing, SafeError> => {
  const [major, minor] = minorOf(version);
  if (major < 1 || (major === 1 && minor < 3)) {
    return Effect.fail(
      notASafe(safe, `its version is ${version}, and 1.3.0 is the first one read`),
    );
  }
  if (threshold === 0n) return Effect.fail(notASafe(safe, "it has no owner: it was never set up"));
  return Effect.succeed({
    version,
    owners,
    threshold: Number(threshold),
    nonce: Number(nonce),
    block,
  });
};

/** What a Safe is now, at the latest block. */
export const standing = (
  safe: Address.Address,
): Effect.Effect<Standing, SafeError | Transport.Error, Reads> =>
  unpiped(Call.all(basics(safe))).pipe(
    reading(safe),
    Effect.flatMap((read) => standingOf(safe, read)),
  );

/** All the modules of a Safe, whose first page was read: a page that is full may have one after it. */
const modulesFrom = Effect.fnUntraced(function* (
  safe: Address.Address,
  first: ReadonlyArray<Address.Address>,
): Effect.fn.Return<ReadonlyArray<Address.Address>, SafeError | Transport.Error, Reads> {
  const all = [...first];
  for (let last = first; last.length >= PAGE;) {
    // any contract can say that it is a Safe, and give one page after the other for ever
    if (all.length >= MOST) {
      return yield* notASafe(safe, `it says that it has more than ${MOST} modules`);
    }
    const next = Contract(safe).getModulesPaginated(last.at(-1)!, BigInt(PAGE));
    const [{ array }] = yield* unpiped(Call.all([next])).pipe(reading(safe));
    all.push(...array);
    last = array;
  }
  return all;
});

/** The address a slot holds, when it holds one. */
const inSlot = (word: string): Address.Address | undefined => {
  const address = `0x${word.slice(-40)}` as Address.Address;
  return word.length < 42 || address === Address.zero ? undefined : address;
};

/** A Safe, as it is on its chain. */
export const info = (
  safe: Address.Address,
): Effect.Effect<Safe.Info, SafeError | Transport.Error, Reads> => {
  const contract = Contract(safe);
  const asked = {
    ...basics(safe),
    modules: contract.getModulesPaginated(SENTINEL, BigInt(PAGE)),
    guard: contract.getStorageAt(GUARD, 1n),
    handler: contract.getStorageAt(HANDLER, 1n),
  };
  return unpiped(Effect.all([chainId, reading(safe)(Call.all(asked))], { concurrency: 2 })).pipe(
    Effect.flatMap(([chainId, read]) =>
      Effect.all([standingOf(safe, read), modulesFrom(safe, read.modules.array)]).pipe(
        Effect.map(([{ version, owners, threshold, nonce }, modules]) => {
          const guard = inSlot(read.guard);
          const fallbackHandler = inSlot(read.handler);
          return {
            address: safe,
            chainId,
            version,
            owners,
            threshold,
            nonce,
            modules,
            ...(guard && { guard }),
            ...(fallbackHandler && { fallbackHandler }),
          };
        }),
      ),
    ),
  );
};

/** What comes before an address in a list of the contract, which starts at the sentinel. */
export const previous = (
  list: ReadonlyArray<Address.Address>,
  address: Address.Address,
): Effect.Effect<Address.Address, SafeError> => {
  const index = list.indexOf(address);
  return index === -1
    ? Effect.fail(
        new SafeError({
          reason: { _tag: "Setup" },
          message: `${address} is not in the list: ${list.join(", ") || "it is empty"}`,
        }),
      )
    : Effect.succeed(list[index - 1] ?? SENTINEL);
};

/** Those among the owners who approved a hash on chain. */
export const approvedBy = (
  safe: Address.Address,
  safeTxHash: Hash.Hash,
  owners: ReadonlyArray<Address.Address>,
): Effect.Effect<ReadonlyArray<Address.Address>, SafeError | Transport.Error, Reads> =>
  owners.length === 0
    ? Effect.succeed([])
    : unpiped(
        Call.all(owners.map((owner) => Contract(safe).approvedHashes(owner, safeTxHash))),
      ).pipe(
        reading(safe),
        Effect.map((approved) => owners.filter((_, index) => approved[index] !== 0n)),
      );

/** The nonce of a Safe at a block, and the number of that block. */
export const nonceAt = (
  safe: Address.Address,
  block: bigint | "latest",
): Effect.Effect<
  { readonly nonce: number; readonly block: bigint },
  SafeError | Transport.Error,
  Reads
> =>
  unpiped(Call.all({ nonce: Contract(safe).nonce(), block: Call.blockNumber }, { block })).pipe(
    reading(safe),
    Effect.map(({ nonce, block }) => ({ nonce: Number(nonce), block })),
  );

/** A transaction is of one chain: the transport in context has to be on it. */
export const onItsChain = (
  of: Of,
): Effect.Effect<void, TransportUnknownChain | Transport.Error, Transport.Transport> =>
  Effect.flatMap(chainId, (actual) =>
    actual === of.chainId
      ? Effect.void
      : Effect.fail(
          new TransportUnknownChain({
            chainId: of.chainId,
            message: `The Safe ${of.safe} is on chain ${of.chainId}, and the transport in context is on chain ${actual}: run this under Transport.on(${of.chainId}), or with the transport of that chain`,
          }),
        ),
  );
