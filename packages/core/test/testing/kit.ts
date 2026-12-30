/** What the tests of the fakes share: who sends, a contract to call, and an app on a wallet. */
import { Effect } from "effect";
import { decodeFunctionResult, encodeFunctionData } from "viem";
import { type Address, Eip1193 } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import type { TestWallet } from "../../src/testing.ts";
import * as Probe from "../fixtures/contracts/Probe.ts";

/** The first two accounts of the node. */
export const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

/** Runs a program as an app does: every request goes to the wallet. */
export const through = (wallet: TestWallet.TestWallet) =>
  Effect.provide(Eip1193.layer(wallet.provider));

/** The calls of the probe. */
export const set = (value: bigint) =>
  encodeFunctionData({ abi: Probe.abi, functionName: "set", args: [value] });
export const fail = encodeFunctionData({ abi: Probe.abi, functionName: "fail" });
export const pay = encodeFunctionData({ abi: Probe.abi, functionName: "pay" });

/** The value the probe holds. */
export const valueOf = (probe: Address.Address) =>
  Effect.map(
    Eth.call({ to: probe, data: encodeFunctionData({ abi: Probe.abi, functionName: "value" }) }),
    (data) => decodeFunctionResult({ abi: Probe.abi, functionName: "value", data }),
  );
