/**
 * ERC-165: what a contract says that it supports, asked as the standard says to ask it.
 *
 * One `supportsInterface` that answers `true` proves little: a contract that answers `true` to
 * everything passes for any standard, and one that burns the gas it is given takes that of the
 * calls beside it. So the standard asks three questions, with 30,000 gas for each. They are asked
 * by a few bytes of code that run in one `eth_call` and are never deployed: all three at one block,
 * and nothing a contract does with its gas is taken for a failure of the node.
 */
import { Effect } from "effect";
import { decode, encode } from "../abi/Abi.ts";
import { bool } from "../abi/types/elementary.ts";
import { bytes4 } from "../abi/types/fixedBytes.ts";
import { address } from "../abi/types/hex.ts";
import * as Call from "../call/Call.ts";
import type * as Address from "../primitives/Address.ts";
import * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/Transport.ts";

/**
 * `supportsInterface(id)` of the contract, `and` whether it gives `answer`. An answer shorter than a
 * word leaves the end of the one before, and each differs from the one before: it never counts.
 */
const asked = (id: string, answer: "00" | "01") =>
  `${id}600452` + //         mstore(4, id): after the selector
  "6020604060246000" + //    what it returns goes to 64, 36 bytes are sent from 0
  "606051617530fa16" + //    and(staticcall(30000, contract, …))
  `60${answer}6040511416`; // and(mload(64) == answer)

/**
 * The code that asks, in place of a constructor: the contract and the id come after it. Any EVM
 * since Constantinople runs it: it has no PUSH0.
 */
const code = () =>
  "0x" +
  "62030d405a10608657" + //      if (gas < 200000) goto short: a no for want of gas is no answer
  "6040608a606039" + //          codecopy(96, 138, 64): the contract at 96, the id at 128
  "6301ffc9a760e01b600052" + //  mstore(0, supportsInterface.selector)
  "6001" + //                    true
  asked("6301ffc9a760e01b", "01") + // it has ERC-165
  asked("63ffffffff60e01b", "00") + // and does not say yes to everything
  asked("608051", "01") + //     and has the interface
  "60005260206000f3" + //        return the answer, one word
  "5b608656"; //                 short: goto short, which the node says is out of gas

/**
 * Whether a contract supports an interface, by its ERC-165 id, as the standard says to ask it:
 * it says yes for ERC-165 itself, no for `0xffffffff`, and yes for `interfaceId`. `false` for an
 * account with no code, and for a contract that reverts, answers no `bool`, or needs more than
 * 30,000 gas to answer. A failure of the node is a failure, never `false`.
 *
 * It is what the contract says of itself: one that lies about its interface gets a `true`.
 *
 * ```ts
 * const isErc721 = Erc165.supports(address, "0x80ac58cd") // Effect<boolean, …>
 * ```
 *
 * ```text
 * service   Call.Reader, Transport
 * RPC       eth_call   one, with no `to`, out of any multicall. At the block piped with Call.block
 *                      or "latest"
 * ```
 */
export const supports: (
  contract: Address.Address,
  interfaceId: Hex.Hex,
) => Effect.Effect<boolean, Call.Error, Call.Reader | Transport.Transport> = Effect.fnUntraced(
  function* (contract, interfaceId) {
    const asks = yield* encode([address, bytes4], [contract, interfaceId]);
    return yield* decode(bool, yield* Call.raw({ data: Hex.concat([code() as Hex.Hex, asks]) }));
  },
);
