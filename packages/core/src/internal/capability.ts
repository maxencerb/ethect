import type * as WalletCapabilities from "../rpc/shapes/wallet/WalletCapabilities.ts";

/**
 * The first capability asked for that is not marked `optional`. A signer with
 * no capability to offer cannot give that one: it refuses what asks for it.
 */
export const required = (
  ...requests: ReadonlyArray<WalletCapabilities.Asked | WalletCapabilities.Request | undefined>
): string | undefined =>
  requests
    .flatMap((request) => Object.entries(request ?? {}))
    .find(([, capability]) => capability !== undefined && capability.optional !== true)?.[0];
