/**
 * The Safe{Wallet} page of a test: it answers a page in its frame as the real one does, over a
 * test node, and lets a test play the owners.
 *
 * ```text
 * a message         given on a later turn, as a copy, to the origin it is sent to only
 * getSafeInfo       the Safe
 * getSafeBalances   the coin of the chain, and the tokens the test names, as the node says them
 * rpcCall           the node
 * sendTransactions, signMessage, signTypedMessage
 *                   the window opens, and the owner who looks at the page signs in it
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
 * getTxBySafeTxHash where it stands, and who signed. "CANCELLED" for what was executed while the
 *                   service was late
 * getOffChainSignature   the signature. No answer while an owner is missing
 * what it does not know, or a node that fails   "Request failed"
 * a method it does not have                     no answer
 * ```
 *
 * A transaction is one of a real Safe: its fields, and the hash its owners sign. The Safe on the
 * node says its owners and its nonce, so `Safe.waiting` and `Safe.changes` read it, with `queue`.
 */
import { Data, DateTime, Deferred, Effect, FiberSet, Latch, Layer, Result } from "effect";
import * as Call from "../../call/Call.ts";
import * as Message from "../../crypto/Message.ts";
import * as TypedData from "../../crypto/TypedData.ts";
import { ask } from "../../internal/ask.ts";
import { chainId as nodeChainId } from "../../internal/chainId.ts";
import { SafeQueueError } from "../../internal/safeError.ts";
import { accounts } from "../../rpc/namespaces/eth/client.ts";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { getBalance } from "../../rpc/namespaces/eth/state.ts";
import type { Frame, Received } from "../../safe/app/frame.ts";
import { encode } from "../../safe/batch.ts";
import { multiSendCallOnly } from "../../safe/deployments.ts";
import { hash as messageHash } from "../../safe/message.ts";
import { SafeQueue } from "../../safe/queue/service.ts";
import type * as Safe from "../../safe/Safe.ts";
import type { Entry, Origin } from "../../safe/SafeQueue.ts";
import { of as transactionOf, rejection } from "../../safe/transaction.ts";
import type { TypedData as Typed } from "../../signer/service.ts";
import { Erc20 } from "../../standards/Erc20.ts";
import { Transport } from "../../transport/service.ts";
import * as Account from "./account.ts";

/** The site of Safe{Wallet}: the one `SafeApp.layer` trusts when it is told of no other. */
const ORIGIN = "https://app.safe.global";
/** The version of the protocol the page speaks. */
const VERSION = "9.1.0";
/** What the page says when its user closes a prompt. */
const REJECTED = "Transaction was rejected";
/** Where Safe published the contract that signs a message for a Safe that runs it. */
const SIGN_MESSAGE = "0xd53cd0ab83d845ac265be939c57f53ad838012c9";

/** `signMessage(bytes)` of a digest. */
const signing = (digest: Hash.Hash): Safe.Action => {
  const length = "20".padStart(64, "0");
  return {
    to: Address.makeUnsafe(SIGN_MESSAGE),
    value: 0n,
    data: `0x85a5affe${length}${length}${digest.slice(2)}`,
    operation: "delegatecall",
  };
};

/** Calls as the one a Safe transaction holds. */
const together = (calls: ReadonlyArray<Safe.Action>): Safe.Action =>
  calls.length === 1
    ? calls[0]!
    : {
        to: multiSendCallOnly["1.4.1"][0]!,
        value: 0n,
        data: encode(calls),
        operation: "delegatecall",
      };

/**
 * What Safe{Wallet} sets for each transaction: a call that fails takes no nonce, and nobody is
 * paid.
 */
const plain = {
  safeTxGas: 0n,
  baseGas: 0n,
  gasPrice: 0n,
  gasToken: Address.zero,
  refundReceiver: Address.zero,
} as const;

/**
 * What cannot be done with the page: no such transaction, no such owner, or a node that does not
 * answer.
 */
export class TestSafeError extends Data.TaggedError("TestSafeError")<{
  readonly message: string;
}> {}

/** The Safe the page is open on, and what its user does. */
export interface Options {
  /** Where the Safe is. Default: an address of its own, which starts with `0x5afe`. */
  readonly address?: Address.Address;
  /**
   * The owners. The first one looks at the page: a prompt has their signature, unless they refuse
   * it. Default: the first account of the node.
   */
  readonly owners?: ReadonlyArray<Address.Address>;
  /**
   * How many of them have to sign. Default 1: a transaction is executed as soon as it is asked for.
   */
  readonly threshold?: number;
  /** Whoever looks at the page is no owner: every prompt is refused. Default `false`. */
  readonly readOnly?: boolean;
  /**
   * Messages are signed by a transaction, as a Safe with no off-chain signing does. Default
   * `false`.
   */
  readonly signsOnChain?: boolean;
  /** The tokens `SafeApp.balances` gives beside ether, once the Safe has some. Default: none. */
  readonly tokens?: ReadonlyArray<Address.Address>;
  /**
   * The app, as `queue` names it beside what it proposed. Default: `App`, at the address of the
   * page the test runs in, when it runs in one.
   */
  readonly app?: Origin;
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
  /** With the signatures it has. An approval on chain is none. */
  readonly transaction: Safe.Transaction;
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
  /** Has the user sign. It is done when the app can be told. */
  readonly sign: Effect.Effect<object, TestSafeError>;
}

/** A text as Safe{Wallet} signs it: hex that is the bytes of a text is taken for that text. */
const read = (text: string): string =>
  Hex.isHex(text) ? Result.getOrElse(Hex.toUtf8Result(text), () => text) : text;

const wrong = (message: string) => Effect.fail(new TestSafeError({ message }));

/** Opens the page, and gives its frame and the hands of its user. */
export const open = Effect.fnUntraced(function* (options: Options = {}) {
  const transport = yield* Transport;
  const onNode = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(Transport, transport),
      Effect.mapError(({ message }) => new TestSafeError({ message })),
    );

  const { signsOnChain = false, threshold = 1, tokens = [] } = options;
  const owners = options.owners ?? (yield* onNode(ask(accounts()))).slice(0, 1);
  const first = owners[0];
  if (first === undefined || threshold < 1 || threshold > owners.length) {
    return yield* wrong(`A Safe of ${owners.length} owners cannot ask for ${threshold} signatures`);
  }
  const address = options.address ?? (yield* onNode(Account.free(owners, threshold)));
  const chainId = yield* onNode(nodeChainId);
  const safe = { address, chainId, version: "1.4.1" };
  const { location } = globalThis as { readonly location?: { readonly origin: string } };
  const app = options.app ?? { name: "App", ...(location && { url: location.origin }) };
  /** The nonce of the first transaction the app asks for. */
  const start = yield* onNode(Account.place(address, owners, threshold));

  const proposals = new Map<string, Proposal>();
  /** What the owners executed in the place of another one. */
  const rejections = new Map<string, Proposal>();
  const signings = new Map<string, Signed>();
  /** Whether Safe's service sees nothing run, and what it has not seen. */
  let isLate = false;
  const unseen = new Set<string>();
  const ranNow = (...ids: ReadonlyArray<string>) => {
    if (isLate) ids.forEach((id) => unseen.add(id));
  };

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
    const { confirmedBy, hash, transaction } = proposal;
    const { safeTxHash } = transaction;
    const { nonce } = transaction.fields;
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
  const next = Effect.map(waiting, ([first]) => first?.nonce ?? start + proposals.size);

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
    const own = proposal.transaction.fields.nonce;
    if (nonce !== own) {
      return yield* wrong(
        `The Safe executes the transaction of nonce ${nonce} now, and ${id} has ${own}`,
      );
    }
    return proposal;
  });

  const run = Effect.fnUntraced(function* (id: Hash.Hash, keep: boolean) {
    const proposal = yield* inTurn(id);
    const { confirmedBy, digest, transaction } = proposal;
    const owner = confirmedBy.at(-1);
    if (owner === undefined || confirmedBy.length < threshold) {
      return yield* wrong(`${id} has ${confirmedBy.length} signatures of ${threshold}`);
    }
    // to fail, a call the account does not take: it has a value, and no function it knows
    const calls = digest === undefined ? transaction.calls : [];
    const ran = keep ? [{ to: address, data: "0x3f1a6b3c" as const, value: 1n }] : calls;
    const hash = yield* onNode(Account.execute(address, owner, id, ran, keep));
    if (digest !== undefined) yield* onNode(Account.sign(address, digest, "0x"));
    proposals.set(id, { ...proposal, hash });
    ranNow(id);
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

  /** A transaction with one more owner who signed it. */
  const signedBy = Effect.fnUntraced(function* (proposal: Proposal, owner: Address.Address) {
    if (proposal.confirmedBy.includes(owner)) return proposal;
    const { transaction } = proposal;
    const signature = yield* onNode(Account.approve(transaction, owner));
    const confirmations = [...transaction.confirmations, ...(signature ? [signature] : [])];
    return {
      ...proposal,
      confirmedBy: [...proposal.confirmedBy, owner],
      transaction: { ...transaction, confirmations },
    };
  });

  const confirm = Effect.fnUntraced(function* (id: Hash.Hash, owner: Address.Address) {
    if (!owners.includes(owner)) return yield* wrong(`${owner} is no owner of the Safe`);
    const asked = signings.get(id);
    if (asked !== undefined) {
      const signed = { ...asked, confirmedBy: [...new Set([...asked.confirmedBy, owner])] };
      signings.set(id, signed);
      return yield* complete(signed);
    }
    proposals.set(id, yield* signedBy(yield* proposalOf(id), owner));
  });

  /**
   * The owners execute an empty transaction at the nonce of this one, as Safe{Wallet} has them do.
   */
  const reject = Effect.fnUntraced(function* (id: Hash.Hash) {
    const proposal = yield* inTurn(id);
    const transaction = yield* onNode(rejection(proposal.transaction));
    const { calls, safeTxHash } = transaction;
    const hash = yield* onNode(Account.execute(address, first, safeTxHash, calls, false));
    rejections.set(safeTxHash, { transaction, confirmedBy: [first], hash });
    proposals.set(id, { ...proposal, replaced: true });
    ranNow(id, safeTxHash);
  });

  // --- what the page in the frame asks ------------------------------------------------

  const propose = Effect.fnUntraced(function* (
    user: Address.Address,
    action: Safe.Action,
    digest?: Hash.Hash,
  ) {
    const nonce = start + proposals.size;
    const transaction = yield* onNode(
      Effect.fromResult(
        transactionOf(
          { safe: address, chainId, fields: { ...action, ...plain, nonce } },
          {
            // `queue` gives a transaction with no block: whoever reads it says since when
            since: { block: 0n, nonce },
            origin: app,
            proposedBy: user,
            proposedAt: yield* DateTime.now,
          },
        ),
      ),
    );
    const { safeTxHash } = transaction;
    const proposal = { transaction, confirmedBy: [], ...(digest && { digest }) };
    // its nonce is taken from here on: another prompt has the one after
    proposals.set(safeTxHash, proposal);
    proposals.set(safeTxHash, yield* signedBy(proposal, user));
    // one signature is enough, and those before are executed: the user executes it at once
    if (threshold === 1 && (yield* next) === nonce) yield* run(safeTxHash, false);
    return { safeTxHash };
  });

  const sign = Effect.fnUntraced(function* (
    user: Address.Address,
    message: string | Typed,
    digest: Result.Result<Hash.Hash, { readonly message: string }>,
  ) {
    const hashed = yield* onNode(Effect.fromResult(digest));
    if (signsOnChain) return yield* propose(user, signing(hashed), hashed);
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
    // Safe's service calls it so until it has seen the execution
    NonceUsed: "CANCELLED",
    Executed: "SUCCESS",
    Failed: "FAILED",
    Replaced: "CANCELLED",
  };
  /** A transaction as Safe's service tells of it. */
  const details = Effect.fnUntraced(function* (id: Hash.Hash) {
    const rejected = rejections.get(id);
    const status = yield* rejected ? statusOf(rejected) : Effect.flatMap(proposalOf(id), statusOf);
    const isWaiting = status._tag === "Confirming" || status._tag === "Confirmed";
    // it sees that the nonce is used, and not by what
    const isCancelled = unseen.has(id) && !isWaiting;
    const named = (account: Address.Address) => ({ value: Address.checksum(account) });
    return {
      safeAddress: Address.checksum(address),
      txId: `multisig_${Address.checksum(address)}_${id}`,
      txStatus: statuses[isCancelled ? "NonceUsed" : status._tag],
      txHash: "hash" in status && !isCancelled ? status.hash : null,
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

  /** A token of the Safe, as Safe's service tells of it. */
  const tokenOf = (token: Address.Address) => {
    const { balanceOf, decimals, name, symbol } = Erc20(token);
    return onNode(
      Effect.provide(
        Call.all({
          balance: balanceOf(address),
          decimals: decimals(),
          name: name(),
          symbol: symbol(),
        }),
        Call.direct,
      ),
    );
  };

  const balances = Effect.gen(function* () {
    const ether = { name: "Ether", symbol: "ETH", decimals: 18 };
    const item = (type: string, token: Address.Address, balance: bigint, said: typeof ether) => ({
      tokenInfo: { type, address: Address.checksum(token), ...said, logoUri: "" },
      balance: balance.toString(),
      fiatBalance: "0",
      fiatConversion: "0",
    });
    const items = [
      item("NATIVE_TOKEN", Address.zero, yield* onNode(ask(getBalance(address, "latest"))), ether),
    ];
    for (const token of tokens) {
      const { balance, ...said } = yield* tokenOf(token);
      if (balance > 0n) items.push(item("ERC20", token, balance, said));
    }
    return { fiatTotal: "0", items };
  });

  const answersOf = (
    readOnly: boolean,
  ): {
    readonly [method: string]: (params: any) => Effect.Effect<unknown, TestSafeError>;
  } => ({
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
    getSafeBalances: () => balances,
    rpcCall: ({ call, params }) => onNode(transport.request(call, params)),
    getTxBySafeTxHash: ({ safeTxHash }) => details(safeTxHash),
    getOffChainSignature: (id) =>
      Effect.suspend(() => {
        const signature = signings.get(id)?.signature;
        return signature !== undefined && Deferred.isDoneUnsafe(signature)
          ? Deferred.await(signature)
          : Effect.succeed(undefined);
      }),
  });

  /** What an owner is asked, and what signs it. */
  const promptsOf = (
    user: Address.Address,
  ): {
    readonly [method: string]: (params: any) => Effect.Effect<object, TestSafeError>;
  } => ({
    sendTransactions: ({ txs }) =>
      propose(
        user,
        together(
          txs.map(
            (call: { readonly to: string; readonly value: string; readonly data: Hex.Hex }) => ({
              to: call.to.toLowerCase(),
              value: BigInt(call.value),
              data: call.data.toLowerCase(),
              operation: "call",
            }),
          ),
        ),
      ),
    signMessage: ({ message }) => sign(user, read(message), Message.digest(read(message))),
    signTypedMessage: ({ typedData }) => sign(user, typedData, TypedData.digest(typedData)),
  });

  // --- what the owners share, whoever looks at a page ------------------------------------

  /** What Safe's service has of a transaction. */
  const entryOf = ({ transaction }: Proposal): Entry => {
    const { calls: _calls, since: _since, ...entry } = transaction;
    return entry;
  };
  const isHere = (of: { readonly safe: Address.Address; readonly chainId: number }) =>
    of.safe === address && of.chainId === chainId;

  const queue = Layer.succeed(SafeQueue)({
    waiting: (of) =>
      waiting.pipe(
        Effect.map((all) =>
          isHere(of) ? all.map(({ safeTxHash }) => entryOf(proposals.get(safeTxHash)!)) : [],
        ),
        Effect.mapError(
          ({ message }) => new SafeQueueError({ reason: { _tag: "Unavailable" }, message }),
        ),
      ),
    get: (of) =>
      Effect.suspend(() => {
        const proposal = isHere(of) ? proposals.get(of.safeTxHash) : undefined;
        return proposal === undefined
          ? Effect.fail(
              new SafeQueueError({
                reason: { _tag: "NotFound" },
                message: `The Safe has no transaction ${of.safeTxHash}`,
              }),
            )
          : Effect.succeed(entryOf(proposal));
      }),
    put: () =>
      Effect.fail(
        new SafeQueueError({
          reason: { _tag: "Refused" },
          message:
            "TestSafe has the transactions its app submits, and the signatures of its `confirm`: propose to SafeQueue.memory",
        }),
      ),
  });

  const shared = {
    address,
    queue,
    waiting,
    messages: Effect.sync((): ReadonlyArray<Signing> =>
      [...signings.values()]
        .filter(({ signature }) => !Deferred.isDoneUnsafe(signature))
        .map(({ confirmedBy, id, message }) => ({ id, message, confirmedBy })),
    ),
    confirm,
    execute: (id: Hash.Hash) => run(id, false),
    fail: (id: Hash.Hash) => run(id, true),
    reject,
    lag: Effect.sync(() => {
      isLate = true;
    }),
    catchUp: Effect.sync(() => {
      isLate = false;
      unseen.clear();
    }),
  };

  const answering = yield* FiberSet.makeRuntime();

  /** Safe{Wallet} in the browser of one person: an owner, or whoever can only look. */
  const as = (user: Address.Address) => {
    const readOnly = options.readOnly === true || !owners.includes(user);
    const answers = answersOf(readOnly);
    const prompts = promptsOf(user);

    // --- the frame ------------------------------------------------------------------------

    const listeners = new Set<(message: Received) => void>();
    const say = (message: object) =>
      // whoever listens now: the page in the frame may have been closed since it asked
      listeners.forEach((listener) => listener({ origin: ORIGIN, data: structuredClone(message) }));

    const answer = (id: string, data: unknown) =>
      say({ id, success: true, version: VERSION, data });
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
    /**
     * What the user does with the next prompt, and with the next question whether to discard one.
     */
    let then: "sign" | "refuse" | "leave" | "batch" = "sign";
    let keeps = false;

    const close = () => {
      if (window?.answers && current !== undefined) {
        refuse(current, REJECTED);
        current = undefined;
      }
      turnTo(undefined);
    };

    /** The user signs in the window that is open. */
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

    /** The page of another Safe, when the user went there with the app open. */
    let elsewhere: Frame | undefined;
    let leave = () => {};
    const goTo = (other: Frame) =>
      Effect.sync(() => {
        leave();
        elsewhere = other === frame ? undefined : other;
        const stop = elsewhere?.listen((message) =>
          listeners.forEach((listener) => listener(message)),
        );
        leave = () => stop?.();
      });

    const frame: Frame = {
      parent: ORIGIN,
      post: (message, origin) => {
        if (elsewhere !== undefined) return elsewhere.post(message, origin);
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
      ...shared,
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
      goTo,
      /** Asked whether to discard what is in the window, the user says no, once. */
      keepNext: Effect.sync(() => {
        keeps = true;
      }),
    };
  };

  return { ...as(first), as };
});
