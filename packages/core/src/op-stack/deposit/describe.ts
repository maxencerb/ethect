/** What a deposit moves, from the receipt of the L1. */
import { address, bytes } from "../../abi/types/hex.ts";
import { indexed } from "../../abi/types/indexed.ts";
import { uint256 } from "../../abi/types/integers.ts";
import type * as Chain from "../../chain/Chain.ts";
import * as Ev from "../../contract/Ev.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import { callOf, type Moved } from "../moved.ts";
import { TransactionDeposited } from "../OptimismPortal.ts";
import { isKnown, type Transaction, transactionOf } from "./transactions.ts";

const ETHBridgeInitiated = Ev.make("ETHBridgeInitiated", {
  from: indexed(address),
  to: indexed(address),
  amount: uint256,
  extraData: bytes,
});

const ERC20BridgeInitiated = Ev.make("ERC20BridgeInitiated", {
  localToken: indexed(address),
  remoteToken: indexed(address),
  from: indexed(address),
  to: address,
  amount: uint256,
  extraData: bytes,
});

const bridged = (
  event: InstanceType<typeof ETHBridgeInitiated> | InstanceType<typeof ERC20BridgeInitiated>,
): Moved => {
  const { from, to, amount } = event;
  return event._tag === "ETHBridgeInitiated"
    ? { _tag: "Ether", from, to, amount }
    : { _tag: "Token", token: event.localToken, remoteToken: event.remoteToken, from, to, amount };
};

/** What a deposit moves that did not come from the bridge. */
const called = ({ from, to, mint, value, input: data }: Transaction): Moved =>
  // ether that stays with its sender, or that they had on the L2 already, is no plain transfer
  to === undefined || mint !== value
    ? { _tag: "Message", from, ...(to && { to }), value: mint, data }
    : callOf(from, to, value, data);

/**
 * The bridge says what it takes, then the portal has its deposit, with no log of theirs between.
 * So the event of the bridge is believed, and not the bytes of the deposit: anyone can deposit a
 * message that looks like one of the bridge, which the L2 refuses.
 */
export const describe = (
  chain: Chain.OpStack,
  { logs }: { readonly logs: Receipt.Receipt["logs"] },
): ReadonlyArray<Moved> => {
  const { portal, l1StandardBridge } = chain.opStack;
  const events = Ev.decode(
    [ETHBridgeInitiated, ERC20BridgeInitiated, TransactionDeposited],
    logs.filter(({ address }) => address === portal || address === l1StandardBridge),
  );
  return events.flatMap((event, index) => {
    if (event._tag !== "TransactionDeposited" || !isKnown(event)) return [];
    const before = events[index - 1];
    return before === undefined || before._tag === "TransactionDeposited"
      ? called(transactionOf(event))
      : bridged(before);
  });
};
