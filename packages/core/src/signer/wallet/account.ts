/**
 * Whether the account of a wallet is a contract. A contract has no transaction of its own: what
 * its wallet answers `eth_sendTransaction` with may be the id of something else, such as the
 * hash the owners of a Safe sign, which no node has ever heard of.
 *
 * ```text
 * eth_getCode(account, "latest")   asked of the node, and nothing of the wallet
 *   0x                             a key, or an account not deployed yet: asked again next time,
 *                                  since its first transaction may deploy it
 *   0xef0100…                      a key that runs the code of a contract (EIP-7702): it still
 *                                  signs its own transactions. Asked again next time
 *   anything else                  a contract, for as long as what `make` gave is held: the life of
 *                                  a signer, or one plan
 *   the node fails, or says        taken for a key: the wallet is asked then, whatever the node
 *   nothing for 2 seconds          does. Asked again next time
 * ```
 */
import { Effect } from "effect";
import { isDelegated } from "../../delegation/code.ts";
import { ask } from "../../internal/ask.ts";
import type * as Address from "../../primitives/Address.ts";
import { getCode } from "../../rpc/namespaces/eth/state.ts";
import type { Transport } from "../../transport/service.ts";

/** Says whether an account is a contract on a chain, the one of the transport in context. */
export type IsContract = (
  account: Address.Address,
  chainId: number,
) => Effect.Effect<boolean, never, Transport>;

export const make = (): IsContract => {
  const contracts = new Set<string>();
  return (account, chainId) =>
    Effect.suspend(() => {
      const key = `${account}:${chainId}`;
      if (contracts.has(key)) return Effect.succeed(true);
      return ask(getCode(account, "latest")).pipe(
        Effect.map((code) => {
          const is = code !== "0x" && !isDelegated(code);
          if (is) contracts.add(key);
          return is;
        }),
        Effect.timeout("2 seconds"),
        Effect.orElseSucceed(() => false),
      );
    });
};
