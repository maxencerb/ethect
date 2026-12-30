/**
 * A wallet a test controls, over a node: what it answers, which account and
 * chain it is on. An EIP-1193 provider that behaves as a browser wallet does:
 * as EIP-5792 writes it, or as one real wallet answers, read in its source
 * (`like`, one of `profiles`).
 */
import { Cause, Context, Deferred, Effect, Exit, FiberSet, identity, type Scope } from "effect";
import type { CodecError } from "../errors/CodecError.ts";
import { chainId as nodeChainId } from "../internal/chainId.ts";
import { passedOn } from "../internal/rejection.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import type * as Method from "../rpc/Method.ts";
import * as Wallet from "../rpc/namespaces/Wallet.ts";
import { GasMargin, highest } from "../signer/local/gasMargin.ts";
import { Chains } from "../transport/chains.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import * as Transport from "../transport/service.ts";
import type { Params } from "../transport/jsonRpc.ts";
import type * as Wallets from "../wallets/Wallets.ts";
import * as Batch from "./batch.ts";
import * as MockProvider from "./MockProvider.ts";
import * as Quirks from "./quirks.ts";
import * as SignIn from "./signIn.ts";

export { announce } from "./announce.ts";
export { profiles } from "./profiles.ts";

/** A request of the page, as it was sent. */
export interface Request {
  readonly method: string;
  readonly params?: unknown;
}

/**
 * A wallet as it really answers, where that differs from EIP-5792: read in its
 * source at one release. Each of `profiles` is one.
 */
export interface Profile {
  /** The wallet. */
  readonly _tag: "Ambire" | "MetaMask" | "Rainbow" | "Rabby" | "Safe";
  /** The release its source was read at. */
  readonly release: string;
  /** The files it was read in: links to their lines, at the commit of that release. */
  readonly sources: ReadonlyArray<string>;
  /**
   * MetaMask: the chains of its signed EIP-7702 list, the only ones where it runs several calls
   * as one. A chain of a test is on none: `[]` in `profiles.metamask`.
   */
  readonly eip7702?: ReadonlyArray<number>;
}

/** What the wallet holds, and what its user answers. */
export interface Options {
  /** Accounts the node has unlocked. */
  readonly accounts: ReadonlyArray<Address.Address>;
  /** What `wallet_getCapabilities` says. `"none"`: the wallet has no EIP-5792. */
  readonly atomic?: "supported" | "ready" | "unsupported" | "none";
  /**
   * What the user answers to a prompt. Default: yes to everything. It is run once for each window
   * the wallet opens, and never for a request that opens none: a page that may read the accounts
   * already is given them again without one, and one that asks for the chain the wallet is on has
   * nothing to wait for. A second request to connect, while the window of the first is open, is
   * refused with -32002. An effect is a user who takes their time: the request waits for it. One
   * that is interrupted is a window closed with no answer, which is a no.
   *
   * It is a place to check what was asked. When an assertion in it does not hold, the request is
   * refused, and the scope of the wallet ends with that assertion: the test fails, whatever the page
   * made of the refusal.
   */
  readonly approve?: (request: Request) => boolean | Effect.Effect<boolean>;
  /** The chains the wallet knows. Switching to another answers 4902. */
  readonly chains?: ReadonlyArray<number>;
  /** Answers as that wallet does, where it differs from EIP-5792. Default: as EIP-5792 says. */
  readonly like?: Profile;
  /**
   * Methods it takes and does not answer until `unlock`: a locked wallet waiting for its
   * password, which nobody types.
   */
  readonly silent?: ReadonlyArray<string>;
  /**
   * Whether it connects and signs in with one prompt, as a wallet with ERC-7846 does: it has
   * `wallet_connect`, with the capability `signInWithEthereum`. Default `false`.
   */
  readonly signIn?: boolean;
  /**
   * Whether the page may read the accounts from the start, as one that was connected before.
   * Default `false`, a first visit: `eth_accounts` answers none, and a payment or a signature is
   * refused with 4100, until the user approves `eth_requestAccounts`.
   */
  readonly permitted?: boolean;
  /**
   * What `memory` gave of the wallet as it was, before the page was loaded again. It says the
   * accounts, whether the page may read them and the chain, in place of the options above.
   */
  readonly memory?: Memory | null;
}

/**
 * What a wallet remembers of a page that is closed: plain data, which `JSON.stringify` writes
 * and `JSON.parse` reads.
 */
export interface Memory {
  /** Its accounts, the first being the one its user picked. */
  readonly accounts: ReadonlyArray<Address.Address>;
  /** Whether the page may read them. */
  readonly permitted: boolean;
  /** The chain its user picked. None: it is on the node's. */
  readonly chainId?: number;
  /** The chains it knows, but for the node's. */
  readonly chains: ReadonlyArray<number>;
  /** The accounts that agreed to the upgrade a `"ready"` wallet asks for. */
  readonly upgraded: ReadonlyArray<Address.Address>;
  /** The batches it sent, for `wallet_getCallsStatus`. */
  readonly batches: ReadonlyArray<{
    readonly id: string;
    readonly hash: Hash.Hash;
    readonly from: Address.Address;
    readonly chainId: number;
  }>;
  /** The accounts that have the code of a batch, with their own, which it puts back. */
  readonly placed: ReadonlyArray<{
    readonly account: Address.Address;
    readonly own: Hex.Hex;
    readonly pending: ReadonlyArray<Hash.Hash>;
    /** The chain it is on. None: the wallet has one node, and it is on the node's. */
    readonly chainId?: number;
  }>;
}

/** What a wallet says of itself as it announces itself to a page. */
export interface Announcement {
  /** Its reverse domain name, which `Connection` remembers it by. Default `"test.wallet"`. */
  readonly id?: string;
  /** Default `"Test wallet"`. */
  readonly name?: string;
  /** A data URI of an image. Default: a grey wallet. */
  readonly icon?: string;
}

/** The options of {@link onChains}: the chains are said, and the wallet starts on the first. */
export interface OnChainsOptions extends Options {
  readonly chains: readonly [number, ...ReadonlyArray<number>];
}

/** A wallet a test controls: what it answers, which account and chain it is on. */
export interface TestWallet {
  readonly provider: Eip1193.Provider;
  /** The same, as a wallet for `Wallets.of`. */
  readonly wallet: Wallets.Wallet;
  /** Every request it received, in order. */
  readonly requests: Effect.Effect<ReadonlyArray<Request>>;
  /** How many listeners one of its events has. */
  readonly listenerCount: (event: string) => Effect.Effect<number>;
  readonly setAccounts: (accounts: ReadonlyArray<Address.Address>) => Effect.Effect<void>;
  readonly setChain: (chainId: number) => Effect.Effect<void>;
  readonly disconnect: Effect.Effect<void>;
  /**
   * Answers the requests it kept silent, and every request from then on: its user typed the
   * password. Done once those requests are answered.
   */
  readonly unlock: Effect.Effect<void>;
  /** What it remembers now, for the `memory` of the wallet that takes its place. */
  readonly memory: Effect.Effect<Memory>;
}

type Failure = MockProvider.Failure;

const refusal = (code: number, message: string): Effect.Effect<never, Failure> =>
  Effect.fail({ code, message });

const rejected = refusal(4001, "The user rejected the request");
const disconnected: Failure = {
  code: 4900,
  message: "The wallet is disconnected from every chain",
};

const lacks = (method: string) => `The wallet does not have the method ${method}`;

/** A method this wallet does not have: refused with `code`, 4200 or -32601 by the wallet. */
const absent =
  (code: number) =>
  (method: string): MockProvider.Handler => ({
    method,
    respond: () => refusal(code, lacks(method)),
  });

/**
 * What a test node answers and a wallet does not: it would sign and send with no prompt, for a
 * page the user did not connect.
 */
const unasked = [
  "eth_sendTransactionSync",
  "eth_sendUnsignedTransaction",
  "eth_sign",
  "eth_signTransaction",
  "eth_signTypedData",
  "eth_signTypedData_v3",
];

type Node = Transport.Transport["Service"];

/** Asks a node, and answers with its failure as a wallet passes it on. */
const ask =
  (node: Node) =>
  <A>(call: Effect.Effect<A, Transport.Error | CodecError, Transport.Transport>) =>
    call.pipe(Effect.provideService(Transport.Transport, node), Effect.mapError(passedOn));

/** The nodes a wallet is over. */
interface Nodes {
  /** The chain it is on when the test names none. */
  readonly chain: Effect.Effect<number, Failure>;
  /** The node of a chain. A wallet with none there is refused: 4901, and why. */
  readonly of: (chainId: number) => Effect.Effect<Node, Failure>;
  /**
   * The chain of a node that `of` gave. None: the wallet has one node, and needs no name for it.
   */
  readonly chainOf: (node: Node) => number | undefined;
  /** The node that holds the keys of its accounts: a message is signed on any chain. */
  readonly keys: Effect.Effect<Node, Failure>;
}

const over = (nodes: Nodes, options: Options): Effect.Effect<TestWallet, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { atomic = "supported", approve = () => true } = options;
    const memory = options.memory ?? undefined;
    const lent = yield* Effect.forEach(memory?.placed ?? [], ({ chainId, ...entry }) =>
      (chainId === undefined ? nodes.keys : nodes.of(chainId)).pipe(
        Effect.map((transport) => [{ ...entry, transport }]),
        // a chain it has no node on now: nothing can be put back there
        Effect.orElseSucceed(() => []),
      ),
    );
    const batches = yield* Batch.resume(lent.flat());
    // After the batches: when the scope closes, nothing sends any more as the codes are put back.
    const run = yield* FiberSet.makeRuntime<never, unknown, unknown>();
    // Only for its events: the calls are answered here.
    const events = MockProvider.make([]);
    const log: Array<Request> = [];
    /** What `approve` died of: the page hears of a refusal, and the test must not pass. */
    let broken: Cause.Cause<never> | undefined;
    yield* Effect.addFinalizer(() =>
      broken === undefined ? Effect.void : Effect.failCause(broken),
    );

    let accounts = memory?.accounts ?? options.accounts;
    let connected = true;
    /** Whether the page may read the accounts: until it gives that back. */
    let permitted = memory?.permitted ?? options.permitted ?? false;
    /** The accounts that agreed to the upgrade a `"ready"` wallet asks for. */
    const upgraded = new Set(memory?.upgraded);
    /** The batches sent, by id. */
    const sent = new Map(memory?.batches.map(({ id, ...batch }) => [id, batch]));
    /** The ids of the batches its user is asked about. */
    const asking = new Set<string>();
    /** Fails when the prompts that are open now are taken away. */
    let prompts = Deferred.makeUnsafe<never, Failure>();
    const withdraw = (why: Effect.Effect<never, Failure>) => {
      const open = prompts;
      prompts = Deferred.makeUnsafe();
      Deferred.doneUnsafe(open, why);
    };
    // Chains: those given, the first being the one the wallet starts on. Not given, the node's.
    const given = options.chains?.length ? options.chains : undefined;
    const added = new Set([...(given ?? []), ...(memory?.chains ?? [])]);
    let picked = memory?.chainId ?? given?.[0];

    const margin = yield* GasMargin;
    /**
     * The gas it chooses: the node's estimate, and the margin in context where it was made. When
     * the estimate fails, the most a transaction may ask for: it goes out all the same, as when a
     * user confirms one that their wallet warns about, and its block says what becomes of it.
     */
    const gasOf = (node: Node, ...asked: Parameters<typeof Batch.gasOf>) =>
      ask(node)(Effect.provideService(Batch.gasOf(...asked), GasMargin, margin)).pipe(
        Effect.catch(() => Effect.map(ask(node)(Batch.blockGas), (block) => highest(block)!)),
        Effect.map((gas) => ({ gas })),
      );

    const known = Effect.suspend(() =>
      given === undefined
        ? Effect.map(nodes.chain, (id) => [...new Set([id, ...added])])
        : Effect.succeed([...added]),
    );
    const chain = Effect.suspend(() =>
      picked === undefined ? nodes.chain : Effect.succeed(picked),
    );
    /** The node of the chain it is on. Nothing is sent, and no window opens, when it has none. */
    const here = Effect.flatMap(chain, nodes.of);
    const switchTo = (id: number) => {
      added.add(id);
      picked = id;
      events.emit("chainChanged", `0x${id.toString(16)}`);
    };

    /** The page goes to a chain the wallet knows, once `agreed`. There already, nobody is asked. */
    const moving = (agreed: Effect.Effect<void, Failure>, id: number) =>
      Effect.gen(function* () {
        if (id === (yield* chain)) return;
        yield* agreed;
        const refuses = Quirks.waysOf(options.like).whenMoved === "refused";
        if (refuses && id !== (yield* chain)) withdraw(rejected);
        switchTo(id);
      });

    /** The accounts the page may read. */
    const shown = () => (permitted ? accounts : []);
    /** What the page may do, as EIP-2255 writes it. */
    const permissions = () =>
      permitted
        ? [
            {
              parentCapability: "eth_accounts",
              caveats: [{ type: "restrictReturnedAccounts", value: accounts }],
            },
          ]
        : [];

    /**
     * The account a request is for: the one it names, which the page must be given, or the first.
     */
    const holding = (account: Address.Address | undefined = shown()[0]) =>
      account !== undefined && shown().includes(account)
        ? Effect.succeed(account)
        : refusal(4100, `The wallet does not hold ${account ?? "any account"}`);

    /** What the wallet says of batches for an account: one that agreed to the upgrade has it. */
    const statusOf = (account: Address.Address) =>
      atomic === "ready" && upgraded.has(account) ? "supported" : atomic;

    const signing = <A>(
      call: Effect.Effect<A, Transport.Error | CodecError, Transport.Transport>,
    ) => Effect.flatMap(nodes.keys, (node) => ask(node)(call));

    /** How the window that connects the page ends, while it is open. */
    let connection: Deferred.Deferred<void, Failure> | undefined;
    /**
     * Opens the window that connects the page. There is one at a time, however often it is asked.
     */
    const connects = (asked: Effect.Effect<void, Failure>): Effect.Effect<void, Failure> =>
      Effect.suspend(() => {
        if (connection !== undefined) {
          const first = Deferred.await(connection);
          const next = Effect.andThen(
            Effect.exit(first),
            Effect.suspend(() => connects(asked)),
          );
          return Quirks.waysOf(options.like).connectingTwice(first, next);
        }
        const mine = Deferred.makeUnsafe<void, Failure>();
        connection = mine;
        return Effect.onExit(asked, (exit) =>
          Effect.sync(() => {
            connection = undefined;
            Deferred.doneUnsafe(mine, exit);
          }),
        );
      });

    /** What the user answers in one window of the wallet, unless it is taken away before. */
    const prompt = (request: Request) =>
      Effect.suspend(() => {
        const taken = prompts;
        return Effect.suspend(() => {
          const answer = approve(request);
          return typeof answer === "boolean" ? Effect.succeed(answer) : answer;
        }).pipe(
          Effect.catchCause((cause) => {
            // Interrupted by itself: a window that is closed with no answer, which is a no.
            if (Cause.hasInterruptsOnly(cause)) return Effect.succeed(false);
            broken ??= cause;
            return refusal(
              -32603,
              `\`approve\` of the test wallet failed: ${String(Cause.squash(cause))}`,
            );
          }),
          Effect.raceFirst(Deferred.await(taken)),
          // Answered in the turn it was taken away in: it was taken away.
          Effect.tap(() => (Deferred.isDoneUnsafe(taken) ? Deferred.await(taken) : Effect.void)),
          Effect.tap(() => (connected ? Effect.void : Effect.fail(disconnected))),
        );
      });

    /**
     * Answers a method. `respond` gets the method's arguments decoded, after
     * `asked`: the user's answer to this request, to wait for where a wallet
     * would show its prompt. A no fails with 4001. With the account the request
     * is for, one the wallet no longer holds by then fails with 4100.
     */
    const serve = <M extends Method.Any>(
      method: M,
      respond: (
        asked: (account?: Address.Address) => Effect.Effect<void, Failure>,
        ...args: Parameters<M>
      ) => Effect.Effect<M["result"]["Type"], Failure>,
    ): MockProvider.Handler => ({
      method: method.method,
      respond: (params) => {
        const asked = (account?: Address.Address) =>
          Effect.flatMap(prompt({ method: method.method, params }), (yes) => {
            if (!yes) return rejected;
            return account === undefined ? Effect.void : Effect.asVoid(holding(account));
          });
        // The method types what `respond` takes and gives: the glue to the handler does not.
        return MockProvider.handler<Method.Any>(method, (...args) =>
          respond(asked, ...(args as Parameters<M>)),
        ).respond(params);
      },
    });

    const batching = [
      serve(Wallet.getCapabilities, (_asked, address, chainIds) =>
        Effect.gen(function* () {
          const account = yield* holding(address);
          const chains = (yield* known).filter((id) => chainIds?.includes(id) ?? true);
          return Object.fromEntries(
            chains.map((id) => [id, { atomic: { status: statusOf(account) } }]),
          );
        }),
      ),
      serve(Wallet.sendCalls, (asked, { calls, capabilities, chainId, from, id }) =>
        Effect.gen(function* () {
          const account = yield* holding(from);
          if (chainId !== (yield* chain) && !Quirks.waysOf(options.like).batchesElsewhere) {
            return yield* refusal(5710, `The wallet is not on the chain ${chainId}`);
          }
          const node = yield* nodes.of(chainId);
          if (statusOf(account) === "unsupported") {
            return yield* refusal(5760, "The wallet does not run several calls as one");
          }
          const lacking = Batch.required(capabilities, ...calls.map((call) => call.capabilities));
          if (lacking !== undefined) {
            return yield* refusal(5700, `The wallet has no capability "${lacking}"`);
          }
          if (id !== undefined && (sent.has(id) || asking.has(id))) {
            return yield* refusal(5720, `A batch already has the id ${id}`);
          }
          const batch = calls.flatMap(({ to, data = "0x", value = 0n }) =>
            to === undefined ? [] : [{ to, data, value }],
          );
          if (batch.length < calls.length) {
            return yield* refusal(
              -32602,
              "A call of a batch needs a `to`: a batch deploys nothing",
            );
          }
          const sending = Effect.gen(function* () {
            if (statusOf(account) === "ready") {
              if (!(yield* prompt({ method: "upgrade", params: [account] }))) {
                return yield* refusal(5750, "The user rejected the upgrade of the account");
              }
              upgraded.add(account);
            }
            yield* asked(account);
            const gas = yield* gasOf(node, Batch.request(account, batch), Batch.override(account));
            const hash = yield* ask(node)(batches.send(account, batch, gas, identity));
            sent.set(id ?? hash, { hash, from: account, chainId });
            // Mined as it is sent, on most test nodes: the account is no contract any more.
            yield* Effect.ignore(batches.settle);
            return { id: id ?? hash };
          });
          if (id === undefined) return yield* sending;
          // Taken while the user thinks, and free again when nothing was sent.
          asking.add(id);
          return yield* Effect.ensuring(
            sending,
            Effect.sync(() => asking.delete(id)),
          );
        }),
      ),
      serve(Wallet.getCallsStatus, (_asked, id) =>
        Effect.gen(function* () {
          const batch = sent.get(id);
          if (batch === undefined) return yield* refusal(5730, `No batch has the id ${id}`);
          const node = yield* nodes.of(batch.chainId);
          const standing = yield* ask(node)(Batch.standing(batch.hash));
          const status = { version: "2.0.0", id, chainId: batch.chainId, atomic: true };
          if (standing === "pending") return { ...status, status: 100, receipts: [] };
          // Mined since the request came in, maybe: the account has its own code back before it is said.
          yield* Effect.mapError(batches.settle, passedOn);
          if (standing === "dropped") return { ...status, status: 400, receipts: [] };
          const outcome = standing.status ?? "success";
          const receipt = { ...standing, status: outcome };
          return { ...status, status: outcome === "success" ? 200 : 500, receipts: [receipt] };
        }),
      ),
    ];

    const connecting = serve(Wallet.connect, (asked, { capabilities }) =>
      Effect.gen(function* () {
        const [account] = accounts;
        if (account === undefined) return yield* refusal(4100, "The wallet holds no account");
        const signIn = capabilities?.signInWithEthereum;
        const text = signIn === undefined ? undefined : yield* SignIn.textOf(signIn, account);
        yield* connects(asked());
        permitted = true;
        const signed =
          text === undefined
            ? {}
            : {
                signInWithEthereum: {
                  message: text,
                  signature: yield* signing(Wallet.personalSign(Hex.fromUtf8(text), account)),
                },
              };
        return {
          accounts: accounts.map((address) => ({
            address,
            capabilities: address === account ? signed : {},
          })),
        };
      }),
    );

    const handlers: ReadonlyArray<MockProvider.Handler> = [
      ...(options.signIn ? [connecting] : []),
      serve(Wallet.requestAccounts, (asked) =>
        shown().length > 0
          ? Effect.sync(shown)
          : Effect.map(connects(asked()), () => {
              permitted = true;
              return accounts;
            }),
      ),
      serve(Wallet.accounts, () => Effect.sync(shown)),
      serve(Wallet.getPermissions, () => Effect.sync(permissions)),
      serve(Wallet.requestPermissions, (asked, wanted) =>
        Effect.map(connects(asked()), () => {
          permitted ||= "eth_accounts" in wanted;
          return permissions();
        }),
      ),
      serve(Wallet.revokePermissions, (_asked, given) =>
        Effect.sync(() => {
          if (!permitted || !("eth_accounts" in given)) return;
          permitted = false;
          events.emit("accountsChanged", []);
        }),
      ),
      serve(Wallet.chainId, () => chain),
      serve(Wallet.sendTransaction, (asked, request) =>
        Effect.gen(function* () {
          const { chainId } = request;
          const from = yield* holding(request.from);
          if (chainId !== undefined && chainId !== (yield* chain)) {
            return yield* refusal(-32602, Quirks.ELSEWHERE);
          }
          const on = yield* here;
          yield* asked(from);
          const follows = Quirks.waysOf(options.like).whenMoved === "follows";
          const node = follows ? yield* here : on;
          const gas = request.gas === undefined ? yield* gasOf(node, { ...request, from }) : {};
          return yield* ask(node)(Wallet.sendTransaction({ ...request, from, ...gas }));
        }),
      ),
      serve(Wallet.personalSign, (asked, message, address) =>
        Effect.gen(function* () {
          yield* holding(address);
          yield* asked(address);
          return yield* signing(Wallet.personalSign(message, address));
        }),
      ),
      serve(Wallet.signTypedDataV4, (asked, address, typedData) =>
        Effect.gen(function* () {
          yield* holding(address);
          yield* asked(address);
          return yield* signing(Wallet.signTypedDataV4(address, typedData));
        }),
      ),
      serve(Wallet.switchEthereumChain, (asked, { chainId }) =>
        Effect.gen(function* () {
          if (!(yield* known).includes(chainId)) {
            return yield* refusal(4902, `The wallet does not know the chain ${chainId}`);
          }
          yield* moving(asked(), chainId);
        }),
      ),
      serve(Wallet.addEthereumChain, (asked, { chainId }) =>
        Effect.gen(function* () {
          // Nothing to add: what is left to ask is whether the page goes there.
          if ((yield* known).includes(chainId)) return yield* moving(asked(), chainId);
          yield* asked();
          added.add(chainId);
        }),
      ),
      serve(Wallet.watchAsset, (asked) => Effect.as(asked(), true)),
      ...(atomic === "none" ? Quirks.without(-32601, lacks) : batching),
      // It pushes nothing: a subscription passed on to the node would never be heard of again.
      ...["eth_subscribe", "eth_unsubscribe", ...unasked].map(absent(4200)),
    ];

    /**
     * What the first of `among` for the method answers. When none is, the node does, and never for
     * a method of wallets, which no node has.
     */
    const respond = (among: ReadonlyArray<MockProvider.Handler>, method: string, params: unknown) =>
      among.find((handler) => handler.method === method)?.respond(params) ??
      (method.startsWith("wallet_")
        ? absent(Quirks.waysOf(options.like).missing)(method).respond(params)
        : Effect.flatMap(here, (node) => ask(node)(node.request(method, params as Params))));

    /** The accounts of a Safe are contracts, from the start and for as long as the wallet is. */
    const contracts = Effect.suspend(() =>
      options.like?._tag === "Safe"
        ? Effect.matchEffect(here, {
            // the wallet has no node there: what it refuses says so
            onFailure: () => Effect.void,
            onSuccess: (node) =>
              Effect.forEach(accounts, (account) => ask(node)(batches.hold(account)), {
                discard: true,
              }),
          })
        : Effect.void,
    );
    // A node that fails here fails the first request too, which says so.
    yield* Effect.ignore(contracts);

    // What the wallet of `like` answers in its own way, before the rest.
    const own =
      options.like === undefined
        ? []
        : Quirks.of(options.like, {
            atomic,
            accounts: shown,
            chain,
            known,
            statusOf,
            follow: (hash, from) =>
              Effect.map(chain, (chainId) => void sent.set(hash, { hash, from, chainId })),
            ops: new Map([...sent.values()].map(({ hash, ...op }) => [hash, op])),
            standard: (method, params) => respond(handlers, method, params),
          });

    /**
     * The answer to a request: the wallet's own, or the node's for what the wallet leaves to it.
     */
    const answer = ({ method, params = [] }: Request) => {
      if (!connected) return Effect.fail(disconnected);
      // Before anything else: an account whose batch is mined has its own code back.
      return Effect.mapError(batches.settle, passedOn).pipe(
        Effect.andThen(contracts),
        Effect.andThen(Effect.suspend(() => respond([...own, ...handlers], method, params))),
      );
    };

    // Silent: the requests for those methods wait for `unlock`, and are answered then.
    const silent = new Set(options.silent);
    const unlocked = yield* Deferred.make<void>();
    const held: Array<Promise<unknown>> = [];
    const waiting = (request: Request) =>
      silent.has(request.method) && !Deferred.isDoneUnsafe(unlocked)
        ? Effect.andThen(
            Deferred.await(unlocked),
            Effect.suspend(() => answer(request)),
          )
        : answer(request);

    const provider: Eip1193.Provider = {
      on: (event, listener) => events.on(event, listener),
      removeListener: (event, listener) => events.removeListener(event, listener),
      request: (request) => {
        log.push(request);
        const answered = new Promise<unknown>((resolve, reject) => {
          run(waiting(request)).addObserver((exit) => {
            if (Exit.isSuccess(exit)) return resolve(exit.value);
            // Its scope closed, before the answer or before the request: a page is not left
            // waiting.
            reject(Cause.hasInterrupts(exit.cause) ? disconnected : Cause.squash(exit.cause));
          });
        });
        if (silent.has(request.method)) held.push(answered);
        return answered;
      },
    };

    return {
      provider,
      wallet: { id: "test.wallet", name: "Test wallet", provider: Effect.succeed(provider) },
      requests: Effect.sync(() => [...log]),
      listenerCount: (event) => Effect.sync(() => events.listenerCount(event)),
      setAccounts: (next) =>
        Effect.sync(() => {
          accounts = next;
          // A page the user did not connect, or that gave its permission back, is told nothing.
          if (permitted) events.emit("accountsChanged", next);
        }),
      setChain: (id) =>
        Effect.sync(() => {
          // A request whose prompt is open stays on the chain it was made for, as in MetaMask.
          if (!connected) events.emit("connect", { chainId: `0x${id.toString(16)}` });
          connected = true;
          switchTo(id);
        }),
      disconnect: Effect.sync(() => {
        connected = false;
        withdraw(Effect.fail(disconnected));
        events.emit("disconnect", disconnected);
      }),
      unlock: Effect.andThen(
        Deferred.succeed(unlocked, undefined),
        Effect.promise(() => Promise.allSettled(held)),
      ),
      memory: Effect.map(batches.placed, (placed) => ({
        accounts,
        permitted,
        ...(picked === undefined ? {} : { chainId: picked }),
        chains: [...added],
        upgraded: [...upgraded],
        batches: [...sent].map(([id, batch]) => ({ id, ...batch })),
        placed: placed.map(({ transport, ...entry }) => {
          const chainId = nodes.chainOf(transport);
          return chainId === undefined ? entry : { ...entry, chainId };
        }),
      })),
    };
  });

/**
 * Over the node of the transport in context. It sends and reads on the chain of that node. On
 * another one, which a test or its user moved it to, it refuses to send and to read (4901).
 * {@link onChains} gives it a node on each.
 *
 * It is on the clock of whoever makes it. Undone when the scope closes: a request that waits is
 * refused, as is any that comes after, and every account it ran a batch from has the code it had.
 */
export const make = (
  options: Options,
): Effect.Effect<TestWallet, never, Transport.Transport | Scope.Scope> =>
  Transport.Transport.use((node) => {
    const own = ask(node)(nodeChainId);
    return over(
      {
        chain: own,
        of: (chainId) =>
          Effect.flatMap(own, (id) =>
            id === chainId
              ? Effect.succeed(node)
              : refusal(
                  4901,
                  `The test wallet is on chain ${chainId} and its only node is on chain ${id}: TestWallet.onChains gives it a node on each`,
                ),
          ),
        chainOf: () => undefined,
        keys: Effect.succeed(node),
      },
      options,
    );
  });

/**
 * Over the nodes of `Transport.chains`: what it sends goes to the node of the chain it is on, as
 * a real wallet does. It starts on the first of `chains`, whose node signs its messages. On a
 * chain that has no node there, it refuses (4901).
 */
export const onChains = (
  options: OnChainsOptions,
): Effect.Effect<TestWallet, never, Chains | Scope.Scope> =>
  Chains.use((chains) => {
    const [first] = options.chains;
    const known = new Map<Node, number>();
    const of = (chainId: number) =>
      chains.get(chainId).pipe(
        Effect.map(Context.get(Transport.Transport)),
        Effect.tap((node) => Effect.sync(() => known.set(node, chainId))),
        Effect.catch(({ message }) => refusal(4901, message)),
      );
    return over(
      {
        chain: Effect.succeed(first),
        of,
        chainOf: (node) => known.get(node),
        keys: of(first),
      },
      options,
    );
  });
