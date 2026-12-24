/**
 * The transactions a wallet names as it takes a batch. EIP-5792 has no place for them. Some
 * wallets attach them to the answer of `wallet_sendCalls` all the same, as the documentation of
 * WalletConnect asks for:
 *
 * ```text
 * { id, capabilities: { caip345: { caip2: "eip155:8453", transactionHashes: ["0x…"] } } }
 * ```
 *
 * The convention has the name of CAIP-345, which itself says nothing of hashes, and has a list
 * there. It does not say that there is one per call, nor in which order they come, so nothing is
 * read from their order or their number.
 *
 * No hash is given when the wallet names another chain than the one asked, no transaction, or
 * something that is no hash. The batch has its id all the same, and the wallet is asked.
 */
import { Option, Schema } from "effect";
import * as Hash from "../../primitives/Hash.ts";
import type * as Calls from "../../rpc/shapes/wallet/Calls.ts";

const read = Schema.decodeUnknownOption(
  Schema.Struct({
    caip2: Schema.String,
    transactionHashes: Schema.NonEmptyArray(Hash.schema),
  }),
);

/** The transactions named in what `wallet_sendCalls` answered, on the chain the calls are for. */
export const named = (
  { capabilities }: Calls.Result,
  chainId: number,
): ReadonlyArray<Hash.Hash> | undefined =>
  read(capabilities?.["caip345"]).pipe(
    Option.filter(({ caip2 }) => caip2 === `eip155:${chainId}`),
    Option.map(({ transactionHashes }) => [...new Set(transactionHashes)]),
    Option.getOrUndefined,
  );
