/**
 * Asks an account itself whether a signature is its own, with `isValidSignature(bytes32,bytes)`
 * (ERC-1271). Without the code of the validator: only an account that is deployed answers.
 */
import { Effect } from "effect";
import { execute } from "../../call/direct.ts";
import type { Request } from "../../call/Reader.ts";
import { Options } from "../../call/read.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Transport from "../../transport/Transport.ts";

/** The digits of a number or of an address, as those of one ABI word. */
export const padded = (digits: string) => digits.padStart(64, "0");

/** Whole bytes as the ABI encodes `bytes`: how many they are, then the bytes up to a whole word. */
export const tail = (signature: Hex.Hex) => {
  const bytes = signature.slice(2);
  const words = bytes.padEnd(Math.ceil(bytes.length / 64) * 64, "0");
  return `${padded((bytes.length / 2).toString(16))}${words}`;
};

/** The selector of `isValidSignature(bytes32,bytes)` (ERC-1271). */
const SELECTOR = "0x1626ba7e";

/**
 * What an account answers for a signature that is its own: those four bytes in a whole word. An
 * address that answers what it was asked, such as the precompile at `0x…04`, starts with them too.
 */
const YES = SELECTOR.padEnd(66, "0");

/** `isValidSignature(digest, signature)`, as the ABI encodes the call. */
export const question = (digest: Hash.Hash, signature: Hex.Hex): Hex.Hex =>
  `${SELECTOR}${digest.slice(2)}${padded("40")}${tail(signature)}`;

/**
 * What a contract that is never made answers a node: the byte `01` when a call to `address` with
 * `data` ends well, and `00` when it reverts or crashes. The code of its constructor, by hand:
 *
 * ```text
 * RETURNDATASIZE RETURNDATASIZE             nothing is read of the answer: these are two zeros
 * PUSH1 43 CODESIZE SUB                     how long `data` is: it comes after these 43 bytes
 * DUP1 PUSH1 43 RETURNDATASIZE CODECOPY     into the memory
 * RETURNDATASIZE PUSH20 address GAS STATICCALL
 * PUSH1 0 MSTORE8 PUSH1 1 PUSH1 0 RETURN    whether it ended well
 * ```
 */
export const attempt = (address: Address.Address, data: Hex.Hex): Hex.Hex =>
  `0x3d3d602b380380602b3d393d73${address.slice(2)}5afa60005360016000f3${data.slice(2)}`;

/**
 * What a contract answers `data`, and nothing, `0x`, when it reverts or crashes: an opcode that
 * does not exist, a jump to nowhere, no gas left.
 *
 * Nodes have no common error for a crash: Geth gives it the code of a request it cannot read. So a
 * node that answers with an error is asked again, whether the call ends well. When it does not, the
 * contract is at fault. When it does, or the node fails at that too, the error is the node's.
 */
export const answer = Effect.fnUntraced(function* (
  to: Address.Address,
  data: Hex.Hex,
  block: Request["block"],
): Effect.fn.Return<Hex.Hex, Transport.Error, Transport.Transport> {
  const asked = { block, batch: false } as const;
  return yield* execute({ ...asked, to, data }).pipe(
    Effect.catchTag("RpcError", (error) =>
      execute({ ...asked, to: undefined, data: attempt(to, data) }).pipe(
        Effect.catch(() => Effect.fail(error)),
        Effect.flatMap((ended) =>
          ended === "0x00" ? Effect.succeed("0x" as const) : Effect.fail(error),
        ),
      ),
    ),
    Effect.catchTag("RevertUnknown", () => Effect.succeed("0x" as const)),
  );
});

/**
 * Whether the account says the signature is its own, at the block piped with `Call.block` or the
 * latest. A call that reverts or crashes is a no.
 */
export const ask: (
  address: Address.Address,
  digest: Hash.Hash,
  signature: Hex.Hex,
) => Effect.Effect<boolean, Transport.Error, Transport.Transport> = Effect.fnUntraced(
  function* (address, digest, signature) {
    const { block = "latest" } = yield* Options;
    // The first word, as a contract reads the answer. An address with no code answers nothing.
    return (yield* answer(address, question(digest, signature), block)).slice(0, 66) === YES;
  },
);
