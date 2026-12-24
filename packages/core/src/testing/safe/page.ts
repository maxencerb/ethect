/**
 * The Safe{Wallet} page of a test: it answers a page in its frame as the real one does, over a
 * test node, and lets a test play the owners.
 *
 * ```text
 * a message         given on a later turn, as a copy, to the origin it is sent to only
 * getSafeInfo       the Safe
 * getSafeBalances   the coin of the chain
 * rpcCall           the node
 * sendTransactions, signMessage, signTypedMessage
 *                   the window opens, and the first owner signs in it
 *                   the user closes it        "Transaction was rejected". The window of a message
 *                                             signed on chain closes with no answer
 *                   "Add to batch", for transactions   the window closes, and nothing is said: the
 *                                             page keeps the calls for later
 * sendTransactions  { safeTxHash } at once. Executed at once when one signature is enough
 * a message         { messageHash, signature } when enough owners have signed: the window is open
 *                   until then
 *                   signed on chain: { safeTxHash } at once, and good once that is executed
 * one more prompt, with the window open
 *                   "Discard this transaction?" The page answers for the last request alone:
 *                   yes   that one hears "Transaction was rejected", then has its own window, whose
 *                         answer it is not told
 *                   no    the window stays, and what it asks for is signed with no answer
 * getTxBySafeTxHash where it stands, and who signed
 * getOffChainSignature   the signature. No answer while an owner is missing
 * what it does not know, or a node that fails   "Request failed"
 * a method it does not have                     no answer
 * ```
 */
import { Data, Deferred, Effect, FiberSet, Latch, Result } from "effect";
import * as Message from "../../crypto/Message.ts";
import * as TypedData from "../../crypto/TypedData.ts";
import { ask } from "../../internal/ask.ts";
import { chainId as nodeChainId } from "../../internal/chainId.ts";
import { accounts } from "../../rpc/namespaces/eth/client.ts";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { getBalance } from "../../rpc/namespaces/eth/state.ts";
import type { Frame, Received } from "../../safe/app/frame.ts";
import { hash as messageHash } from "../../safe/message.ts";
import type * as Safe from "../../safe/Safe.ts";
import type { TypedData as Typed } from "../../signer/service.ts";
import { Transport } from "../../transport/service.ts";
import { pack, type Packed } from "../../tx/simulate/pack.ts";
import * as Account from "./account.ts";

/** The site of Safe{Wallet}: the one `SafeApp.layer` trusts when it is told of no other. */
const ORIGIN = "https://app.safe.global";
/** The version of the protocol the page speaks. */
const VERSION = "9.1.0";
/** What the page says when its user closes a prompt. */
const REJECTED = "Transaction was rejected";

/** What cannot be done with the page: no such transaction, no such owner, or a node that does not answer. */
export class TestSafeError extends Data.TaggedError("TestSafeError")<{
  readonly message: string;
}> {}

/** The Safe the page is open on, and what its user does. */
export interface Options {
  /** Where the Safe is. Default: an address of its own, `0x5afe…5afe`. */
  readonly address?: Address.Address;
  /**
   * The owners. The first one looks at the page: a prompt has their signature, unless they refuse
   * it. Default: the first account of the node.
   */
  readonly owners?: ReadonlyArray<Address.Address>;
  /** How many of them have to sign. Default 1: a transaction is executed as soon as it is asked for. */
  readonly threshold?: number;
  /** Whoever looks at the page is no owner: every prompt is refused. Default `false`. */
  readonly readOnly?: boolean;
  /** Messages are signed by a transaction, as a Safe with no off-chain signing does. Default `false`. */
  readonly signsOnChain?: boolean;
}

/** A message the owners were asked to sign. */
export interface Signing {
  /** The hash the owners sign, which `confirm` takes. */
  readonly id: Hash.Hash;
  readonly message: string | Typed;
  readonly confirmedBy: ReadonlyArray<Address.Address>;
}

interface Signed extends Signing {
  readonly digest: Hash.Hash;
  /** The signature, once it is complete. */
  readonly signature: Deferred.Deferred<Hex.Hex>;
}

interface Proposal {
  readonly safeTxHash: Hash.Hash;
  readonly nonce: number;
  readonly calls: ReadonlyArray<Packed>;
  /** The digest it signs, for a message signed by a transaction. */
  readonly digest?: Hash.Hash;
  readonly confirmedBy: ReadonlyArray<Address.Address>;
  /** The last transaction that ran it. */
  readonly hash?: Hash.Hash;
  readonly replaced?: boolean;
}

interface Request {
  readonly id: string;
  readonly method: string;
  readonly params: any;
}

/** What the page shows its user, for one request. */
interface Window {
  readonly id: string;
  /** Whether the page says that it was closed. */
  readonly answers: boolean;
  /** Whether it has "Add to batch": it shows transactions. */
  readonly batches: boolean;
  /** Has the first owner sign. It is done when the app can be told. */
  readonly sign: Effect.Effect<object, TestSafeError>;
}

const FROM_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** A text as Safe{Wallet} signs it: hex that is the bytes of a text is taken for that text. */
const read = (text: string): string =>
  /^0x([0-9a-f]{2})*$/i.test(text)
    ? Hex.toBytesResult(text).pipe(
        Result.flatMap((bytes) => Result.try(() => FROM_UTF8.decode(bytes))),
        Result.getOrElse(() => text),
      )
    : text;

const wrong = (message: string) => Effect.fail(new TestSafeError({ message }));

/** Opens the page, and gives its frame and the hands of its user. */
export const open = Effect.fnUntraced(function* (options: Options = {}) {
  const transport = yield* Transport;
  const onNode = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(Transport, transport),
      Effect.mapError(({ message }) => new TestSafeError({ message })),
    );

  const { readOnly = false, signsOnChain = false, threshold = 1 } = options;
  const address = options.address ?? Address.makeUnsafe(`0x${"5afe".repeat(10)}`);
  const owners = options.owners ?? (yield* onNode(ask(accounts()))).slice(0, 1);
  const user = owners[0];
  if (user === undefined || threshold < 1 || threshold > owners.length) {
    return yield* wrong(`A Safe of ${owners.length} owners cannot ask for ${threshold} signatures`);
  }
  const chainId = yield* onNode(nodeChainId);
  const safe = { address, chainId, version: "1.4.1" };
  yield* onNode(Account.place(address));

  const proposals = new Map<string, Proposal>();
  const signings = new Map<string, Signed>();

  // --- where a transaction stands -------------------------------------------------

  const outcomeOf = ({ hash, replaced }: Proposal) =>
    replaced
      ? Effect.succeed("replaced" as const)
      : hash === undefined
        ? Effect.succeed("none" as const)
        : onNode(Account.standing(hash));

  const statusOf = Effect.fnUntraced(function* (
    proposal: Proposal,
  ): Effect.fn.Return<Safe.Status, TestSafeError> {
    const { confirmedBy, hash, nonce, safeTxHash } = proposal;
    const notYet = owners.filter((owner) => !confirmedBy.includes(owner));
    const progress = { safeTxHash, nonce, required: threshold, confirmedBy, notYet };
    const outcome = yield* outcomeOf(proposal);
    if (outcome === "replaced") return { _tag: "Replaced", ...progress };
    if (outcome === "none" || hash === undefined) {
      return { _tag: confirmedBy.length < threshold ? "Confirming" : "Confirmed", ...progress };
    }
    return { _tag: outcome === "executed" ? "Executed" : "Failed", ...progress, hash };
  });

  /** The transactions that wait, the oldest first. */
  const waiting = Effect.suspend(() => Effect.forEach([...proposals.values()], statusOf)).pipe(
    Effect.map((all) => all.filter(({ _tag }) => _tag === "Confirming" || _tag === "Confirmed")),
  );
  /** The nonce of the next transaction the Safe executes. */
  const next = Effect.map(waiting, ([first]) => first?.nonce ?? proposals.size);

  // --- what the owners do -----------------------------------------------------------

  const proposalOf = (id: Hash.Hash) => {
    const proposal = proposals.get(id);
    return proposal === undefined
      ? wrong(`The Safe has no transaction ${id}`)
      : Effect.succeed(proposal);
  };

  /** The Safe executes its transactions in order, each once. */
  const inTurn = Effect.fnUntraced(function* (id: Hash.Hash) {
    const proposal = yield* proposalOf(id);
    const nonce = yield* next;
    if (nonce !== proposal.nonce) {
      return yield* wrong(
        `The Safe executes the transaction of nonce ${nonce} now, and ${id} has ${proposal.nonce}`,
      );
    }
    return proposal;
  });

  const run = Effect.fnUntraced(function* (id: Hash.Hash, keep: boolean) {
    const { calls, confirmedBy, digest, ...proposal } = yield* inTurn(id);
    const owner = confirmedBy.at(-1);
    if (owner === undefined || confirmedBy.length < threshold) {
      return yield* wrong(`${id} has ${confirmedBy.length} signatures of ${threshold}`);
    }
    // to fail, a call the account does not take: it has a value, and no function it knows
    const ran = keep ? [{ to: address, data: "0x3f1a6b3c" as const, value: 1n }] : calls;
    const hash = yield* onNode(Account.execute(address, owner, id, ran, keep));
    if (digest !== undefined) yield* onNode(Account.sign(address, digest, "0x"));
    proposals.set(id, { ...proposal, calls, confirmedBy, ...(digest && { digest }), hash });
    return hash;
  });

  /** Gives a message its signature, when enough owners have signed. */
  const complete = Effect.fnUntraced(function* ({ confirmedBy, digest, id, signature }: Signed) {
    if (confirmedBy.length < threshold || Deferred.isDoneUnsafe(signature)) return;
    // as long as those of real owners, and good because the account says so
    const written = Hex.concat(
      ...confirmedBy.flatMap((owner) => [
        Hash.keccak256Utf8(`${owner}${id}r`),
        Hash.keccak256Utf8(`${owner}${id}s`),
        "0x1b" as const,
      ]),
    );
    yield* onNode(Account.sign(address, digest, written));
    yield* Deferred.succeed(signature, written);
  });

  const confirm = Effect.fnUntraced(function* (id: Hash.Hash, owner: Address.Address) {
    if (!owners.includes(owner)) return yield* wrong(`${owner} is no owner of the Safe`);
    const by = (confirmedBy: ReadonlyArray<Address.Address>) => [
      ...new Set([...confirmedBy, owner]),
    ];
    const signing = signings.get(id);
    if (signing !== undefined) {
      const signed = { ...signing, confirmedBy: by(signing.confirmedBy) };
      signings.set(id, signed);
      return yield* complete(signed);
    }
    const proposal = yield* proposalOf(id);
    proposals.set(id, { ...proposal, confirmedBy: by(proposal.confirmedBy) });
  });

  // --- what the page in the frame asks ------------------------------------------------

  const propose = Effect.fnUntraced(function* (calls: ReadonlyArray<Packed>, digest?: Hash.Hash) {
    const nonce = proposals.size;
    const safeTxHash = Hash.keccak256Utf8(`${address}${nonce}${pack(calls)}${digest}`);
    proposals.set(safeTxHash, {
      safeTxHash,
      nonce,
      calls,
      confirmedBy: [user],
      ...(digest && { digest }),
    });
    // one signature is enough, and those before are executed: the user executes it at once
    if (threshold === 1 && (yield* next) === nonce) yield* run(safeTxHash, false);
    return { safeTxHash };
  });

  const sign = Effect.fnUntraced(function* (
    message: string | Typed,
    digest: Result.Result<Hash.Hash, { readonly message: string }>,
  ) {
    const hashed = yield* onNode(Effect.fromResult(digest));
    if (signsOnChain) return yield* propose([], hashed);
    const id = messageHash(safe, hashed);
    const signature = signings.get(id)?.signature ?? (yield* Deferred.make<Hex.Hex>());
    if (!signings.has(id)) {
      signings.set(id, { id, message, digest: hashed, confirmedBy: [], signature });
    }
    yield* confirm(id, user);
    // The window stays open until the last owner has signed.
    return { messageHash: id, signature: yield* Deferred.await(signature) };
  });

  const statuses = {
    Confirming: "AWAITING_CONFIRMATIONS",
    Confirmed: "AWAITING_EXECUTION",
    Executed: "SUCCESS",
    Failed: "FAILED",
    Replaced: "CANCELLED",
  };
  /** A transaction as Safe's service tells of it. */
  const details = Effect.fnUntraced(function* (id: Hash.Hash) {
    const status = yield* Effect.flatMap(proposalOf(id), statusOf);
    const named = (account: Address.Address) => ({ value: Address.checksum(account) });
    return {
      safeAddress: Address.checksum(address),
      txId: `multisig_${Address.checksum(address)}_${id}`,
      txStatus: statuses[status._tag],
      txHash: "hash" in status ? status.hash : null,
      detailedExecutionInfo: {
        type: "MULTISIG",
        nonce: status.nonce,
        safeTxHash: id,
        safeTxGas: "0",
        baseGas: "0",
        gasPrice: "0",
        gasToken: Address.zero,
        refundReceiver: { value: Address.zero },
        signers: owners.map(named),
        confirmationsRequired: threshold,
        confirmations: status.confirmedBy.map((owner) => ({ signer: named(owner) })),
        trusted: true,
      },
    };
  });

  const answers: {
    readonly [method: string]: (params: any) => Effect.Effect<unknown, TestSafeError>;
  } = {
    getSafeInfo: () =>
      Effect.map(next, (nonce) => ({
        safeAddress: Address.checksum(address),
        chainId,
        threshold,
        owners: owners.map(Address.checksum),
        isReadOnly: readOnly,
        nonce,
        implementation: "0x41675C099F32341bf84BFc5382aF534df5C7461a",
        modules: null,
        fallbackHandler: "0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99",
        guard: null,
        version: safe.version,
      })),
    getSafeBalances: () =>
      Effect.map(onNode(ask(getBalance(address, "latest"))), (balance) => ({
        fiatTotal: "0",
        items: [
          {
            tokenInfo: {
              type: "NATIVE_TOKEN",
              address: Address.zero,
              name: "Ether",
              symbol: "ETH",
              decimals: 18,
              logoUri: "",
            },
            balance: balance.toString(),
            fiatBalance: "0",
            fiatConversion: "0",
          },
        ],
      })),
    rpcCall: ({ call, params }) => onNode(transport.request(call, params)),
    getTxBySafeTxHash: ({ safeTxHash }) => details(safeTxHash),
    getOffChainSignature: (id) =>
      Effect.suspend(() => {
        const signature = signings.get(id)?.signature;
        return signature !== undefined && Deferred.isDoneUnsafe(signature)
          ? Deferred.await(signature)
          : Effect.succeed(undefined);
      }),
  };

  /** What the user is asked, and what signs it. */
  const prompts: {
    readonly [method: string]: (params: any) => Effect.Effect<object, TestSafeError>;
  } = {
    sendTransactions: ({ txs }) =>
      propose(
        txs.map(
          (call: { readonly to: string; readonly value: string; readonly data: Hex.Hex }) => ({
            to: call.to.toLowerCase(),
            value: BigInt(call.value),
            data: call.data,
          }),
        ),
      ),
    signMessage: ({ message }) => sign(read(message), Message.digest(read(message))),
    signTypedMessage: ({ typedData }) => sign(typedData, TypedData.digest(typedData)),
  };

  // --- the frame ------------------------------------------------------------------------

  const listeners = new Set<(message: Received) => void>();
  const say = (message: object) =>
    // whoever listens now: the page in the frame may have been closed since it asked
    listeners.forEach((listener) => listener({ origin: ORIGIN, data: structuredClone(message) }));
  const answering = yield* FiberSet.makeRuntime();

  const answer = (id: string, data: unknown) => say({ id, success: true, version: VERSION, data });
  const refuse = (id: string, error: string) =>
    say({ id, success: false, version: VERSION, error });

  // --- the window -------------------------------------------------------------------------

  /** The one window of the page, while it is open. */
  let window: Window | undefined;
  const isOpen = Latch.makeUnsafe();
  const turnTo = (next: Window | undefined) => {
    window = next;
    if (next === undefined) isOpen.closeUnsafe();
    else isOpen.openUnsafe();
  };
  /** The request the page answers for: the last one, until its window is closed. */
  let current: string | undefined;
  /** What the user does with the next prompt, and with the next question whether to discard one. */
  let then: "sign" | "refuse" | "leave" | "batch" = "sign";
  let keeps = false;

  const close = () => {
    if (window?.answers && current !== undefined) {
      refuse(current, REJECTED);
      current = undefined;
    }
    turnTo(undefined);
  };

  /** The first owner signs in the window that is open. */
  const signIn = (own: Window) =>
    Effect.matchEffect(own.sign, {
      onSuccess: (data) =>
        Effect.sync(() => {
          // closed while the other owners signed: the app was told so
          if (window !== own) return;
          turnTo(undefined);
          if (current === own.id) answer(own.id, data);
        }),
      onFailure: () =>
        Effect.sync(() => {
          if (window === own) turnTo(undefined);
          refuse(own.id, "Request failed");
        }),
    });

  /** Opens a window, and has the user do what the test said. */
  const show = (own: Window) =>
    Effect.suspend(() => {
      current = own.id;
      if (window !== undefined) {
        const kept = keeps;
        keeps = false;
        if (kept) return Effect.void;
        close();
      }
      turnTo(own);
      // the window of a message has no "Add to batch": that is for the transaction after it
      const later = then === "batch" && !own.batches;
      const does = readOnly ? "refuse" : later ? "sign" : then;
      if (!later) then = "sign";
      if (does === "refuse") close();
      if (does === "batch") turnTo(undefined);
      return does === "sign" ? signIn(own) : Effect.void;
    });

  const receive = ({ id, method, params }: Request) =>
    Effect.suspend(() => {
      const sign = prompts[method]?.(params);
      if (sign !== undefined) {
        const batches = method === "sendTransactions";
        return show({ id, answers: batches || !signsOnChain, batches, sign });
      }
      return Effect.match(answers[method]?.(params) ?? Effect.succeed(undefined), {
        onSuccess: (data) => {
          if (data !== undefined) answer(id, data);
        },
        onFailure: () => refuse(id, "Request failed"),
      });
    });

  const frame: Frame = {
    parent: ORIGIN,
    post: (message, origin) => {
      const copy = structuredClone(message) as Request;
      if (origin === ORIGIN) answering(Effect.andThen(Effect.yieldNow, receive(copy)));
    },
    listen: (listener) => {
      // the app is opened again, and no window is left of the time before
      turnTo(undefined);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  /** What a test does with the page. */
  const hands = {
    address,
    waiting,
    messages: Effect.sync((): ReadonlyArray<Signing> =>
      [...signings.values()]
        .filter(({ signature }) => !Deferred.isDoneUnsafe(signature))
        .map(({ confirmedBy, id, message }) => ({ id, message, confirmedBy })),
    ),
    confirm,
    execute: (id: Hash.Hash) => run(id, false),
    fail: (id: Hash.Hash) => run(id, true),
    reject: Effect.fnUntraced(function* (id: Hash.Hash) {
      proposals.set(id, { ...(yield* inTurn(id)), replaced: true });
    }),
    refuseNext: Effect.sync(() => {
      then = "refuse";
    }),
    leaveNext: Effect.sync(() => {
      then = "leave";
    }),
    batchNext: Effect.sync(() => {
      then = "batch";
    }),
    sign: Effect.andThen(
      isOpen.await,
      Effect.suspend(() => (window === undefined ? Effect.void : signIn(window))),
    ),
    close: Effect.andThen(isOpen.await, Effect.sync(close)),
  };
  return {
    frame,
    hands,
    /** Asked whether to discard what is in the window, the user says no, once. */
    keepNext: Effect.sync(() => {
      keeps = true;
    }),
  };
});
