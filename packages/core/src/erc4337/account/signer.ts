/**
 * A smart account as the signer of a program.
 *
 * ```text
 * Tx.send(calls)     one operation of all the calls: they succeed or fail as one
 *   in turn          the operation that puts the account on the chain goes alone  account/first.ts
 *                    nobody can say whether the bundler has that one: a send that waits for it
 *                    gives it the same bytes again first
 *                    its send was cut, and nobody has its handle: it is never given again. The next
 *                    one takes the same nonce, so one of the two runs. When the bundler refuses it
 *                    for the first, it waits for that one, and is prepared again
 *   prepared         operation/prepare.ts, on a free nonce                      account/lanes.ts
 *   signed           by the account
 *   sent             a handle that holds the operation: Tx.wait follows it   operation/pending.ts
 *     the chain says an operation of another program used its nonce,
 *     or deployed the account                                       → once more, on another key
 * Tx.wait(handle)    account/status.ts
 * Signer.sign…       the account's own signature, wrapped while it is not deployed (ERC-6492)
 * ```
 */
import { BigInt as BigInts, Effect, type Layer, Option, Predicate } from "effect";
import { after } from "../../call/suffix.ts";
import * as Delegation from "../../delegation/Delegation.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import * as Bounded from "../../internal/bounded.ts";
import { required } from "../../internal/capability.ts";
import { set, setIn } from "../../internal/fields.ts";
import { leaves, own } from "../../internal/limit.ts";
import { Marking } from "../../internal/mark.ts";
import { quoted } from "../../internal/quoted.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { blockNumber } from "../../rpc/namespaces/eth/client.ts";
import { SignerError, type SignerRejected } from "../../signer/errors.ts";
import { irreplaceable } from "../../signer/irreplaceable.ts";
import type { Reverted } from "../../signer/Estimate.ts";
import { market, within } from "../../signer/local/fees.ts";
import { failed, holds } from "../../signer/local/signs.ts";
import { type Both, both, type Capabilities, Sender, type Signer } from "../../signer/service.ts";
import { signsOn } from "../../signer/signsOn.ts";
import { unanswered } from "../../signer/unanswered.ts";
import { never } from "../../signer/undelegated.ts";
import * as Transport from "../../transport/service.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import { settled } from "../../tx/wait.ts";
import { ask } from "../../internal/ask.ts";
import { callsOnChain, nodeOnChain } from "../bundler/onChain.ts";
import { Bundler } from "../bundler/service.ts";
import { deploys } from "../operation/forms.ts";
import { handleOf, KIND, textOf } from "../operation/pending.ts";
import { arrivalOf, executions, prepared } from "../operation/prepare.ts";
import { asSignerError, UserOperationRefused } from "../operation/refused.ts";
import { given as givenAgain, isSpent, sent } from "../operation/send.ts";
import { sign } from "../operation/sign.ts";
import { Paymaster } from "../Paymaster.ts";
import type { Execution, Options, SmartAccount } from "../SmartAccount.ts";
import type { Fees, UserOperation } from "../UserOperation.ts";
import { wrapped } from "./erc6492.ts";
import * as First from "./first.ts";
import * as Lanes from "./lanes.ts";
import { type Kept, statusOf, type Unknown } from "./status.ts";

/** How long a send waits for the first operation of its account. */
const PATIENCE = "2 minutes";

/** How many operations that it did not send are kept, for who asks about one of them again. */
const REMEMBERED = 1_024;

type Submission = Parameters<Sender["Service"]["submit"]>[0];

/**
 * All the calls of an operation succeed or fail as one, and somebody may be asked to sign it. The
 * code of an app (ERC-8021) goes after the calldata of the operation, where it is looked for.
 */
const capabilities: Capabilities = {
  atomic: "supported",
  unattended: false,
  creates: false,
  all: { dataSuffix: { supported: true } },
};

const unsupported = (reason: TxUnsupported["reason"], message: string) =>
  Effect.fail(new TxUnsupported({ reason, message }));

const undelegated = (delegate: Address.Address) =>
  new TxUnsupported({
    reason: { _tag: "Signing" },
    message: `A smart account does not take the code of ${delegate} as it sends: Tx.delegate is for a signer with a key, and SmartAccount.simple7702 delegates in its first operation`,
  });

const unsigned = () =>
  new TxUnsupported({
    reason: { _tag: "Signing" },
    message:
      "A smart account signs user operations, and no transaction: UserOperation.prepare and sign give one",
  });

/**
 * The account, with the bytes a program asks for after its calls. In one of the calls they are
 * inside the calldata of the operation, and nobody who counts them looks there.
 */
const endingWith = (
  account: SmartAccount,
  asked: Submission["capabilities"] = {},
): Effect.Effect<SmartAccount, TxUnsupported> => {
  const { dataSuffix, ...others } = asked;
  const lacking = required(others);
  if (lacking !== undefined) {
    return unsupported(
      { _tag: "Capability" },
      `A smart account has no capability "${lacking}": it is this program that makes its operations`,
    );
  }
  if (dataSuffix === undefined) return Effect.succeed(account);
  const { value } = dataSuffix;
  if (!Hex.isHex(value) || value.length % 2 !== 0) {
    return unsupported(
      { _tag: "Capability" },
      `The capability "dataSuffix" takes its bytes as { value: "0x…" }, and was given ${quoted(value)}`,
    );
  }
  return Effect.succeed({
    ...account,
    encodeCalls: (calls) => Effect.map(account.encodeCalls(calls), (data) => after(data, value)),
  });
};

/** What an operation fails with until it is on its way: nothing was sent. */
type Failure =
  | UserOperationRefused
  | Reverted
  | SignerRejected
  | SignerError
  | AbiError
  | Transport.Error;

/** The fields of a transaction that an operation has too: `gas` is the limit of its calls. */
type Given = Pick<Tx.Fields, "gas" | "maxFeePerGas" | "maxPriorityFeePerGas">;

const TAKEN: ReadonlyArray<string> = ["gas", "maxFeePerGas", "maxPriorityFeePerGas"];

/** The field of a transaction that is nothing in an operation, if there is one. */
const strayOf = (fields: Tx.Fields): string | undefined =>
  setIn(fields).find((name) => !TAKEN.includes(name));

/**
 * What the fields of a transaction are in an operation. One it has no place for is refused first,
 * whichever call it is for: calls that go one by one would leave without the one that has it.
 */
const fieldsOf = (fields: Submission["fields"] = {}): Effect.Effect<Given, TxUnsupported> => {
  const all = Array.isArray(fields) ? (fields as ReadonlyArray<Tx.Fields>) : [fields as Tx.Fields];
  const stray = all.map(strayOf).find((name) => name !== undefined);
  if (stray !== undefined) {
    return unsupported(
      { _tag: "Signing" },
      `A user operation has no place for the field ${stray}: gas, maxFeePerGas and maxPriorityFeePerGas are those it takes`,
    );
  }
  const [one = {}, ...others] = all;
  return others.length === 0
    ? Effect.succeed(set(one))
    : unsupported(
        { _tag: "Atomic" },
        "The calls of a user operation are one: it has one set of fields, and not one per call",
      );
};

/** The base fee of the node: the bundler says none. */
const baseFee = Effect.flatMap(market, ({ base }) => base);

/** The fees that were set, and those of the bundler for what was not. */
const suggested = ({
  maxFeePerGas: cap,
  maxPriorityFeePerGas: tip,
}: Given): Effect.Effect<Fees, Transport.Error, Bundler | Transport.Transport> =>
  cap !== undefined && tip !== undefined
    ? Effect.succeed({ maxFeePerGas: cap, maxPriorityFeePerGas: tip })
    : Effect.flatMap(Bundler, ({ fees }) =>
        Effect.map(fees, (asked) => {
          const maxFeePerGas =
            cap ?? (tip === undefined || tip < asked.maxFeePerGas ? asked.maxFeePerGas : tip);
          return {
            maxFeePerGas,
            maxPriorityFeePerGas: BigInts.min(tip ?? asked.maxPriorityFeePerGas, maxFeePerGas),
          };
        }),
      );

/** The fees of an operation, under the `maxGasPrice` of its send. */
const feesOf = (given: Given, maxGasPrice: bigint | undefined) =>
  Effect.gen(function* () {
    return yield* within(yield* suggested(given), given, baseFee, maxGasPrice, yield* Marking);
  });

/** The failures of an operation, as those of a signer. */
const asSigner = <A, E, R>(
  effect: Effect.Effect<A, E | UserOperationRefused | AbiError, R>,
): Effect.Effect<A, Exclude<E, UserOperationRefused | AbiError> | SignerError, R> =>
  Effect.mapError(effect, (error) => {
    if (Predicate.isTagged(error, "UserOperationRefused")) return asSignerError(error);
    if (Predicate.isTagged(error, "AbiError")) return failed({ _tag: "Unknown" }, error.message);
    return error as Exclude<E, UserOperationRefused | AbiError>;
  });

const make = Effect.fnUntraced(function* (
  account: SmartAccount,
  paymaster: Paymaster["Service"] | undefined,
  { firstNonceKey = 0n }: Options,
) {
  const { address, entryPoint, deployment, delegation } = account;
  const bundler = yield* Bundler;
  const transport = yield* Transport.Transport;
  yield* nodeOnChain(bundler);
  const held = holds(address);
  const lanes = Lanes.make(account, firstNonceKey);
  const unknown: Unknown = new Map();
  const others: Kept["others"] = Bounded.make(REMEMBERED);

  /** The first operation of the account, while nobody can say whether the bundler has it. */
  let doubted: { readonly hash: Hash.Hash; readonly operation: UserOperation } | undefined;

  /** The first operation of the account, when its send was cut: the bundler may have it. */
  let cut: { readonly hash: Hash.Hash; readonly text: string } | undefined;

  /** Gives a first operation in doubt to the bundler again, before it is waited for. */
  const givenFirst = Effect.fnUntraced(function* (hash: Hash.Hash) {
    if (doubted?.hash !== hash) return;
    if (yield* givenAgain(entryPoint, doubted.operation)) doubted = undefined;
  });

  /** Why a send that waited for the first operation was not sent. */
  const waited = (hash: Hash.Hash, isLost = false) => {
    const notYet = `The account ${address} ${delegation === undefined ? "is not there yet" : "does not run its contract yet"}`;
    return new UserOperationRefused({
      reason: { _tag: "Deployment" },
      message:
        isLost || doubted?.hash === hash
          ? `${notYet}, and nobody can say whether its first operation, ${hash}, is on its way. This one waited two minutes for it, and was not sent`
          : `${notYet}: its first operation, ${hash}, is still on its way after two minutes. This one was not sent. Wait for that one with Tx.wait, then send it again`,
    });
  };

  /** Until the first operation is over, whatever became of it. */
  const ended = (hash: Hash.Hash) =>
    Effect.andThen(
      givenFirst(hash),
      settled(
        {
          _tag: "Handle",
          kind: KIND,
          id: hash,
          from: address,
          chainId: bundler.chainId,
          // no lane has the nonce of one that was cut: its text does
          ...(cut?.hash === hash && { signed: cut.text }),
        },
        { errors: [] },
        {},
      ),
    ).pipe(
      Effect.catchTags({
        TxReverted: () => Effect.void,
        TxDropped: () => Effect.void,
        // Nobody knows whether it runs, and of two that deploy the account one alone can. Two that
        // delegate it run both, each once, unless they have one nonce: the next one goes
        TxLost: () =>
          delegation === undefined || cut?.hash === hash
            ? Effect.fail(waited(hash, true))
            : Effect.void,
      }),
      Effect.timeoutOrElse({
        duration: PATIENCE,
        orElse: () => Effect.fail(waited(hash)),
      }),
      Effect.provideService(Sender, sender),
      Effect.provideService(Bundler, bundler),
    );

  const { arrival, begun, inTurn, over } = First.make({
    read: arrivalOf(account, bundler.chainId),
    stays: deployment !== undefined,
    refused: (error) => Predicate.isTagged(error, "UserOperationRefused"),
    away: lanes.forget,
    ended,
  });

  /** What each look at an operation is told to. */
  const seen: Kept["lanes"] = {
    flight: lanes.flight,
    settled: (hash, usedAt) => {
      // once a key takes its code back there is a first one again, which is behind no other
      if (cut?.hash === hash) cut = undefined;
      lanes.settled(hash, usedAt);
    },
  };

  /** The calls as an operation on its way. */
  const operate = (
    ending: SmartAccount,
    calls: ReadonlyArray<Execution>,
    given: Given,
    maxGasPrice: bigint | undefined,
    passing?: Lanes.Lane,
  ): Effect.Effect<Tx.Handle, Failure, Bundler | Transport.Transport> => {
    let tried: Lanes.Lane | undefined;
    /** The one that was cut, whose nonce this one takes. */
    let before: Hash.Hash | undefined;
    return inTurn((arrival) =>
      lanes
        .on(
          Effect.fnUntraced(function* (lane) {
            tried = lane;
            const { operation: unsigned, since } = yield* Effect.all(
              {
                operation: prepared({
                  account: ending,
                  calls,
                  nonce: lanes.nonce(lane),
                  arrival,
                  fees: feesOf(given, maxGasPrice),
                  gas: given.gas === undefined ? {} : { callGasLimit: given.gas },
                  paymaster,
                }),
                since: ask(blockNumber()),
              },
              { concurrency: "unbounded" },
            );
            const operation = yield* sign(account, unsigned);
            // one that delegates the account puts its code there too
            const first = operation.factory !== undefined;
            const text = yield* textOf(operation, entryPoint);
            before = first ? cut?.hash : undefined;
            const { hash } = yield* sent(entryPoint, operation, {
              since: Effect.succeed(since),
              isBehind: before !== undefined,
              goes: (hash) => leaves(handleOf(hash, text, address, bundler.chainId)),
              left: ({ hash, doubt, isCut }) => {
                // it has no lane, and holds no other: the next one is signed with its nonce
                if (first && isCut) return void (cut = { hash, text });
                if (first) begun(hash);
                if (first && doubt) doubted = { hash, operation };
                lanes.sent(hash, {
                  lane,
                  nonce: operation.nonce,
                  since,
                  deploys: deploys(operation),
                });
              },
            });
            return handleOf(hash, text, address, bundler.chainId);
          }),
          passing,
        )
        .pipe(
          Effect.catchIf(
            (error) =>
              before !== undefined && error._tag === "UserOperationRefused" && isSpent(error),
            // the bundler has that one: this one goes again after it
            () =>
              Effect.andThen(
                leaves("nothing"),
                Effect.sync(() => begun(before!)),
              ),
          ),
        ),
    ).pipe(
      // the bundler may have lost it: the next send asks, with the same nonce again
      Effect.tapError(() => Effect.sync(() => before && over(before, false))),
      Effect.catchTag("UserOperationRefused", (refusal) => {
        if (!isSpent(refusal) || tried === undefined) return Effect.fail(refusal);
        lanes.refused(tried);
        // The chain says that an operation of another program used the nonce, or deployed the
        // account: this one can never run, and is prepared again, once, where that one is not.
        return passing === undefined
          ? Effect.andThen(leaves("nothing"), operate(ending, calls, given, maxGasPrice, tried))
          : Effect.fail(refusal);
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

  /**
   * Whether the account is the one of a key (EIP-7702): what it signs is good on any chain. One that
   * is delegated already says so in its code alone.
   */
  const ofKey =
    delegation !== undefined
      ? Effect.succeed(true)
      : deployment !== undefined
        ? Effect.succeed(false)
        : Delegation.get(address).pipe(
            Effect.map(Option.isSome),
            Effect.mapError(unanswered),
            Effect.provideService(Transport.Transport, transport),
          );

  const signer: Signer["Service"] = {
    accounts: Effect.succeed([address]),
    signMessage: (from, message) =>
      Effect.andThen(held(from), signature(account.signMessage(message, bundler.chainId))),
    signTypedData: (from, data) =>
      held(from).pipe(
        Effect.andThen(
          Effect.catch(signsOn(bundler.chainId, data), (mismatch) =>
            Effect.flatMap(ofKey, (isKey) => (isKey ? Effect.void : Effect.fail(mismatch))),
          ),
        ),
        Effect.andThen(signature(account.signTypedData(data, bundler.chainId))),
      ),
  };

  const sender: Sender["Service"] = {
    accounts: Effect.succeed([address]),
    capabilities: (from) => Effect.as(held(from), capabilities),
    capsFees: (from) => Effect.as(held(from), true),
    delegates: (from) =>
      Effect.andThen(
        held(from),
        never((delegate, verb) => (verb === "sent" ? undelegated(delegate) : unsigned())),
      ),
    replace: irreplaceable(
      "an operation is for the bundler that has it. `Tx.wait` follows it, and says when it is dropped",
    ),
    submit: own(
      Effect.fnUntraced(function* ({
        calls,
        from,
        chainId,
        capabilities: asked,
        delegate,
        fields,
        maxGasPrice,
      }) {
        yield* held(from);
        if (delegate !== undefined) return yield* undelegated(delegate.address);
        const ending = yield* endingWith(account, asked);
        const runs = yield* executions(calls);
        const given = yield* fieldsOf(fields);
        yield* callsOnChain(bundler, chainId);
        return yield* operate(ending, runs, given, maxGasPrice).pipe(
          asSigner,
          Effect.provideService(Bundler, bundler),
        );
      }),
    ),
    status: (handle) =>
      handle.kind !== KIND
        ? Effect.fail(
            failed(
              { _tag: "UnknownBatch" },
              `A smart account gives handles of the kind "${KIND}", and this one is "${handle.kind}"`,
            ),
          )
        : statusOf(account, { lanes: seen, over, unknown, others }, handle).pipe(
            Effect.provideService(Bundler, bundler),
            Effect.mapError((error) => {
              if (error._tag === "SignerError") return error;
              return error._tag === "AbiError"
                ? failed({ _tag: "Unknown" }, error.message)
                : unanswered(error);
            }),
          ),
    signTransaction: () => Effect.fail(unsigned()),
  };
  return { signer, sender } satisfies Both;
});

/**
 * A smart account as the signer of a program: `Tx.send` makes one user operation of its calls. The
 * first one deploys the account, or upgrades the account of a key. The account pays for its gas,
 * with ether it holds or that it left in the entry point.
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
 * shown to the `Paymaster` before it is signed. The first one deploys the account, or upgrades the
 * account of a key. A program that forgets to give a paymaster does not compile.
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
