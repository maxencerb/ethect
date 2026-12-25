/**
 * A new Safe: a proxy that Safe's factory puts at an address made of its setup.
 *
 * ```text
 * initializer   setup(owners, threshold, to, data, fallbackHandler, 0, 0, 0): run once
 *   to, data      setupToL2(singletonL2): on any chain but Ethereum, the Safe writes one more
 *                 event per transaction, which Safe's own service reads
 *                 with an `init` too: a batch of the two, run by MultiSend
 * salt          keccak256(keccak256(initializer) ‖ salt)
 * address       CREATE2(factory, salt, the creation code of the proxy)
 * ```
 *
 * The singleton is the same on every chain, so the address is.
 */
import { Effect } from "effect";
import { address, bytes } from "../abi/types/hex.ts";
import { uint256 } from "../abi/types/integers.ts";
import type * as Call from "../call/Call.ts";
import * as Calls from "../call/Call.ts";
import * as Contracts from "../contract/Contract.ts";
import * as Fn from "../contract/Fn.ts";
import * as Bytes from "../crypto/bytes.ts";
import { word } from "../internal/integer.ts";
import type { _ } from "../internal/names.ts";
import { SafeError } from "../internal/safeError.ts";
import * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import { SENTINEL } from "./account.ts";
import { encode } from "./batch.ts";
import { Contract } from "./contract.ts";
import { type Deployment, deployments } from "./deployments.ts";
import type * as Safe from "./Safe.ts";

const Factory = Contracts.make({
  createProxyWithNonce: Fn.nonpayable<[singleton: _, initializer: _, salt: _]>()(
    "createProxyWithNonce",
    { inputs: [address, bytes, uint256], outputs: address },
  ),
});
const setupToL2 = Fn.nonpayable<[singleton: _]>()("setupToL2", { inputs: [address] });

const refused = (message: string) => new SafeError({ reason: { _tag: "Setup" }, message });

/** Why no Safe can be made of a setup, or nothing. */
const wrongWith = ({
  owners,
  threshold,
  salt = 0n,
  version = "1.4.1",
}: Safe.Setup): string | undefined => {
  if (!Object.hasOwn(deployments, version)) return `There is no new Safe of version ${version}`;
  const never = owners.find((owner) => owner === Address.zero || owner === SENTINEL);
  if (never !== undefined) return `${never} can be no owner of a Safe`;
  const twice = owners.find((owner, index) => owners.indexOf(owner) !== index);
  if (twice !== undefined) return `${twice} is there twice among the owners`;
  if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > owners.length) {
    return `${owners.length} owners cannot give ${threshold} signatures: the threshold goes from 1 to the number of owners`;
  }
  if (salt < 0n || salt >= 2n ** 256n) return `${salt} is no salt: it is a uint256`;
  return undefined;
};

/** The calldata of a function whose arguments are known to fit. */
const dataOf = (call: Call.Call<any, any, any>) =>
  Effect.mapBoth(Calls.encode(call), {
    onSuccess: ({ data }) => data,
    onFailure: (error) =>
      refused(`A Safe cannot be set up with this: ${String((error as Error).message)}`),
  });

/** What a new Safe runs once, as itself. */
const once = Effect.fnUntraced(function* (
  { toL2, singletonL2, multiSend }: Deployment,
  init: Safe.Setup["init"],
) {
  const data = yield* dataOf({ to: toL2, data: setupToL2(singletonL2) });
  if (init === undefined) return { to: toL2, data };
  return {
    to: multiSend,
    data: encode([
      { to: toL2, value: 0n, data, operation: "delegatecall" },
      { ...init, value: 0n, operation: "delegatecall" },
    ]),
  };
});

/** The deployment a setup is of, and the calldata of its `setup`. */
const read = Effect.fnUntraced(function* (setup: Safe.Setup) {
  const wrong = wrongWith(setup);
  if (wrong !== undefined) return yield* refused(wrong);
  const deployment = deployments[setup.version ?? "1.4.1"];
  const { to, data } = yield* once(deployment, setup.init);
  const { owners, threshold, fallbackHandler = deployment.fallbackHandler } = setup;
  const initializer = yield* dataOf(
    Contract(Address.zero).setup(
      owners,
      BigInt(threshold),
      to,
      data,
      fallbackHandler,
      Address.zero,
      0n,
      Address.zero,
    ),
  );
  return { deployment, initializer };
});

/** The hash of hex digits that are whole bytes. */
const hashed = (...parts: ReadonlyArray<string>) =>
  Hash.keccak256(Bytes.fromDigits(parts.join("")));

/** The address a new Safe has. */
export const predict = (setup: Safe.Setup): Effect.Effect<Address.Address, SafeError> =>
  Effect.map(read(setup), ({ deployment, initializer }) => {
    const own = word(setup.salt ?? 0n);
    const salt = hashed(hashed(initializer.slice(2)).slice(2), own);
    const { factory, proxy } = deployment;
    const at = hashed("ff", factory.slice(2), salt.slice(2), proxy.slice(2));
    return `0x${at.slice(-40)}` as Address.Address;
  });

/** The call that makes it. */
export const deploy = (setup: Safe.Setup): Effect.Effect<Call.Write<Address.Address>, SafeError> =>
  Effect.map(read(setup), ({ deployment: { factory, singleton }, initializer }) =>
    Factory(factory).createProxyWithNonce(singleton, initializer, setup.salt ?? 0n),
  );
