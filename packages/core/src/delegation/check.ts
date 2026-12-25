/**
 * Whether the chain would apply an authorization, by the steps it takes itself (EIP-7702). It
 * passes over one that fails any of them, and says nothing. The contract is no step of the chain:
 * whoever signs chooses it.
 *
 * ```text
 * its chain is 0 or this one           eth_chainId, once per transport
 * someone signed it                    recovered here
 * it is for the contract asked about   compared here, when the options name one
 * the account has no code of its own   eth_getCode               ┐ sent together
 * the account is at its nonce          eth_getTransactionCount   ┘
 * ```
 */
import { Effect, Option, Result } from "effect";
import { Options } from "../call/read.ts";
import * as Signed from "../crypto/authorization.ts";
import { ask } from "../internal/ask.ts";
import { chainId } from "../internal/chainId.ts";
import type * as Address from "../primitives/Address.ts";
import { getCode, getTransactionCount } from "../rpc/namespaces/eth/state.ts";
import type * as Authorization from "../rpc/shapes/chain/Authorization.ts";
import type * as Transport from "../transport/service.ts";
import { fromCode } from "./code.ts";
import { DelegationSkipped as Skipped } from "./errors.ts";

export const check: (
  authorization: Authorization.Authorization,
  options?: { readonly delegate: Address.Address },
) => Effect.Effect<Address.Address, Skipped | Transport.Error, Transport.Transport> =
  Effect.fnUntraced(function* (authorization, options) {
    const signed = Signed.recover(authorization);
    if (Result.isFailure(signed)) {
      const { message } = signed.failure;
      return yield* new Skipped({ reason: { _tag: "Signature" }, message });
    }
    const authority = signed.success;
    const skipped = (reason: Skipped["reason"], message: string) =>
      new Skipped({ reason, authority, message });
    if (options !== undefined && authorization.address !== options.delegate) {
      return yield* skipped(
        { _tag: "Delegate" },
        `The authorization is signed for the contract ${authorization.address}, and not for ${options.delegate}`,
      );
    }
    const here = yield* chainId;
    if (authorization.chainId !== 0n && authorization.chainId !== BigInt(here)) {
      return yield* skipped(
        { _tag: "Chain" },
        `The authorization is signed for chain ${authorization.chainId}, and this is chain ${here}`,
      );
    }
    const { block = "latest" } = yield* Options;
    const [code, nonce] = yield* Effect.all(
      [ask(getCode(authority, block)), ask(getTransactionCount(authority, block))],
      { concurrency: "unbounded" },
    );
    if (code !== "0x" && Option.isNone(fromCode(code))) {
      return yield* skipped(
        { _tag: "Code" },
        `${authority} is a contract: only an account without code of its own takes that of another`,
      );
    }
    if (BigInt(nonce) !== authorization.nonce) {
      return yield* skipped(
        { _tag: "Nonce" },
        `The authorization is signed for the nonce ${authorization.nonce}, and ${authority} is at ${nonce}`,
      );
    }
    return authority;
  });
