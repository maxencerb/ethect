/** The suite: what is asked of every wallet. */
import {
  type Address,
  type Chain,
  Connection,
  type Eip1193,
  Err,
  type Hash,
  Signature,
  Signer,
  Transport,
  Tx,
  Wallets,
} from "@ethect/core";
import { Eth, Wallet } from "@ethect/core/rpc";
import { Array as Arr, Effect, Fiber, Option, Predicate, Schedule, Stream } from "effect";
import { KeyValueStore } from "effect/persistence";
import { Token, Vault } from "../../../core/test/contract/definitions.ts";
import { remember } from "./app.ts";
import * as Scenario from "./Scenario.ts";
import { CAP, chainOf, type Node, reach, Setting } from "./Setting.ts";
import { approving, refusing, User } from "./User.ts";

// --- what the scenarios share -------------------------------------------------

/** The name of a failure, with the one of its reason: "SignerError Unauthorized". */
const named = (error: unknown): string => {
  const { _tag, reason } = error as {
    readonly _tag?: string;
    readonly reason?: { readonly _tag?: string };
  };
  return [_tag ?? String(error), reason?._tag].filter((part) => part !== undefined).join(" ");
};

/** How a program ended, in a word or two: `done`, or the name of its failure. */
const outcome = <A, E, R>(program: Effect.Effect<A, E, R>, done: string) =>
  Effect.match(program, { onSuccess: () => done, onFailure: named });

/** Which account of the setting an address is. */
const which = (account: Address.Address | undefined) =>
  Setting.useSync(({ accounts }) =>
    account === undefined
      ? "none"
      : (["the first", "the second"][accounts.indexOf(account)] ?? `another one, ${account}`),
  );

/** The wallet under test, once the page has it. */
const listed = Effect.gen(function* () {
  const { wallet } = yield* Setting;
  return yield* Wallets.changes.pipe(
    Stream.flattenIterable,
    Stream.filter(({ id }) => id === wallet.id),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
    Effect.timeout("10 seconds"),
  );
});

/** Waits for the state to be one that `is` says yes to, as a page that renders it would. */
const until = (is: (state: Connection.State) => boolean) =>
  Connection.changes.pipe(
    Stream.filter(is),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
    Effect.timeoutOption("5 seconds"),
  );

/** The state in the words of the recorded results. */
const worded = (state: Connection.State) => state._tag.toLowerCase();

const accountOf = (state: Connection.State) =>
  state._tag === "Connected" || state._tag === "Reconnecting" ? state.accounts[0] : undefined;

const idOf = (state: Connection.State) =>
  state._tag === "Connected" || state._tag === "Reconnecting" ? state.chainId : undefined;

/** The app is connected to the wallet, on its first account, and on the home chain. */
const arrived = Effect.gen(function* () {
  const { accounts, home } = yield* Setting;
  yield* approving(Connection.connect(yield* listed));
  yield* approving(Connection.switchChain(home.id));
  yield* remember;
  return accounts[0];
});

/** The app is back: its page was loaded again, and it found its wallet without a prompt. */
const returned = Effect.flatMap(Connection.reconnect, (state) =>
  state._tag === "Connected"
    ? Effect.succeed(accountOf(state)!)
    : Effect.fail(new Error(`The wallet did not come back: ${state._tag}`)),
);

/** An approval, and a deposit of these units: two calls that make sense together. */
const deposit = (from: Address.Address, assets: bigint) =>
  Setting.useSync(({ token, vault }) => [
    Token(token).approve(vault, assets),
    Vault(vault).deposit(assets, from),
  ]);

/** Each step submitted, then waited for: what the button of an app does. */
const run = <E, F>(steps: ReadonlyArray<Tx.Step<E, F>>) =>
  Effect.forEach(steps, (step) =>
    Effect.flatMap(approving(Tx.submit(step)), (pending) =>
      Effect.timeout(Tx.wait(pending, { errors: Err.of(step.calls) }), "30 seconds"),
    ),
  );

const typedData = (chainId: number, wallet: Address.Address): Signer.TypedData => ({
  domain: { name: "Test mail", version: "1", chainId },
  primaryType: "Mail",
  types: {
    Person: [
      { name: "name", type: "string" },
      { name: "wallet", type: "address" },
    ],
    Mail: [
      { name: "from", type: "Person" },
      { name: "contents", type: "string" },
      { name: "amount", type: "uint256" },
    ],
  },
  message: { from: { name: "Alice", wallet }, contents: "Hello", amount: "12" },
});

// --- connection ---------------------------------------------------------------

const discovery = Scenario.make(
  "The page finds the wallet",
  Effect.gen(function* () {
    const wallet = yield* listed;
    const all = yield* Wallets.get;
    const { name } = (yield* Setting).wallet;
    return {
      name: wallet.name === name,
      icon: wallet.icon?.startsWith("data:image/") === true,
      // a wallet that is also `window.ethereum` is there once
      listed: all.length,
    };
  }),
);

const connect = Scenario.make(
  "The user refuses to connect, then connects",
  Effect.gen(function* () {
    const wallet = yield* listed;
    const refused = yield* refusing(outcome(Connection.connect(wallet), "connected"));
    const after = worded(yield* Connection.get);
    const connected = yield* approving(Connection.connect(wallet));
    return { refused, after, account: yield* which(connected.accounts[0]) };
  }),
);

const reconnect = Scenario.reloading(
  "The page is loaded again",
  Effect.as(arrived, {}),
  Effect.gen(function* () {
    const before = worded(yield* Connection.get);
    const state = yield* Connection.reconnect;
    const { home } = yield* Setting;
    return {
      before,
      after: worded(state),
      account: yield* which(accountOf(state)),
      sameChain: idOf(state) === home.id,
    };
  }),
);

const account = Scenario.make(
  "The user picks another account in the wallet",
  Effect.gen(function* () {
    const { accounts } = yield* Setting;
    yield* arrived;
    yield* User.use((user) => user.picks(1));
    const heard = yield* until((state) => accountOf(state) === accounts[1]);
    const from = Option.isSome(heard) ? accounts[1] : accounts[0];
    // What is signed next is signed by the account the app shows.
    const signature = yield* approving(Signer.signMessage("Hello"));
    return {
      told: Option.isSome(heard),
      signs: yield* Signature.verifyMessage({ address: from, message: "Hello", signature }),
    };
  }),
);

const chains = Scenario.make(
  "The app changes chain, to one the wallet knows and to one it does not",
  Effect.gen(function* () {
    const setting = yield* Setting;
    yield* arrived;
    const to = (chain: number | Chain.Chain) => outcome(Connection.switchChain(chain), "switched");
    const known = yield* approving(to(setting.other.id));
    const unknown = yield* approving(to(setting.stranger.id));
    const refused = yield* refusing(to(chainOf(setting.stranger)));
    const added = yield* approving(to(chainOf(setting.stranger)));
    const ends = idOf(yield* Connection.get);
    return { known, unknown, refused, added, there: ends === setting.stranger.id };
  }),
);

const permissions = Scenario.make(
  "The app reads its permission, and gives it back",
  Effect.gen(function* () {
    yield* arrived;
    // The methods only a wallet has go over its provider.
    const { provider } = yield* Connection.session;
    const { home } = yield* Setting;
    const over = Effect.provide(Transport.layer(chainOf(home).pipe(Transport.eip1193(provider))));
    const held = yield* over(Wallet.getPermissions()).pipe(
      Effect.map((all) => all.some((one) => one.parentCapability === "eth_accounts")),
      Effect.match({ onSuccess: (has) => (has ? "eth_accounts" : "none"), onFailure: named }),
    );
    const revoked = yield* outcome(over(Wallet.revokePermissions({ eth_accounts: {} })), "revoked");
    const left = yield* until((state) => state._tag === "Disconnected");
    return { held, revoked, told: Option.isSome(left) };
  }),
);

// --- signatures ---------------------------------------------------------------

const signatures = Scenario.make(
  "The user signs a message and typed data, and refuses each",
  Effect.gen(function* () {
    const { home } = yield* Setting;
    const address = yield* arrived;
    const data = typedData(home.id, address);
    const message = "Hello, wallet 👋";
    const refused = yield* refusing(outcome(Signer.signMessage(message), "signed"));
    const refusedData = yield* refusing(outcome(Signer.signTypedData(data), "signed"));
    const signature = yield* approving(Signer.signMessage(message));
    const ofData = yield* approving(Signer.signTypedData(data));
    return {
      refused,
      refusedData,
      message: yield* Signature.verifyMessage({ address, message, signature }),
      typedData: yield* Signature.verifyTypedData({ address, data, signature: ofData }),
    };
  }),
);

const typedElsewhere = Scenario.make(
  "The user signs typed data for another chain than the wallet is on",
  Effect.gen(function* () {
    const { other } = yield* Setting;
    const address = yield* arrived;
    const data = typedData(other.id, address);
    const signature = yield* approving(Signer.signTypedData(data));
    const state = yield* Connection.get;
    return {
      signed: yield* Signature.verifyTypedData({ address, data, signature }),
      // the wallet was asked to go there first, and stays
      there: state._tag === "Connected" && state.chainId === other.id,
    };
  }),
);

// --- transactions -------------------------------------------------------------

const transaction = Scenario.make(
  "One transaction: refused, sent from another chain, and one that reverts",
  Effect.gen(function* () {
    const { accounts, other, token } = yield* Setting;
    const from = yield* arrived;
    const transfer = Token(token).transfer(accounts[1], 5n);
    const refused = yield* refusing(outcome(Tx.send(transfer), "sent"));
    // The wallet is moved to another chain: the send brings it back.
    yield* approving(Connection.switchChain(other.id));
    const sent = yield* approving(outcome(Tx.send(transfer), "sent"));
    // More than it holds.
    const reverts = yield* approving(
      outcome(Tx.send(Token(token).transfer(accounts[1], 10_000n)), "sent"),
    );
    return {
      refused,
      sent,
      received: Number(yield* Token(token).balanceOf(accounts[1])),
      left: Number(yield* Token(token).balanceOf(from)),
      reverts,
    };
  }),
);

// --- batches ------------------------------------------------------------------

const capabilities = Scenario.make(
  "The app asks what the wallet can do",
  Effect.gen(function* () {
    const { home } = yield* Setting;
    const from = yield* arrived;
    const can = yield* Signer.capabilities({ from });
    const { provider } = yield* Connection.session;
    const all = yield* Effect.promise(() =>
      provider
        .request({ method: "wallet_getCapabilities", params: [from] })
        .then((answer) => Object.keys(answer as object).sort())
        .catch((error: { readonly code?: number }) => [`refused: ${error.code}`]),
    );
    return {
      atomic: can.atomic,
      names: Object.keys(can.all).sort(),
      everyChain: all.length > 1 && all.includes(`0x${home.id.toString(16)}`),
    };
  }),
);

const batch = Scenario.make(
  "An approval and a deposit",
  Effect.gen(function* () {
    const { vault } = yield* Setting;
    const from = yield* arrived;
    const calls = yield* deposit(from, 40n);
    const refused = yield* refusing(
      outcome(
        Effect.flatMap(Tx.plan(calls), ([step]) => Tx.submit(step!)),
        "sent",
      ),
    );
    const steps = yield* Tx.plan(calls);
    const ended = yield* outcome(run(steps), "included");
    // The account may be upgraded by now: the same again.
    const again = yield* outcome(Effect.flatMap(Tx.plan(calls), run), "included");
    return {
      refused,
      signatures: steps.length,
      ended,
      again,
      deposited: Number(yield* Vault(vault).balanceOf(from)),
    };
  }),
);

const atomic = Scenario.make(
  "An approval and a deposit, all or nothing or not at all",
  Effect.gen(function* () {
    const from = yield* arrived;
    const calls = yield* deposit(from, 40n);
    const steps = Tx.plan(calls, { batch: "atomic" });
    return { ended: yield* outcome(Effect.flatMap(steps, run), "included in one") };
  }),
);

const batchReverts = Scenario.make(
  "An approval, and a deposit over the cap of the vault",
  Effect.gen(function* () {
    const { token, vault } = yield* Setting;
    const from = yield* arrived;
    const steps = yield* Tx.plan(yield* deposit(from, CAP + 1n));
    const ended = yield* outcome(run(steps), "included");
    return { ended, approvalKept: (yield* Token(token).allowance(from, vault)) > 0n };
  }),
);

const PENDING = "pending";

const batchReload = Scenario.reloading(
  "The page is loaded again while a deposit is on its way",
  Effect.gen(function* () {
    const from = yield* arrived;
    const store = yield* KeyValueStore.KeyValueStore;
    const steps = yield* Tx.plan(yield* deposit(from, 40n));
    // All but the last are waited for: a deposit needs its approval.
    yield* run(Arr.dropRight(steps, 1));
    const pending = yield* approving(Tx.submit(steps.at(-1)!));
    yield* store.set(PENDING, Tx.toJson(pending));
    return { kept: pending._tag };
  }),
  Effect.gen(function* () {
    const { vault } = yield* Setting;
    const from = yield* returned;
    const store = yield* KeyValueStore.KeyValueStore;
    const pending = yield* Effect.fromOption(yield* Tx.fromJson(yield* store.get(PENDING)));
    return {
      ended: yield* outcome(Effect.timeout(Tx.wait(pending), "30 seconds"), "included"),
      deposited: Number(yield* Vault(vault).balanceOf(from)),
    };
  }),
);

const unknownBatch = Scenario.make(
  "The app asks about a batch the wallet never took",
  Effect.gen(function* () {
    const { home } = yield* Setting;
    const from = yield* arrived;
    const wait = Tx.wait({
      _tag: "Handle",
      kind: "eip5792",
      id: `0x${"5e".repeat(32)}`,
      from,
      chainId: home.id,
    });
    return { ended: yield* outcome(Effect.timeout(wait, "10 seconds"), "included") };
  }),
);

const elsewhere = Scenario.make(
  "Two payments on a chain the wallet was given by the app",
  Effect.gen(function* () {
    const { accounts, stranger } = yield* Setting;
    yield* arrived;
    yield* approving(Connection.switchChain(chainOf(stranger)));
    const pay = [
      { to: accounts[1], value: 1n },
      { to: accounts[1], value: 1n },
    ];
    return yield* Effect.gen(function* () {
      const steps = yield* Tx.plan(pay);
      return { signatures: steps.length, ended: yield* outcome(run(steps), "included") };
    }).pipe(Effect.provide(reach(stranger)));
  }),
);

// --- a locked wallet ----------------------------------------------------------

const locked = Scenario.make(
  "The wallet locks while the app is open",
  Effect.gen(function* () {
    const address = yield* arrived;
    yield* User.use((user) => user.locks);
    const told = yield* until((state) => state._tag === "Disconnected");
    const calls = yield* deposit(address, 40n);
    const planned = yield* Effect.match(Tx.plan(calls, { from: address }), {
      onSuccess: (steps) => `${steps.length} signatures`,
      onFailure: named,
    });
    const signing = yield* Effect.forkChild(
      approving(outcome(Signer.signMessage("Hello"), "signed")),
    );
    const early = yield* Effect.timeoutOption(Fiber.join(signing), "2 seconds");
    yield* User.use((user) => user.unlocks);
    const signed = yield* Effect.timeoutOption(Fiber.join(signing), "20 seconds");
    return {
      state: Option.isSome(told) ? "disconnected" : "connected",
      planned,
      whileLocked: Option.getOrElse(early, () => "waits"),
      unlocked: Option.getOrElse(signed, () => "waits"),
    };
  }),
);

const lockedReturn = Scenario.reloading(
  "The page is loaded again with the wallet locked",
  Effect.gen(function* () {
    yield* arrived;
    yield* User.use((user) => user.locks);
    return {};
  }),
  Effect.gen(function* () {
    const state = yield* Connection.reconnect;
    return { comesBack: worded(state) };
  }),
);

// --- the answers themselves ---------------------------------------------------

/** What an answer is made of: each value by its kind, to compare shapes and not hashes. */
const shape = (value: unknown): string => {
  if (Array.isArray(value)) return `[${[...new Set(value.map(shape))].join(", ")}]`;
  if (typeof value === "object" && value !== null)
    return `{ ${Object.entries(value)
      .map(([key, held]) => `${key}: ${shape(held)}`)
      .sort()
      .join(", ")} }`;
  if (typeof value !== "string") return typeof value === "number" ? "number" : String(value);
  if (/^0x[0-9a-fA-F]{64}$/.test(value)) return "32 bytes";
  return /^0x[0-9a-f]*$/.test(value) ? "hex" : "string";
};

/** Asks the wallet itself, with nothing of ethect in between. */
const asking =
  (provider: Eip1193.Provider) =>
  (method: string, ...params: ReadonlyArray<unknown>) =>
    Effect.tryPromise({
      try: () => provider.request({ method, params }),
      catch: (error) => error as { readonly code?: number },
    }).pipe(Effect.timeout("20 seconds"));

/** Whether a chain has a transaction, or gets it in the next seconds. */
const has = (node: Node, hash: Hash.Hash) =>
  Eth.getTransactionByHash(hash).pipe(
    Effect.repeat({
      until: (found) => found !== null,
      schedule: Schedule.max([Schedule.spaced("200 millis"), Schedule.recurs(15)]),
    }),
    Effect.map((found) => found !== null),
    Effect.provide(reach(node)),
  );

/** Where a transaction that the wallet was asked for went: `home`, `other`, or nowhere. */
const landing = <E, R>(asked: Effect.Effect<unknown, E, R>) =>
  Effect.gen(function* () {
    const { home, other } = yield* Setting;
    const hash = (yield* asked) as Hash.Hash;
    const [here, there] = yield* Effect.all([has(home, hash), has(other, hash)], {
      concurrency: 2,
    });
    return there ? "sent on the other chain" : here ? "sent on the first chain" : "lost";
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed(
        Predicate.hasProperty(error, "code") ? `refused: ${String(error.code)}` : "no answer",
      ),
    ),
  );

const late = Scenario.make(
  "The app asks for another chain while a transaction waits, then the user approves it",
  Effect.gen(function* () {
    const { accounts, home, other } = yield* Setting;
    const from = yield* arrived;
    // Both chains are given to the page: the switch asks nothing more of the user.
    yield* approving(Connection.switchChain(other.id));
    yield* approving(Connection.switchChain(home.id));
    const ask = asking((yield* Connection.session).provider);
    const paying = yield* Effect.forkChild(
      landing(
        ask("eth_sendTransaction", {
          from,
          to: accounts[1],
          value: "0x1",
          chainId: `0x${home.id.toString(16)}`,
        }),
      ),
    );
    yield* Effect.sleep("4 seconds"); // its window is open, and nobody answers
    const moved = yield* Effect.option(
      Effect.timeout(
        ask("wallet_switchEthereumChain", { chainId: `0x${other.id.toString(16)}` }),
        "4 seconds",
      ),
    );
    return {
      moved: Option.isSome(moved),
      sent: yield* approving(Fiber.join(paying)),
    };
  }),
);

const answers = Scenario.make(
  "What the wallet answers, word for word",
  Effect.gen(function* () {
    const { accounts, home, other, stranger } = yield* Setting;
    const from = yield* arrived;
    const { provider } = yield* Connection.session;
    const chainId = `0x${home.id.toString(16)}`;
    const ask = asking(provider);
    /** The code a request is refused with, or the shape of its answer. */
    const answer = (method: string, ...params: ReadonlyArray<unknown>) =>
      Effect.match(ask(method, ...params), {
        onSuccess: shape,
        onFailure: (error) => ("code" in error ? `refused: ${error.code}` : "no answer"),
      });
    const calls = [
      { to: accounts[1], value: "0x1" },
      { to: accounts[1], value: "0x1" },
    ];
    const transactionElsewhere = landing(
      ask("eth_sendTransaction", {
        from,
        to: accounts[1],
        value: "0x1",
        chainId: `0x${other.id.toString(16)}`,
      }),
    );
    const { types, ...mail } = typedData(other.id, from);
    const EIP712Domain = [
      { name: "name", type: "string" },
      { name: "version", type: "string" },
      { name: "chainId", type: "uint256" },
    ];
    const elsewhere = JSON.stringify({ ...mail, types: { EIP712Domain, ...types } });
    const request = { version: "2.0.0", from, chainId, atomicRequired: true, calls };
    const sent = yield* approving(
      Effect.option(ask("wallet_sendCalls", request) as Effect.Effect<{ readonly id: string }>),
    );
    // Asked until it is in a block, as a wait does.
    const status = Option.isNone(sent)
      ? yield* answer("wallet_getCallsStatus", "0x00")
      : shape(
          yield* ask("wallet_getCallsStatus", sent.value.id).pipe(
            Effect.repeat({
              until: (now) => (now as { readonly status: number }).status !== 100,
              schedule: Schedule.spaced("200 millis"),
            }),
          ),
        );
    return {
      refusedSignature: yield* refusing(answer("personal_sign", "0x00", from)),
      refusedTransaction: yield* refusing(
        answer("eth_sendTransaction", { from, to: accounts[1], value: "0x1" }),
      ),
      anotherAccount: yield* refusing(answer("personal_sign", "0x00", `0x${"ab".repeat(20)}`)),
      typedElsewhere: yield* refusing(answer("eth_signTypedData_v4", from, elsewhere)),
      unknownChain: yield* refusing(
        answer("wallet_switchEthereumChain", { chainId: `0x${stranger.id.toString(16)}` }),
      ),
      unknownMethod: yield* answer("wallet_doesNotExist"),
      sendCalls: Option.match(sent, { onNone: () => "refused", onSome: shape }),
      callsStatus: status,
      unknownBatch: yield* answer("wallet_getCallsStatus", `0x${"5e".repeat(32)}`),
      batchElsewhere: yield* refusing(
        answer("wallet_sendCalls", { ...request, chainId: `0x${stranger.id.toString(16)}` }),
      ),
      unknownCapability: yield* refusing(
        answer("wallet_sendCalls", { ...request, capabilities: { test: { optional: false } } }),
      ),
      transactionElsewhere: yield* approving(transactionElsewhere),
    };
  }),
);

/** Every scenario, by the name its facts go under. */
export const scenarios = {
  discovery,
  connect,
  reconnect,
  account,
  chains,
  permissions,
  signatures,
  typedElsewhere,
  transaction,
  capabilities,
  batch,
  atomic,
  batchReverts,
  batchReload,
  unknownBatch,
  elsewhere,
  locked,
  lockedReturn,
  late,
  answers,
};

export type Name = keyof typeof scenarios;

/** The facts of a scenario. */
export type FactsOf<N extends Name> =
  (typeof scenarios)[N] extends Scenario.Scenario<infer F> ? F : never;
