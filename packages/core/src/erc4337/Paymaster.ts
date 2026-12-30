/**
 * Who pays for the gas of an operation, when it is not the account: a service that sponsors it
 * (ERC-7677), or a contract of your own.
 *
 * `SmartAccount.sponsored` asks it for each operation, twice unless the stub is final:
 *
 * ```text
 * stub   before the gas is estimated     fields of the length of the real ones
 * data   once the gas is known           the real ones, which sign the gas and the fees
 * ```
 */
import { Context, Effect, Layer, type Schema } from "effect";
import type { AbiError } from "../errors/AbiError.ts";
import type { CodecError } from "../errors/CodecError.ts";
import { ask } from "../internal/ask.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import { getPaymasterData, getPaymasterStubData } from "../rpc/namespaces/PaymasterRpc.ts";
import type * as PaymasterData from "../rpc/shapes/bundler/PaymasterData.ts";
import { bare, type TransportUnknownChain } from "../transport/chains.ts";
import type { Connected } from "../transport/connector.ts";
import * as Transport from "../transport/service.ts";
import { paymasterOf } from "./operation/forms.ts";
import { isRefusal, UserOperationRefused } from "./operation/refused.ts";
import { unsigned } from "./operation/wire.ts";
import type * as UserOperation from "./UserOperation.ts";

/** The operation somebody is asked to pay for, and where it runs. */
export interface Request extends UserOperation.On {
  readonly operation: UserOperation.Unsigned;
}

/** The fields of an operation that say who pays for it. */
export interface Sponsorship {
  readonly paymaster: Address.Address;
  readonly paymasterData: Hex.Hex;
  /** What the contract may spend while it checks the operation. Left out, it is estimated. */
  readonly paymasterVerificationGasLimit?: bigint;
  /** What it may spend after the calls. Left out, it is estimated. */
  readonly paymasterPostOpGasLimit?: bigint;
}

/**
 * The sponsorship an estimate is made with. `isFinal`: it is the real one, and `data` is not asked.
 */
export interface Stub extends Sponsorship {
  readonly isFinal?: boolean;
}

/**
 * Who pays. `Paymaster.layer` is a service that sponsors operations.
 * `Layer.succeed(Paymaster.Paymaster)({ stub, data })` is a contract of your own, whose refusal
 * is a `UserOperation.Refused`.
 */
export class Paymaster extends Context.Service<
  Paymaster,
  {
    /** Before the gas is estimated: the sponsorship, or one as long. */
    readonly stub: (
      request: Request,
    ) => Effect.Effect<Stub, UserOperationRefused | AbiError | Transport.Error>;
    /**
     * Once the gas is known. The operation has the fields of the stub. Only the fields of
     * the sponsorship in the answer replace them.
     */
    readonly data: (
      request: Request,
    ) => Effect.Effect<Sponsorship, UserOperationRefused | AbiError | Transport.Error>;
  }
>()("@ethect/core/erc4337/Paymaster") {}

/** What a service asks for beside the operation. */
export interface Options {
  /** In the words of the service: a policy, a token to be paid in. */
  readonly context?: { readonly [name: string]: Schema.Json };
}

const refused = (message: string) =>
  new UserOperationRefused({ reason: { _tag: "Paymaster" }, message });

/** The fields the service answered with, whichever of the two forms it has them in. */
const sponsorship = (answer: PaymasterData.PaymasterData) => {
  const { paymasterAndData, ...fields } = answer;
  const { paymaster, paymasterData = "0x" } =
    paymasterAndData === undefined ? fields : { ...fields, ...paymasterOf(paymasterAndData) };
  return paymaster === undefined
    ? Effect.fail(refused("The paymaster service answered with no paymaster"))
    : Effect.succeed({ ...fields, paymaster, paymasterData });
};

/** Asks a paymaster service. What it answers with an error is its refusal to pay. */
const asked = <A>(call: Effect.Effect<A, Transport.Error | CodecError, Transport.Transport>) =>
  Effect.catchTag(ask(call), "RpcError", (cause) =>
    Effect.fail(
      isRefusal(cause)
        ? new UserOperationRefused({
            reason: { _tag: "Paymaster" },
            message: `The paymaster service does not pay for the operation: ${cause.message}`,
            cause,
          })
        : cause,
    ),
  );

/**
 * A service that sponsors operations (ERC-7677), from the chain and how the service is reached.
 * It is often at the URL of the bundler.
 *
 * ```text
 * service   gives Paymaster, from what the connector needs
 * RPC       to the service: eth_chainId once. Then pm_getPaymasterStubData for each operation,
 *           and pm_getPaymasterData unless the stub is final
 * ```
 */
export const layer = <R>(
  chain: Connected<R>,
  { context = {} }: Options = {},
): Layer.Layer<Paymaster, TransportUnknownChain, R> =>
  Layer.effect(Paymaster)(
    Effect.map(Layer.build(bare(chain)), (built) => {
      const service = Context.get(built, Transport.Transport);
      return {
        stub: Effect.fnUntraced(
          function* ({ operation, entryPoint, chainId }) {
            const {
              isFinal,
              sponsor: _,
              ...fields
            } = yield* asked(
              getPaymasterStubData(
                yield* unsigned(operation, entryPoint),
                entryPoint.address,
                chainId,
                context,
              ),
            );
            const stub = yield* sponsorship(fields);
            return isFinal === undefined ? stub : { ...stub, isFinal };
          },
          Effect.provideService(Transport.Transport, service),
        ),
        data: Effect.fnUntraced(
          function* ({ operation, entryPoint, chainId }) {
            const operationToPay = yield* unsigned(operation, entryPoint);
            return yield* Effect.flatMap(
              asked(getPaymasterData(operationToPay, entryPoint.address, chainId, context)),
              sponsorship,
            );
          },
          Effect.provideService(Transport.Transport, service),
        ),
      };
    }),
  );
