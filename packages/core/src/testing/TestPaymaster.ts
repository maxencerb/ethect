/**
 * A paymaster for tests: a contract on the node of the test that pays for any operation, and a
 * test that says which ones. No service, no key of one, and nothing to compile.
 *
 * The contract checks nothing. That of a service refuses an operation that was changed after it was
 * sponsored, or that comes too late: this one pays.
 */
import { Effect, Layer, Semaphore } from "effect";
import * as Fn from "../contract/Fn.ts";
import { Contract, type EntryPoint } from "../erc4337/EntryPoint.ts";
import { heldBy } from "../erc4337/operation/reads.ts";
import { UserOperationRefused } from "../erc4337/operation/refused.ts";
import { Paymaster, type Request } from "../erc4337/Paymaster.ts";
import { ask } from "../internal/ask.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import { setCode } from "../rpc/namespaces/anvil/state.ts";
import { accounts } from "../rpc/namespaces/eth/client.ts";
import { sendTransactionSync } from "../rpc/namespaces/eth/sending.ts";
import * as Transport from "../transport/service.ts";

/** What the sponsor of a test does. */
export interface Options {
  /**
   * Whether it pays for an operation. It is asked once for each, before the gas is known. Default:
   * it pays for all.
   */
  readonly approve?: (request: Request) => boolean;
}

/** Where the contract is put. Nobody has the key of this address. */
const ADDRESS = "0x7e57ba5e7e57ba5e7e57ba5e7e57ba5e7e57ba5e" as Address.Address;

/**
 * A contract that says yes to every operation: whatever it is asked, it answers an empty `context`
 * and `validationData` 0, as `validatePaymasterUserOp` does. With no context it is not called after.
 *
 * ```text
 * PUSH1 0x40  PUSH1 0  MSTORE    where the context starts. Its length and the 0 are zeros already
 * PUSH1 0x60  PUSH1 0  RETURN
 * ```
 */
const CODE: Hex.Hex = "0x604060005260606000f3";

const ETHER = 10n ** 18n;

/** What it leaves in an entry point to pay with, and when it leaves it again. */
const DEPOSIT = 10n * ETHER;
const LOW = ETHER;

const sponsorship = {
  paymaster: ADDRESS,
  paymasterData: "0x",
  paymasterVerificationGasLimit: 100_000n,
  paymasterPostOpGasLimit: 0n,
  // it signs nothing: there is no more to ask once the gas is known
  isFinal: true,
} as const;

/**
 * A paymaster over the node in context, that needs no service: give it to `SmartAccount.sponsored`.
 * An operation that `approve` says no to fails as one that a service does not pay for: a
 * `UserOperation.Refused`, with the reason `Paymaster`.
 *
 * The first operation for an entry point puts the contract on the chain, and ether in the entry
 * point for it. That is one transaction more, and one block, from the last account of the node.
 *
 * ```text
 * service   gives Paymaster.Paymaster, from Transport
 * RPC       eth_getBalance and eth_call for each operation: what is left to pay with
 *           below 1 ether: anvil_setCode, eth_accounts, eth_sendTransactionSync
 * ```
 */
export const layer = ({ approve = () => true }: Options = {}): Layer.Layer<
  Paymaster,
  never,
  Transport.Transport
> =>
  Layer.effect(Paymaster)(
    Effect.gen(function* () {
      const node = yield* Transport.Transport;
      // two operations at once leave ether once
      const lock = yield* Semaphore.make(1);
      const ready = Effect.fnUntraced(
        function* (entryPoint: EntryPoint) {
          // it holds no ether of its own: this is what it has left there
          const left = yield* heldBy(ADDRESS, entryPoint);
          if (left !== undefined && left >= LOW) return;
          const data = yield* Fn.encodeCall(Contract.depositTo(ADDRESS));
          yield* ask(setCode(ADDRESS, CODE));
          const from = (yield* ask(accounts())).at(-1)!;
          yield* ask(sendTransactionSync({ from, to: entryPoint.address, data, value: DEPOSIT }));
        },
        Semaphore.withPermit(lock),
        Effect.provideService(Transport.Transport, node),
      );
      const answer = (request: Request): ReturnType<Paymaster["Service"]["stub"]> =>
        approve(request)
          ? Effect.as(ready(request.entryPoint), sponsorship)
          : Effect.fail(
              new UserOperationRefused({
                reason: { _tag: "Paymaster" },
                message: "The paymaster does not pay for the operation: the test said no",
              }),
            );
      return { stub: (request) => Effect.suspend(() => answer(request)), data: answer };
    }),
  );
