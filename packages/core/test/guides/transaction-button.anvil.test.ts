import { assert } from "@effect/vitest";
import { Effect, Exit, Fiber, Option, Schedule } from "effect";
import {
  Abi,
  type Address,
  Call,
  Connection,
  Contract,
  type Eip1193,
  Erc20,
  Erc4626,
  Err,
  Hex,
  Signer,
  Tx,
  Wallets,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { CAP, setup } from "../tx/kit.ts";
import { asked, type Ethect, ethect, eventually, last, reasonOf, user } from "./ethect.ts";

// The guide `guides/transaction-button`, run without React: `settled.ts` and the `sign` of
// `flow.tsx` as the page has them, and `useFlow` as what it does to its two states. The wallet
// is a `TestWallet` over the anvil of the harness, and the contracts are the fixtures. One
// more thing differs: a wait that nobody could answer is asked again after 50 ms, and not 5 s.

// --- `DepositButton.tsx`: the vault, and the calls of a deposit -----------------------------

// The standard, and the error this vault reverts with.
const Vault = Contract.extend(
  Erc4626,
  Abi.parse(["error ERC4626ExceededMaxDeposit(address receiver, uint256 assets, uint256 max)"]),
);

/** The `calls` of the component: what its `useMemo` gives for an account, or for none. */
const callsOf = (
  usdc: Address.Address,
  vault: Address.Address,
  amount: bigint,
  account: Address.Address | undefined,
): Calls => {
  if (!account) return [];
  return [Erc20(usdc).approve(vault, amount), Vault(vault).deposit(amount, account)];
};

/** The shares an account holds in the vault: what a deposit gave. */
const sharesOf = (vault: Address.Address, owner: Address.Address) => Vault(vault).balanceOf(owner);

// --- `flow.tsx` and `settled.ts`, over the storage of one page ------------------------------

type Calls = ReadonlyArray<Call.Call<unknown, unknown>>;

// One pending per account: a batch is only known to the wallet of the account that sent it.
const key = (account: Address.Address) => `pending:${account}`;

// What the page shows for one signature.
interface Row {
  readonly step: Tx.Step; // the calls, whether they are atomic, the account, the chain
  readonly status: "todo" | "signing" | "pending" | "done" | "failed";
  readonly error?: { readonly _tag: string; readonly message: string };
}

// "approve + deposit": the calls name themselves. A raw call has no function: "transfer".
const label = ({ step }: Row) =>
  step.calls.map(({ data }) => (typeof data === "object" ? data.fn.name : "transfer")).join(" + ");

/** `localStorage`, as far as the page uses it. It outlives a page: a reload keeps it. */
const storage = () => {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
};

const page = (localStorage: ReturnType<typeof storage>) => {
  const keep = (pending: Tx.Pending) =>
    Effect.sync(() => localStorage.setItem(key(pending.from), Tx.toJson(pending)));
  const forget = (account: Address.Address) =>
    Effect.sync(() => localStorage.removeItem(key(account)));

  // Waits for the end of it, and forgets it there. What is not over is kept.
  const settled = (pending: Tx.Pending, calls: Calls = []) =>
    Tx.wait(pending, { errors: Err.of(calls) }).pipe(
      Effect.retry({
        // not over, and not lost: nobody answered. Asked again, for a minute
        while: (error) => !Tx.isOutcome(error) && error._tag !== "TxLost",
        schedule: Schedule.spaced("50 millis"),
        times: 12,
      }),
      Effect.tap(forget(pending.from)),
      Effect.tapError((error) => (Tx.isOutcome(error) ? forget(pending.from) : Effect.void)),
    );

  // What this account left is waited for. It fails while nobody knows how it ended.
  const resume = (account: Address.Address | undefined) =>
    Effect.suspend(() => {
      const stored = Tx.fromJson(account && localStorage.getItem(key(account)));
      if (Option.isNone(stored)) return Effect.void; // nothing stored, or what is no pending
      return Effect.catchIf(settled(stored.value), Tx.isOutcome, () => Effect.void);
    });

  // Several calls go out as a batch. Its id is ours: it is known before the wallet is asked.
  const batchOf = ({ calls, from, chainId }: Tx.Step): Tx.Handle | undefined => {
    if (calls.length < 2) return undefined;
    const id = Hex.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
    return { _tag: "Handle", kind: "eip5792", id, from, chainId };
  };

  // One click: one signature, then its block. `update` is the `setState` of that row.
  const sign = (step: Tx.Step, update: (change: Partial<Row>) => void) =>
    Effect.gen(function* () {
      update({ status: "signing" });
      yield* resume(step.from); // no signature while an earlier one may still be mined
      const batch = batchOf(step);
      if (batch) yield* keep(batch); // for a reload while the wallet asks
      const pending = yield* Tx.submit(step, batch && { id: batch.id }).pipe(
        // refused: nothing was sent. After a `SignerError`, the wallet may have it
        Effect.tapError((error) =>
          error._tag === "SignerError" ? Effect.void : forget(step.from),
        ),
      );
      yield* keep(pending); // plain data, for a reload
      update({ status: "pending" });
      yield* settled(pending, step.calls);
      update({ status: "done" });
    }).pipe(Effect.catch((error) => Effect.sync(() => update({ status: "failed", error }))));

  /**
   * `useFlow`, without React. Its two states are two variables, and its effect is run when
   * the component mounts and each time one of its dependencies changes: `calls` and `account`
   * through `render`, `batch` through `setBatch`.
   */
  const useFlow = (
    { run, fork, runtime }: Ethect,
    calls: Calls,
    account: Address.Address | undefined,
  ) => {
    let batch: "auto" | "never" = "auto";
    let rows: ReadonlyArray<Row> | undefined;
    /** Every list of rows the component rendered, as it shows them. */
    const seen: Array<string> = [];
    const shown = () => rows?.map((row) => `${label(row)}: ${row.status}`);
    const setRows = (
      next: (rows: ReadonlyArray<Row> | undefined) => ReadonlyArray<Row> | undefined,
    ) => {
      rows = next(rows);
      if (rows !== undefined) seen.push(shown()!.join(", "));
    };

    // One row on a wallet that batches, one per call otherwise. Planned again for another account.
    let cleanup = () => {};
    const effect = () => {
      cleanup();
      setRows(() => undefined);
      const planned = Effect.andThen(
        Effect.ignore(resume(account)),
        Tx.plan(calls, { batch }),
      ).pipe(
        Effect.map((steps) => setRows(() => steps.map((step) => ({ step, status: "todo" })))),
        Effect.ignore, // no wallet is connected: no row
      );
      const fiber = fork(planned);
      cleanup = () => void runtime.runFork(Fiber.interrupt(fiber));
    };
    const setBatch = (next: "auto" | "never") => {
      if (next === batch) return;
      batch = next;
      effect();
    };
    effect();

    const row = () => rows?.find((row) => row.status !== "done"); // the one the button is for
    const busy = () =>
      rows?.some(({ status }) => status === "signing" || status === "pending") ?? true;
    const next = () => {
      const { step } = row()!;
      const update = (change: Partial<Row>) => {
        // The wallet will not take the calls as one after all: plan again, one row per call.
        if (change.error?._tag === "TxUnsupported") setBatch("never");
        setRows((rows) => rows?.map((row) => (row.step === step ? { ...row, ...change } : row)));
      };
      return run(sign(step, update));
    };

    // Nobody knows how the last one ended: the user looked in their wallet, and says go on.
    const lost = () => rows?.some(({ error }) => error?._tag === "TxLost") ?? false;
    const startAgain = () => {
      setRows((rows) => rows?.map(({ step }) => ({ step, status: "todo" })));
      return run(forget(account!));
    };

    return {
      seen,
      next,
      startAgain: Effect.promise(() => startAgain()),
      get lost() {
        return lost();
      },
      /** A click on the button, waited for until its row is done or failed. */
      click: Effect.promise(() => next()),
      /** The component rendered for another account, with the calls of that account. */
      render: (other: Calls, connected: Address.Address | undefined) => {
        calls = other;
        account = connected;
        effect();
      },
      get rows() {
        return rows;
      },
      get busy() {
        return busy();
      },
      /** The rows, as the list of the component shows them. */
      get shown() {
        return shown();
      },
      /** What the button of the component shows: its text, and whether it can be clicked. */
      get button() {
        if (!account) return "Connect a wallet, disabled";
        if (rows === undefined) return "…, disabled";
        const current = row();
        const text = current ? label(current) : "Done";
        return busy() || !current ? `${text}, disabled` : text;
      },
    };
  };

  return { useFlow };
};

// `sent.ts`: whether an account sent something since its nonce was `before`.
const sentSince = (account: Address.Address, before: number) =>
  Effect.map(Eth.getTransactionCount(account, "pending"), (now) => now > before);

/** The page is closed: its runtime is gone, with every click that was still running. */
const closed = (app: Ethect) => Effect.promise(() => app.runtime.dispose());

/** The same wallet, with the answers of `instead` to the methods it has one for. */
const answering = (
  { wallet, provider }: TestWallet.TestWallet,
  instead: (args: Parameters<Eip1193.Provider["request"]>[0]) => Promise<unknown> | undefined,
): Wallets.Wallet => {
  const answers: Eip1193.Provider = {
    request: (args) => instead(args) ?? provider.request(args),
    on: (event, listener) => provider.on(event, listener),
    removeListener: (event, listener) => provider.removeListener(event, listener),
  };
  return { ...wallet, provider: Effect.succeed(answers) };
};

const refuses = (code: number, method: string) =>
  Promise.reject({ code, message: `The wallet refuses ${method}` });

/** It says what it can do and then answers 5760 to every batch. */
const refusingBatches = (wallet: TestWallet.TestWallet) =>
  answering(wallet, ({ method }) =>
    method === "wallet_sendCalls" ? refuses(5760, method) : undefined,
  );

/** It knows nothing of EIP-5792. */
const without5792 = (wallet: TestWallet.TestWallet) =>
  answering(wallet, ({ method }) =>
    /Capabilities|Calls/.test(method) ? refuses(-32601, method) : undefined,
  );

/** It takes a batch, and cannot say where it stands. */
const failingStatus = (wallet: TestWallet.TestWallet) =>
  answering(wallet, ({ method }) =>
    method === "wallet_getCallsStatus" ? refuses(-32603, method) : undefined,
  );

/** It takes a batch, and its answer never reaches the page: that one was closed meanwhile. */
const unheard = (wallet: TestWallet.TestWallet) =>
  answering(wallet, (args) =>
    args.method === "wallet_sendCalls"
      ? wallet.provider.request(args).then(() => new Promise(() => {}))
      : undefined,
  );

/** A deposit to make: the fixtures, a wallet of the first account, and the page connected to it. */
const depositing = (
  options: Omit<TestWallet.Options, "accounts"> = {},
  amount = 40n,
  listed: (wallet: TestWallet.TestWallet) => Wallets.Wallet = (wallet) => wallet.wallet,
) =>
  Effect.gen(function* () {
    const kit = yield* setup;
    const usdc = kit.token;
    const wallet = yield* TestWallet.make({ accounts: [kit.alice], ...options });
    const app = yield* ethect(Wallets.of([listed(wallet)]));
    yield* app.click(Connection.connect(listed(wallet)));
    const localStorage = storage();
    /** The calls of the component, for the account connected. */
    const calls = (account: Address.Address | undefined) =>
      callsOf(usdc, kit.vault, amount, account);
    const flow = page(localStorage).useFlow(app, calls(kit.alice), kit.alice);
    yield* eventually(() => flow.rows !== undefined);
    /** What the page stored for an account, read back. */
    const stored = (account: Address.Address) => {
      return Option.getOrUndefined(Tx.fromJson(localStorage.getItem(key(account))));
    };
    return { ...kit, usdc, wallet, app, localStorage, stored, calls, flow };
  });

/** What the wallet was asked since the connection. */
const since = (wallet: TestWallet.TestWallet) =>
  Effect.map(asked(wallet), (methods) => methods.slice(2));

anvil("guide: a button with steps", (it) => {
  it.effect("a wallet that batches: one row, one click", () =>
    Effect.gen(function* () {
      const asking = user();
      const { alice, vault, wallet, stored, flow } = yield* depositing({
        atomic: "supported",
        approve: asking.approve,
      });
      assert.deepStrictEqual(flow.shown, ["approve + deposit: todo"]);
      assert.strictEqual(flow.button, "approve + deposit");
      assert.isTrue(flow.rows![0]!.step.atomic);
      // Planning asked the wallet what it can do, and the user nothing.
      assert.deepStrictEqual(yield* since(wallet), ["wallet_getCapabilities"]);
      assert.deepStrictEqual(asking.prompts, ["eth_requestAccounts"]);

      yield* flow.click;
      assert.deepStrictEqual(flow.seen, [
        "approve + deposit: todo",
        "approve + deposit: signing",
        "approve + deposit: pending",
        "approve + deposit: done",
      ]);
      assert.strictEqual(flow.button, "Done, disabled");
      assert.deepStrictEqual(asking.prompts, ["eth_requestAccounts", "wallet_sendCalls"]);
      assert.strictEqual(yield* sharesOf(vault, alice), 40n);
      // The wallet was asked for its chain, for the batch, then where the batch stands.
      const methods = yield* since(wallet);
      assert.deepStrictEqual(methods.slice(0, 3), [
        "wallet_getCapabilities",
        "eth_chainId",
        "wallet_sendCalls",
      ]);
      assert.deepStrictEqual([...new Set(methods.slice(3))], ["wallet_getCallsStatus"]);
      // Nothing is left to wait for.
      assert.isUndefined(stored(alice));
    }),
  );

  it.effect("a wallet that does not: one row per call, one click each", () =>
    Effect.gen(function* () {
      const asking = user();
      const { alice, vault, wallet, flow } = yield* depositing({
        atomic: "unsupported",
        approve: asking.approve,
      });
      assert.deepStrictEqual(flow.shown, ["approve: todo", "deposit: todo"]);
      assert.strictEqual(flow.button, "approve");
      yield* flow.click;
      assert.deepStrictEqual(flow.shown, ["approve: done", "deposit: todo"]);
      // The second signature is asked once the first is in a block: the deposit needs it there.
      assert.strictEqual(flow.button, "deposit");
      yield* flow.click;
      assert.deepStrictEqual(flow.shown, ["approve: done", "deposit: done"]);
      assert.strictEqual(flow.button, "Done, disabled");
      assert.strictEqual(yield* sharesOf(vault, alice), 40n);
      assert.deepStrictEqual(asking.prompts, [
        "eth_requestAccounts",
        "eth_sendTransaction",
        "eth_sendTransaction",
      ]);
      assert.deepStrictEqual((yield* since(wallet)).slice(0, 3), [
        "wallet_getCapabilities",
        "eth_chainId",
        "eth_sendTransaction",
      ]);
    }),
  );

  it.effect("the button is busy while a row is signed and while it is waited for", () =>
    Effect.gen(function* () {
      const { flow } = yield* depositing({ atomic: "unsupported" });
      yield* Chain.automine(false);
      const clicked = flow.next();
      yield* eventually(() => flow.rows?.[0]?.status === "pending");
      assert.strictEqual(flow.button, "approve, disabled");
      yield* Chain.mine();
      yield* Effect.promise(() => clicked);
      assert.strictEqual(flow.button, "deposit");
    }),
  );

  it.effect("a refused signature: the row is failed, and the same button asks again", () =>
    Effect.gen(function* () {
      const refusing = user("wallet_sendCalls");
      const { alice, vault, stored, flow } = yield* depositing({ approve: refusing.approve });
      const nonce = yield* Eth.getTransactionCount(alice, "pending");
      yield* flow.click;
      assert.deepStrictEqual(flow.shown, ["approve + deposit: failed"]);
      assert.strictEqual(flow.rows![0]!.error?._tag, "SignerRejected");
      assert.isString(flow.rows![0]!.error?.message);
      assert.strictEqual(flow.button, "approve + deposit");
      // Nothing was sent, and nothing is stored.
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), nonce);
      assert.isUndefined(stored(alice));

      refusing.relent();
      yield* flow.click;
      assert.deepStrictEqual(flow.shown, ["approve + deposit: done"]);
      assert.strictEqual(yield* sharesOf(vault, alice), 40n);
    }),
  );

  it.effect("a declined upgrade: planned again, one row per call", () =>
    Effect.gen(function* () {
      const declining = user("upgrade");
      const { alice, vault, flow } = yield* depositing({
        atomic: "ready",
        approve: declining.approve,
      });
      // A wallet that is ready to batch says so: one row.
      assert.deepStrictEqual(flow.shown, ["approve + deposit: todo"]);
      yield* flow.click;
      yield* eventually(() => flow.rows?.length === 2);
      assert.deepStrictEqual(flow.shown, ["approve: todo", "deposit: todo"]);
      yield* flow.click;
      yield* flow.click;
      assert.strictEqual(flow.button, "Done, disabled");
      assert.strictEqual(yield* sharesOf(vault, alice), 40n);
      assert.deepStrictEqual(declining.prompts, [
        "eth_requestAccounts",
        "upgrade",
        "eth_sendTransaction",
        "eth_sendTransaction",
      ]);
    }),
  );

  it.effect("a wallet that says it batches and refuses the batch: planned again as well", () =>
    Effect.gen(function* () {
      const { alice, vault, flow } = yield* depositing({}, 40n, refusingBatches);
      assert.deepStrictEqual(flow.shown, ["approve + deposit: todo"]);
      yield* flow.click;
      yield* eventually(() => flow.rows?.length === 2);
      assert.deepStrictEqual(flow.shown, ["approve: todo", "deposit: todo"]);
      yield* flow.click;
      yield* flow.click;
      assert.strictEqual(flow.button, "Done, disabled");
      assert.strictEqual(yield* sharesOf(vault, alice), 40n);
    }),
  );

  it.effect("a call that reverts: the row is failed with a sentence, and asks again", () =>
    Effect.gen(function* () {
      // More than the vault takes.
      const { alice, vault, stored, flow } = yield* depositing({ atomic: "unsupported" }, CAP + 1n);
      yield* flow.click;
      yield* flow.click;
      assert.deepStrictEqual(flow.shown, ["approve: done", "deposit: failed"]);
      const error = flow.rows![1]!.error!;
      assert.strictEqual(error._tag, "TxReverted");
      // The error the vault declares, read with what the page declared of it.
      assert.include(
        error.message,
        `ERC4626ExceededMaxDeposit(receiver: ${alice}, assets: 101, max: 100)`,
      );
      // Failed for good: nothing is left to wait for, and the same row can be signed again.
      assert.isUndefined(stored(alice));
      assert.strictEqual(flow.button, "deposit");
      assert.strictEqual(yield* sharesOf(vault, alice), 0n);
    }),
  );

  it.effect("a call that reverts in a batch: the reason is what the wallet's code gave", () =>
    Effect.gen(function* () {
      const { alice, vault, token, flow } = yield* depositing({}, CAP + 1n);
      yield* flow.click;
      assert.deepStrictEqual(flow.shown, ["approve + deposit: failed"]);
      const error = flow.rows![0]!.error!;
      assert.strictEqual(error._tag, "TxReverted");
      // The page says so: in a batch the declared error is not read. The day it is, this
      // fails, and the sentence of the page is to change.
      assert.notInclude(error.message, "ERC4626ExceededMaxDeposit(");
      assert.include(error.message, "0x");
      // All or nothing: the approval of the batch did not stay either.
      assert.strictEqual(yield* Erc20(token).allowance(alice, vault), 0n);
      assert.strictEqual(yield* sharesOf(vault, alice), 0n);
    }),
  );

  it.effect(
    "another account in the wallet: a plan of its own, and the old click touches nothing",
    () =>
      Effect.gen(function* () {
        const { alice, bob, wallet, app, stored, calls, flow } = yield* depositing({
          atomic: "unsupported",
        });
        const connection = app.useConnection({ status: "disconnected" });
        // The approval is signed and not mined yet when the user changes account.
        yield* Chain.automine(false);
        const signing = flow.next();
        yield* eventually(() => flow.rows?.[0]?.status === "pending");
        yield* wallet.setAccounts([bob, alice]);
        yield* eventually(() => {
          const state = last(connection.renders);
          return state.status === "connected" && state.accounts[0] === bob;
        });
        // The component renders for the new account: other calls, and a plan of its own. What
        // the first account left pending is not this one's to wait for.
        flow.render(calls(bob), bob);
        yield* eventually(() => flow.rows !== undefined);
        assert.deepStrictEqual(flow.shown, ["approve: todo", "deposit: todo"]);
        assert.strictEqual(flow.rows![0]!.step.from, bob);
        assert.strictEqual(flow.button, "approve");
        assert.isDefined(stored(alice));
        // The first account's approval is mined: its row is gone, and no other row takes its news.
        yield* Chain.mine();
        yield* Effect.promise(() => signing);
        assert.deepStrictEqual(flow.shown, ["approve: todo", "deposit: todo"]);
        assert.notInclude(flow.seen.join(), "done");
        assert.isUndefined(stored(alice));
      }),
  );

  it.effect("a reload: hashes are waited for on the node, before anything is planned", () =>
    Effect.gen(function* () {
      const { alice, wallet, app, localStorage, stored, calls, flow } = yield* depositing({
        atomic: "unsupported",
      });
      yield* Chain.automine(false);
      void flow.next();
      yield* eventually(() => flow.rows?.[0]?.status === "pending");
      assert.strictEqual(stored(alice)?._tag, "Transactions");

      // The page is loaded again: another runtime, the same storage, and no wallet connected.
      yield* closed(app);
      const reloaded = yield* ethect(Wallets.of([wallet.wallet]));
      const again = page(localStorage).useFlow(reloaded, calls(undefined), undefined);
      yield* Effect.sleep("50 millis");
      assert.strictEqual(again.button, "Connect a wallet, disabled");

      // The account is back: what it left is waited for, and nothing is planned meanwhile.
      yield* reloaded.click(Connection.connect(wallet.wallet));
      again.render(calls(alice), alice);
      yield* Effect.sleep("100 millis");
      assert.strictEqual(again.button, "…, disabled");
      assert.isDefined(stored(alice));
      // In a block: the node says so, and the wallet is asked nothing about it.
      const before = yield* asked(wallet);
      yield* Chain.mine();
      yield* eventually(() => stored(alice) === undefined);
      assert.notInclude((yield* asked(wallet)).slice(before.length), "wallet_getCallsStatus");
      yield* eventually(() => again.rows !== undefined);
      assert.deepStrictEqual(again.shown, ["approve: todo", "deposit: todo"]);
    }),
  );

  it.effect("a reload: a batch is asked of its wallet, once that wallet is connected again", () =>
    Effect.gen(function* () {
      const { alice, vault, wallet, app, localStorage, stored, calls, flow } = yield* depositing({
        atomic: "supported",
      });
      yield* Chain.automine(false);
      void flow.next();
      yield* eventually(() => flow.rows?.[0]?.status === "pending");
      const pending = stored(alice)!;
      assert.deepStrictEqual(
        [pending._tag, pending.from, pending.chainId],
        ["Handle", alice, 31337],
      );

      // Mined while the page is closed. Only the wallet knows its batch.
      yield* closed(app);
      yield* Chain.mine();
      const reloaded = yield* ethect(Wallets.of([wallet.wallet]));
      const again = page(localStorage).useFlow(reloaded, calls(undefined), undefined);
      yield* Effect.sleep("50 millis");
      assert.isUndefined(again.rows);
      assert.isDefined(stored(alice));

      // Connected again, the wallet is asked, and the wait ends. Then the plan is made.
      yield* reloaded.click(Connection.connect(wallet.wallet));
      again.render(calls(alice), alice);
      yield* eventually(() => stored(alice) === undefined);
      assert.include(yield* asked(wallet), "wallet_getCallsStatus");
      assert.strictEqual(yield* sharesOf(vault, alice), 40n);
      yield* eventually(() => again.rows !== undefined);
      assert.deepStrictEqual(again.shown, ["approve + deposit: todo"]);
    }),
  );

  it.effect("a reload: a wallet that is slow to come back is waited for, and asked again", () =>
    Effect.gen(function* () {
      const { alice, wallet, app, localStorage, stored, calls, flow } = yield* depositing({
        atomic: "supported",
      });
      yield* Chain.automine(false);
      void flow.next();
      yield* eventually(() => flow.rows?.[0]?.status === "pending");
      yield* closed(app);
      yield* Chain.mine();

      // The component renders with the account, as it does from a stored connection, while
      // no wallet is connected yet: nobody can say where the batch stands.
      const reloaded = yield* ethect(Wallets.of([wallet.wallet]));
      const again = page(localStorage).useFlow(reloaded, calls(alice), alice);
      yield* Effect.sleep("150 millis");
      assert.strictEqual(again.button, "…, disabled");
      assert.isDefined(stored(alice));
      // The wallet is there: asked again at the next block, it answers, and the plan follows
      // by itself.
      yield* reloaded.click(Connection.connect(wallet.wallet));
      yield* Chain.mine();
      yield* eventually(() => stored(alice) === undefined);
      yield* eventually(() => again.rows !== undefined);
      assert.deepStrictEqual(again.shown, ["approve + deposit: todo"]);
    }),
  );

  it.effect("a reload: what reverted meanwhile is forgotten, and the plan is made", () =>
    Effect.gen(function* () {
      const { alice, wallet, app, localStorage, stored, calls, flow } = yield* depositing(
        { atomic: "unsupported" },
        CAP + 1n,
      );
      yield* flow.click;
      yield* Chain.automine(false);
      void flow.next();
      yield* eventually(() => flow.rows?.[1]?.status === "pending");
      yield* closed(app);
      yield* Chain.mine();

      const reloaded = yield* ethect(Wallets.of([wallet.wallet]));
      yield* reloaded.click(Connection.connect(wallet.wallet));
      const again = page(localStorage).useFlow(reloaded, calls(alice), alice);
      yield* eventually(() => again.rows !== undefined);
      assert.isUndefined(stored(alice));
      assert.deepStrictEqual(again.shown, ["approve: todo", "deposit: todo"]);
    }),
  );

  it.effect("a reload with another wallet: the first one's batch is not asked of it", () =>
    Effect.gen(function* () {
      const { alice, bob, vault, app, localStorage, stored, calls, flow } = yield* depositing({
        atomic: "supported",
      });
      const other = yield* TestWallet.make({ accounts: [bob] });
      const second = { ...other.wallet, id: "other.wallet" };
      yield* Chain.automine(false);
      void flow.next();
      yield* eventually(() => flow.rows?.[0]?.status === "pending");
      const pending = stored(alice)!;
      yield* closed(app);

      // The user comes back with another wallet, of another account.
      const reloaded = yield* ethect(Wallets.of([second]));
      yield* reloaded.click(Connection.connect(second));
      const again = page(localStorage).useFlow(reloaded, calls(bob), bob);
      yield* eventually(() => again.rows !== undefined);
      // Its plan is made, and what the first account left is left alone.
      assert.strictEqual(again.rows![0]!.step.from, bob);
      assert.notInclude(yield* asked(other), "wallet_getCallsStatus");
      assert.deepStrictEqual(stored(alice), pending);

      // Why the page keeps one pending per account. A wallet that is asked about a batch of
      // another wallet answers that it does not know it. That is no word on the batch, which
      // is still on its way: the wait says so, and does not say the batch was dropped.
      const asking = yield* reloaded.click(reasonOf(Tx.wait(pending)));
      assert.deepStrictEqual(asking, Exit.succeed("unknownBatch"));
      yield* Chain.mine();
      assert.strictEqual(yield* sharesOf(vault, alice), 40n);
    }),
  );

  it.effect("a wallet that does not know the batch: nothing is signed, and it is kept", () =>
    Effect.gen(function* () {
      const { alice, vault, wallet, app, localStorage, stored, calls, flow } = yield* depositing({
        atomic: "supported",
      });
      yield* Chain.automine(false);
      void flow.next();
      yield* eventually(() => flow.rows?.[0]?.status === "pending");
      const pending = stored(alice)!;
      yield* closed(app);

      // The user comes back with the same account in another wallet, which never knew the batch.
      const other = yield* TestWallet.make({ accounts: [alice], atomic: "supported" });
      const second = { ...other.wallet, id: "other.wallet" };
      const reloaded = yield* ethect(Wallets.of([second, wallet.wallet]));
      yield* reloaded.click(Connection.connect(second));
      const again = page(localStorage).useFlow(reloaded, calls(alice), alice);
      // The plan is made at once: this wallet will not know the batch later either.
      yield* eventually(() => again.rows !== undefined);
      assert.deepStrictEqual(again.shown, ["approve + deposit: todo"]);
      assert.deepStrictEqual(stored(alice), pending);

      // A click asks for no signature: the row says what the wallet said, and the batch that
      // may still be mined stays stored.
      yield* again.click;
      assert.deepStrictEqual(again.shown, ["approve + deposit: failed"]);
      const error = again.rows![0]!.error!;
      assert.strictEqual(error._tag, "TxLost");
      assert.include(error.message, "look in the wallet before you sign again");
      assert.notInclude(yield* asked(other), "wallet_sendCalls");
      assert.deepStrictEqual(stored(alice), pending);
      assert.strictEqual(again.button, "approve + deposit");

      // It was still on its way: mined once, and not sent a second time.
      yield* Chain.mine();
      yield* Chain.automine(true);
      assert.strictEqual(yield* sharesOf(vault, alice), 40n);
      yield* again.click;
      assert.notInclude(yield* asked(other), "wallet_sendCalls");

      // With the wallet that took it, the same click settles it first. Then it signs.
      yield* reloaded.click(Connection.connect(wallet.wallet));
      yield* again.click;
      assert.deepStrictEqual(again.shown, ["approve + deposit: done"]);
      assert.isUndefined(stored(alice));
      assert.strictEqual(yield* sharesOf(vault, alice), 80n);
    }),
  );

  it.effect(
    "a wallet that has no batches cannot say either: the retry ends, and so does the row",
    () =>
      Effect.gen(function* () {
        const { alice, vault, app, localStorage, stored, calls, flow } = yield* depositing({
          atomic: "supported",
        });
        yield* Chain.automine(false);
        void flow.next();
        yield* eventually(() => flow.rows?.[0]?.status === "pending");
        yield* closed(app);

        // The same account in a wallet without EIP-5792: it answers -32601 to every such method.
        const other = yield* TestWallet.make({ accounts: [alice], atomic: "unsupported" });
        const second = { ...without5792(other), id: "other.wallet" };
        const reloaded = yield* ethect(Wallets.of([second]));
        yield* reloaded.click(Connection.connect(second));
        const again = page(localStorage).useFlow(reloaded, calls(alice), alice);
        yield* eventually(() => again.rows !== undefined);
        yield* again.click;
        assert.deepStrictEqual(again.shown, ["approve: failed", "deposit: todo"]);
        assert.isTrue(again.lost);
        assert.isDefined(stored(alice));

        // The user looked in the wallet that took it, and it was mined: they go on from there.
        yield* Chain.mine();
        assert.strictEqual(yield* sharesOf(vault, alice), 40n);
        yield* again.startAgain;
        assert.isFalse(again.lost);
        assert.isUndefined(stored(alice));
        assert.strictEqual(again.button, "approve");
      }),
  );

  it.effect("a node that does not answer: asked again, then the row says so and it is kept", () =>
    Effect.gen(function* () {
      const { alice, wallet, app, localStorage, stored, calls, flow } = yield* depositing({
        atomic: "supported",
      });
      yield* Chain.automine(false);
      void flow.next();
      yield* eventually(() => flow.rows?.[0]?.status === "pending");
      const pending = stored(alice)!;
      yield* closed(app);
      // a wallet that can no longer say where a batch stands, for a reason that may pass
      const reloaded = yield* ethect(Wallets.of([failingStatus(wallet)]));
      yield* reloaded.click(Connection.connect(failingStatus(wallet)));
      yield* Chain.mine();
      const again = page(localStorage).useFlow(reloaded, calls(alice), alice);
      yield* Effect.repeat(Effect.andThen(Chain.mine(), Effect.sleep("20 millis")), {
        until: () => again.rows !== undefined,
      });
      // the plan is made, and what is not over is still there: a click waits for it first
      assert.deepStrictEqual(again.shown, ["approve + deposit: todo"]);
      assert.deepStrictEqual(stored(alice), pending);
    }),
  );

  it.effect("a reload while the wallet asks: the id of the batch is known already", () =>
    Effect.gen(function* () {
      const { alice, vault, wallet, app, localStorage, stored, calls, flow } = yield* depositing(
        { atomic: "supported" },
        40n,
        unheard,
      );
      void flow.next();
      // The user says yes, and the page is closed before it hears of it.
      yield* Effect.repeat(sharesOf(vault, alice), { until: (shares) => shares === 40n });
      assert.strictEqual(flow.rows?.[0]?.status, "signing");
      assert.strictEqual(stored(alice)?._tag, "Handle");
      yield* closed(app);

      // Loaded again, the page finds the batch it never got an answer for: it is over.
      const reloaded = yield* ethect(Wallets.of([wallet.wallet]));
      yield* reloaded.click(Connection.connect(wallet.wallet));
      const again = page(localStorage).useFlow(reloaded, calls(alice), alice);
      yield* eventually(() => again.rows !== undefined);
      assert.isUndefined(stored(alice));
      assert.strictEqual(yield* sharesOf(vault, alice), 40n);
    }),
  );

  it.effect("one transaction signed after a reload: its hash is lost, and the nonce moved", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* setup;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const before = yield* Eth.getTransactionCount(alice, "pending");
      assert.isFalse(yield* sentSince(alice, before));
      yield* Tx.submit({ to: bob, value: 1n }).pipe(Effect.provide(Signer.wallet(wallet.provider)));
      assert.isTrue(yield* sentSince(alice, before));
    }),
  );

  it.effect("no wallet is connected: no row, and nothing is asked", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const app = yield* ethect(Wallets.of([wallet.wallet]));
      const none = callsOf(token, vault, 40n, undefined);
      const flow = page(storage()).useFlow(app, none, undefined);
      yield* Effect.sleep("50 millis");
      assert.isUndefined(flow.rows);
      assert.isTrue(flow.busy);
      assert.strictEqual(flow.button, "Connect a wallet, disabled");
      assert.deepStrictEqual(yield* asked(wallet), []);
    }),
  );
});
