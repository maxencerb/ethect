/**
 * A smart account as the signer of a program.
 *
 * ```text
 * Tx.send(calls)     one operation of all the calls: they succeed or fail as one
 *   prepared         operation/prepare.ts, on a free nonce                      account/lanes.ts
 *   signed           by the account
 *   sent             the hash of the operation is the handle Tx.wait is given
 *     the chain says an operation of another program used its nonce → once more, on another key
 * Tx.wait(handle)    account/status.ts
 * Signer.sign…       the account's own signature, wrapped while it is not deployed (ERC-6492)
 * ```
 */
import { Effect, type Layer, Predicate } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import { required } from "../../internal/capability.ts";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import { set } from "../../internal/fields.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { blockNumber } from "../../rpc/namespaces/eth/client.ts";
import { SignerError } from "../../signer/errors.ts";
import { failed, holds } from "../../signer/local/signs.ts";
import { type Both, both, type Capabilities, Sender, type Signer } from "../../signer/service.ts";
import * as Transport from "../../transport/service.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import { ask } from "../../internal/ask.ts";
import { Bundler } from "../bundler/service.ts";
import { deploys } from "../operation/forms.ts";
import {
  type Arrival,
  arrivalOf,
  executions,
  type Failure,
  prepared,
} from "../operation/prepare.ts";
import { asSignerError, UserOperationRefused } from "../operation/refused.ts";
import { sent } from "../operation/send.ts";
import { sign } from "../operation/sign.ts";
import { Paymaster } from "../Paymaster.ts";
import type { Execution, Options, SmartAccount } from "../SmartAccount.ts";
import type { Fees } from "../UserOperation.ts";
import { wrapped } from "./erc6492.ts";
import * as Lanes from "./lanes.ts";
import { statusOf } from "./status.ts";

/** The kind of the handles it gives: the id of one is the hash of an operation. */
const KIND = "erc4337";

type Submission = Parameters<Sender["Service"]["submit"]>[0];

/** All the calls of an operation succeed or fail as one, and somebody may be asked to sign it. */
const capabilities: Capabilities = { atomic: "supported", unattended: false, all: {} };

const unsupported = (reason: TxUnsupported["reason"], message: string) =>
  Effect.fail(new TxUnsupported({ reason, message }));

/** The fields of a transaction that an operation has too: `gas` is the limit of its calls. */
type Given = Pick<Tx.Fields, "gas" | "maxFeePerGas" | "maxPriorityFeePerGas">;

/** What a transaction field is in an operation, and the ones that are nothing in it. */
const fieldsOf = (fields: Submission["fields"]) => {
  const one = Array.isArray(fields) ? (fields.length === 1 ? fields[0] : undefined) : fields;
  if (fields !== undefined && one === undefined) {
    return unsupported(
      "signing",
      "The calls of a user operation are one: it has one set of fields, and not one per call",
    );
  }
  const { gas, maxFeePerGas, maxPriorityFeePerGas, ...rest } = set(one as Tx.Fields | undefined);
  const [stray] = Object.keys(rest);
  return stray === undefined
    ? Effect.succeed({ gas, maxFeePerGas, maxPriorityFeePerGas })
    : unsupported(
        "signing",
        `A user operation has no place for the field ${stray}: gas, maxFeePerGas and maxPriorityFeePerGas are those it takes`,
      );
};

/** The fees that were set, and those of the bundler for what was not. */
const feesOf = ({
  maxFeePerGas: cap,
  maxPriorityFeePerGas: tip,
}: Given): Effect.Effect<Fees, Transport.Error, Bundler | Transport.Transport> =>
  cap !== undefined && tip !== undefined
    ? Effect.succeed({ maxFeePerGas: cap, maxPriorityFeePerGas: tip })
    : Effect.flatMap(Bundler, ({ fees }) =>
        Effect.map(fees, (asked) => {
          const maxFeePerGas =
            cap ?? (tip === undefined || tip < asked.maxFeePerGas ? asked.maxFeePerGas : tip);
          const suggested = tip ?? asked.maxPriorityFeePerGas;
          return {
            maxFeePerGas,
            maxPriorityFeePerGas: suggested < maxFeePerGas ? suggested : maxFeePerGas,
          };
        }),
      );

/** The failures of an operation, as those of a signer. */
const asSigner = <A, E, R>(
  effect: Effect.Effect<A, E | UserOperationRefused | AbiError, R>,
): Effect.Effect<A, Exclude<E, UserOperationRefused | AbiError> | SignerError, R> =>
  Effect.mapError(effect, (error) => {
    if (Predicate.isTagged(error, "UserOperationRefused")) return asSignerError(error);
    if (Predicate.isTagged(error, "AbiError")) return failed("Unknown", error.message);
    return error as Exclude<E, UserOperationRefused | AbiError>;
  });

/** A node or a bundler that did not say: for the functions of a signer that fail as one. */
const unanswered = (error: Transport.Error): SignerError =>
  error._tag === "RpcError"
    ? new SignerError({ reason: "Unknown", message: error.message, cause: error })
    : failed("Disconnected", error.message);

/** The chain an operation is for is the one of the bundler, which runs no other. */
const onChain = (bundler: Bundler["Service"], asked: number) =>
  asked === bundler.chainId
    ? Effect.void
    : Effect.fail(
        failed(
          "ChainMismatch",
          `The calls are for chain ${asked}, and the bundler is on chain ${bundler.chainId}`,
        ),
      );

const make = Effect.fnUntraced(function* (
  account: SmartAccount,
  paymaster: Paymaster["Service"] | undefined,
  { firstNonceKey = 0n }: Options,
) {
  const { address, entryPoint, deployment } = account;
  const bundler = yield* Bundler;
  const transport = yield* Transport.Transport;
  // A node that cannot say is not contradicted: its answers will.
  yield* onChain(
    bundler,
    yield* Effect.catch(transportChainId, () => Effect.succeed(bundler.chainId)),
  );
  const held = holds(address);
  const lanes = Lanes.make(account, firstNonceKey);

  // A contract that is deployed stays: it is looked for until it is there. An account that
  // delegates may stop, or take the code of another contract: it is looked at each time.
  let arrived = false;
  const arrival = Effect.suspend(() =>
    arrived
      ? Effect.succeed<Arrival>({})
      : Effect.tap(arrivalOf(account, bundler.chainId), ({ factory }) =>
          Effect.sync(() => {
            arrived = deployment !== undefined && factory === undefined;
          }),
        ),
  );

  /** The calls as an operation on its way, by its hash. */
  const operate = (
    calls: ReadonlyArray<Execution>,
    given: Given,
    passing?: Lanes.Lane,
  ): Effect.Effect<Hash.Hash, Failure, Bundler | Transport.Transport> => {
    let tried: Lanes.Lane | undefined;
    return lanes
      .on(
        Effect.fnUntraced(function* (lane) {
          tried = lane;
          const { operation: unsigned, since } = yield* Effect.all(
            {
              operation: prepared({
                account,
                calls,
                nonce: lanes.nonce(lane),
                arrival,
                fees: feesOf(given),
                gas: given.gas === undefined ? {} : { callGasLimit: given.gas },
                paymaster,
              }),
              since: ask(blockNumber()),
            },
            { concurrency: "unbounded" },
          );
          const operation = yield* sign(account, unsigned);
          const hash = yield* sent(entryPoint, operation, Effect.succeed(since));
          lanes.sent(hash, { lane, nonce: operation.nonce, since, deploys: deploys(operation) });
          return hash;
        }),
        passing,
      )
      .pipe(
        Effect.catchTag("UserOperationRefused", (refusal) => {
          if (refusal.reason !== "Nonce" || tried === undefined) return Effect.fail(refusal);
          lanes.refused(tried);
          // The chain says that an operation of another program used the nonce: this one can never
          // run, and is prepared again, once, where that other one is not.
          return passing === undefined ? operate(calls, given, tried) : Effect.fail(refusal);
        }),
      );
  };

  /** A signature of the account, as `isValidSignature` takes it whether there is code or not. */
  const signature = Effect.fnUntraced(function* <E>(signed: Effect.Effect<Hex.Hex, E>) {
    const hex = yield* signed;
    if (deployment === undefined) return hex;
    const { factory } = yield* arrival.pipe(
      asSigner,
      Effect.catchTags({
        RpcError: (error) => Effect.fail(unanswered(error)),
        TransportError: (error) => Effect.fail(unanswered(error)),
      }),
      Effect.provideService(Transport.Transport, transport),
    );
    return factory === undefined ? hex : yield* asSigner(wrapped(deployment, hex));
  });

  const signer: Signer["Service"] = {
    accounts: Effect.succeed([address]),
    signMessage: (from, message) =>
      Effect.andThen(held(from), signature(account.signMessage(message, bundler.chainId))),
    signTypedData: (from, data) =>
      Effect.andThen(held(from), signature(account.signTypedData(data, bundler.chainId))),
  };

  const sender: Sender["Service"] = {
    accounts: Effect.succeed([address]),
    capabilities: (from) => Effect.as(held(from), capabilities),
    submit: Effect.fnUntraced(function* ({
      calls,
      from,
      chainId,
      capabilities: asked,
      delegate,
      fields,
    }) {
      yield* held(from);
      if (delegate !== undefined) {
        return yield* unsupported(
          "signing",
          `A smart account does not take the code of ${delegate.address} as it sends: Tx.delegate is for a signer with a key, and SmartAccount.simple7702 delegates in its first operation`,
        );
      }
      const lacking = required(asked);
      if (lacking !== undefined) {
        return yield* unsupported(
          "capability",
          `A smart account has no capability "${lacking}": it is this program that makes its operations`,
        );
      }
      const runs = yield* executions(calls);
      const given = yield* fieldsOf(fields);
      yield* onChain(bundler, chainId);
      const id = yield* operate(runs, given).pipe(
        asSigner,
        Effect.provideService(Bundler, bundler),
      );
      return { _tag: "Handle", kind: KIND, id, from, chainId: bundler.chainId };
    }),
    status: (handle) =>
      handle.kind !== KIND
        ? Effect.fail(
            failed(
              "Unknown",
              `A smart account gives handles of the kind "${KIND}", and this one is "${handle.kind}"`,
            ),
          )
        : statusOf(account, lanes, handle.id as Hash.Hash).pipe(
            Effect.provideService(Bundler, bundler),
            Effect.mapError((error) =>
              error._tag === "AbiError" ? failed("Unknown", error.message) : unanswered(error),
            ),
          ),
    signTransaction: () =>
      unsupported(
        "signing",
        "A smart account signs user operations, and no transaction: UserOperation.prepare and sign give one",
      ),
  };
  return { signer, sender } satisfies Both;
});

/**
 * A smart account as the signer of a program: `Tx.send` makes one user operation of its calls.
 * The account pays for its gas, with ether it holds or that it left in the entry point.
 *
 * ```text
 * service   gives Signer.Signer and Signer.Sender, from what the account needs, Bundler and
 *           Transport
 * RPC       none when it is built, beside those of the account
 * ```
 */
export const signer = <E, R>(
  account: Effect.Effect<SmartAccount, E, R>,
  options: Options = {},
): Layer.Layer<Signer | Sender, E | SignerError, R | Bundler | Transport.Transport> =>
  both(Effect.flatMap(account, (account) => make(account, undefined, options))) as never;

/**
 * A smart account as the signer of a program, whose gas somebody else pays: each operation is
 * shown to the `Paymaster` before it is signed. A program that forgets to give one does not
 * compile.
 *
 * ```text
 * service   gives Signer.Signer and Signer.Sender, from what the account needs, Bundler,
 *           Paymaster and Transport
 * RPC       none when it is built, beside those of the account
 * ```
 */
export const sponsored = <E, R>(
  account: Effect.Effect<SmartAccount, E, R>,
  options: Options = {},
): Layer.Layer<Signer | Sender, E | SignerError, R | Bundler | Paymaster | Transport.Transport> =>
  both(
    Effect.gen(function* () {
      const paymaster = yield* Paymaster;
      return yield* make(yield* account, paymaster, options);
    }),
  ) as never;
