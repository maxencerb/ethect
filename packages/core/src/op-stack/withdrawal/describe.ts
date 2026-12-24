/** What a withdrawal moves, from the message the L2 keeps of it. */
import { Result } from "effect";
import { address, bytes } from "../../abi/types/hex.ts";
import { uint256 } from "../../abi/types/integers.ts";
import * as Fn from "../../contract/Fn.ts";
import { calledOf } from "../../contract/internal/called.ts";
import type { _ } from "../../internal/names.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { callOf, type Moved } from "../moved.ts";
import { L2_MESSENGER, L2_STANDARD_BRIDGE } from "../predeploys.ts";
import type { Withdrawal } from "../Withdrawal.ts";

const relayMessage = Fn.payable<
  [nonce: _, sender: _, target: _, value: _, minGasLimit: _, message: _]
>()("relayMessage", { inputs: [uint256, address, address, uint256, uint256, bytes] });

const finalizeBridgeETH = Fn.payable<[from: _, to: _, amount: _, extraData: _]>()(
  "finalizeBridgeETH",
  { inputs: [address, address, uint256, bytes] },
);

const finalizeBridgeERC20 = Fn.nonpayable<
  [localToken: _, remoteToken: _, from: _, to: _, amount: _, extraData: _]
>()("finalizeBridgeERC20", { inputs: [address, address, address, address, uint256, bytes] });

/** The arguments of a call of `fn`. None when the data is no such call. */
const argsOf = <Args extends ReadonlyArray<unknown>>(
  fn: Fn.Fn<string, Args, any, any, any>,
  data: Hex.Hex,
) =>
  Result.match(calledOf([fn], data), {
    onFailure: () => undefined,
    onSuccess: ({ args }) => args as unknown as Args,
  });

/**
 * A token is a call in a call: the messenger of the L1 is called, which calls the bridge there.
 * Each sender is read first. The L2 writes it, so that nobody else has a message of the bridge.
 */
export const describe = ({ sender, target, value, data }: Withdrawal): Moved => {
  const relayed = sender === L2_MESSENGER ? argsOf(relayMessage, data) : undefined;
  if (relayed === undefined) return callOf(sender, target, value, data);
  const [, from, to, ether, , message] = relayed;
  if (from === L2_STANDARD_BRIDGE) {
    const given = argsOf(finalizeBridgeERC20, message);
    if (given !== undefined) {
      // the bridge of the L1 is told its own token first
      const [remoteToken, token, from, to, amount] = given;
      return { _tag: "Token", token, remoteToken, from, to, amount };
    }
    const bridged = argsOf(finalizeBridgeETH, message);
    if (bridged !== undefined) {
      const [from, to, amount] = bridged;
      return { _tag: "Ether", from, to, amount };
    }
  }
  return callOf(from, to, ether, message);
};
