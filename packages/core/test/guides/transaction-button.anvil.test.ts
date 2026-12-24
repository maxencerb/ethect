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
import * as Probe from "../fixtures/contracts/Probe.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { CAP, setup } from "../tx/kit.ts";
import { asked, type Ethect, ethect, eventually, last, reasonOf, user } from "./ethect.ts";

// The guide `guides/transaction-button`, run without React: `settled.ts` and the `sign` of
// `flow.tsx` as the page has them, and `useFlow` as what it does to its two states. The wallet
// is a `TestWallet` over the anvil of the harness, and the contracts are the fixtures. One
// more thing differs: a wait the node did not answer is asked again after 50 ms, and not 5 s.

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

// What the page shows for one signature, or for what an earlier visit left.
interface Row {
  readonly id: string;
  readonly step?: Tx.Step; // the calls to sign. None for what an earlier visit left
  readonly sent?: Tx.Pending | undefined; // what to wait for, once there is something
  // "unsure": it may have been sent, and nobody says how it ended
  readonly status: "todo" | "signing" | "pending" | "unsure" | "failed" | "done";
  readonly error?: { readonly _tag: string; readonly message: string } | undefined;
}
type Update = (change: Partial<Row>) => void;

const rowOf = (row: Omit<Row, "id">): Row => ({ id: crypto.randomUUID(), ...row });

// "approve + deposit": the calls name themselves. A raw call has no function: "transfer".
const label = ({ step }: Row) =>
  step?.calls
    .map(({ data }) => (typeof data === "object" ? data.fn.name : "transfer"))
    .join(" + ") ?? "Your earlier transaction";

// Why a wallet does not take calls together, and may take each alone. Any other refusal is shown.
const APART: ReadonlyArray<string> = ["Atomic", "UpgradeRejected", "Gas"];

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
  // None when nothing is stored, or what is no pending.
  const stored = (account: Address.Address | undefined) =>
    Option.getOrUndefined(Tx.fromJson(account && localStorage.getItem(key(account))));

  // Waits for the end of it, and forgets it there. What is not over is kept.
  const settled = (pending: Tx.Pending, calls: Calls) =>
    Tx.wait(pending, { errors: Err.of(calls) }).pipe(
      Effect.retry({
        // the node did not answer: asked again, for a minute
        while: ({ _tag }) => _tag === "RpcError" || _tag === "TransportError",
        schedule: Schedule.spaced("50 millis"),
        times: 12,
      }),
      Effect.tap(forget(pending.from)),
      Effect.tapError((error) => (Tx.isOutcome(error) ? forget(pending.from) : Effect.void)),
    );

  // Several calls go out as a batch. Its id is ours: it is known before the wallet is asked.
  const batchOf = ({ calls, from, chainId }: Tx.Step): Tx.Handle | undefined => {
    if (calls.length < 2) return undefined;
    const id = Hex.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
    return { _tag: "Handle", kind: "eip5792", id, from, chainId };
  };

  // Waits for what was sent. It signs nothing.
  const check = (sent: Tx.Pending, calls: Calls, update: Update) =>
    Effect.gen(function* () {
      update({ status: "pending", sent });
      yield* settled(sent, calls);
      update({ status: "done", error: undefined });
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => update({ status: Tx.isOutcome(error) ? "failed" : "unsure", error })),
      ),
    );

  // Asks for one signature, then waits for its block.
  const sign = (step: Tx.Step, update: Update) =>
    Effect.gen(function* () {
      const batch = batchOf(step);
      update({ status: "signing", sent: batch, error: undefined });
      if (batch) yield* keep(batch); // for a reload while the wallet asks
      const sent = yield* Tx.submit(step, batch && { id: batch.id });
      yield* keep(sent); // for a reload while it is on its way
      yield* check(sent, step.calls, update);
    }).pipe(
      // the wallet did not say whether it sent it
      Effect.catchTag("TxLost", (error) => Effect.sync(() => update({ status: "unsure", error }))),
      // anything else: nothing was sent
      Effect.catch((error) =>
        Effect.andThen(
          forget(step.from),
          Effect.sync(() => update({ status: "failed", error })),
        ),
      ),
    );

  // Whether a row asks nothing more. An earlier transaction that failed is over: it is not redone.
  const isOver = ({ step, status }: Row) => status === "done" || (!step && status === "failed");

  /**
   * `useFlow`, without React. Its two states are two variables, and its effect is run when
   * the component mounts and each time one of its dependencies changes: `calls` and `account`,
   * through `render`.
   */
  const useFlow = (
    { run, fork, runtime }: Ethect,
    calls: Calls,
    account: Address.Address | undefined,
  ) => {
    let rows: ReadonlyArray<Row> | undefined;
    let problem: string | undefined; // why there is nothing to sign
    const setProblem = (next: string | undefined) => {
      problem = next;
    };
    /** Every list of rows the component rendered, as it shows them. */
    const seen: Array<string> = [];
    const shown = () => rows?.map((row) => `${label(row)}: ${row.status}`);
    type Rows = ReadonlyArray<Row> | undefined;
    const setRows = (next: Rows | ((rows: Rows) => Rows)) => {
      rows = typeof next === "function" ? next(rows) : next;
      if (rows !== undefined) seen.push(shown()!.join(", "));
    };
    const updating =
      ({ id }: Row): Update =>
      (change) =>
        setRows((rows) => rows?.map((row) => (row.id === id ? { ...row, ...change } : row)));

    // One row on a wallet that batches, one per call otherwise. Planned again for another account.
    let cleanup = () => {};
    const effect = () => {
      cleanup();
      setRows(undefined);
      setProblem(undefined);
      const planned = Effect.gen(function* () {
        const left = stored(account);
        if (left) {
          // what an earlier visit sent: how it ended is shown first, and the user decides
          const row = rowOf({ status: "pending" });
          setRows([row]);
          yield* check(left, [], updating(row));
        }
        const steps = yield* Tx.plan(calls);
        const todo = steps.map((step) => rowOf({ step, status: "todo" }));
        setRows((rows) => [...(rows ?? []), ...todo]);
      }).pipe(
        // no contract at the first address: said before anyone clicks
        Effect.catchTag("TxNoContract", (error) =>
          Effect.sync(() => {
            setProblem(error.message);
            setRows((rows) => rows ?? []);
          }),
        ),
        Effect.ignore, // no wallet is connected: nothing to sign
      );
      const fiber = fork(planned);
      cleanup = () => void runtime.runFork(Fiber.interrupt(fiber));
    };
    effect();

    /** What a render reads of the rows. */
    const rendered = () => {
      const row = rows?.find((row) => !isOver(row)); // the one the buttons are for
      const unsure = row?.status === "unsure";
      const busy = !rows || row?.status === "signing" || row?.status === "pending";
      const over = problem ? "Cannot deposit" : "Done";
      const text = !row ? over : unsure ? "Check again" : label(row);
      const disabled = busy || !row || (unsure && !row.sent);
      return { row, unsure, busy, text, disabled };
    };

    // The wallet will not take the calls as one after all: one row per call, in the place of theirs.
    const split = (id: string, step: Tx.Step) => {
      const each = step.calls.map((call) =>
        rowOf({ step: { ...step, calls: [call], atomic: true }, status: "todo" }),
      );
      setRows((rows) => rows?.flatMap((row) => (row.id === id ? each : [row])));
    };

    // One click waits for what was sent, or signs. Never both.
    const next = () => {
      const { row } = rendered();
      const { step, sent, status } = row!;
      const update = updating(row!);
      if (status === "unsure") return run(check(sent!, step?.calls ?? [], update));
      return run(
        sign(step!, (change) => {
          const { error } = change;
          const apart = error instanceof Tx.Unsupported && APART.includes(error.reason._tag);
          if (apart && step!.calls.length > 1) split(row!.id, step!);
          else update(change);
        }),
      );
    };

    // Nobody says how it ended. The user looked in their wallet, and does.
    const startAgain = () => {
      const { row } = rendered();
      const forgotten = run(forget(account!));
      const again = row!.step ? [rowOf({ step: row!.step, status: "todo" })] : [];
      setRows((rows) => rows?.flatMap((one) => (one.id === row!.id ? again : [one])));
      return forgotten;
    };
    const wentThrough = () => {
      const { row } = rendered();
      const forgotten = run(forget(account!));
      updating(row!)({ status: "done", error: undefined });
      return forgotten;
    };

    return {
      seen,
      next,
      startAgain: Effect.promise(() => startAgain()),
      wentThrough: Effect.promise(() => wentThrough()),
      /** Whether the two buttons of the user who looked in their wallet are shown. */
      get unsure() {
        return rendered().unsure;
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
      /** What the page says under the button, when there is nothing to sign. */
      get problem() {
        return problem;
      },
      get busy() {
        return rendered().busy;
      },
      /** The rows, as the list of the component shows them. */
      get shown() {
        return shown();
      },
      /** What the button of the component shows: its text, and whether it can be clicked. */
      get button() {
        if (!account) return "Connect a wallet, disabled";
        if (rows === undefined) return "…, disabled";
        const { text, disabled } = rendered();
        return disabled ? `${text}, disabled` : text;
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

/** It says what it can do and then answers this code to every batch. */
const refusingWith = (code: number) => (wallet: TestWallet.TestWallet) =>
  answering(wallet, ({ method }) =>
    method === "wallet_sendCalls" ? refuses(code, method) : undefined,
  );

const refusingBatches = refusingWith(5760);

/** It knows nothing of EIP-5792. */
const without5792 = (wallet: TestWallet.TestWallet) =>
  answering(wallet, ({ method }) =>
    /Capabilities|Calls/.test(method) ? refuses(-32601, method) : undefined,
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

/** The row an earlier visit left, and those of the plan made after it: it asks the node once. */
const planned = (rows: ReadonlyArray<Row> | undefined) => rows !== undefined && rows.length > 1;

/** What the wallet was asked since the connection. */
const since = (wallet: TestWallet.TestWallet) =>
  Effect.map(asked(wallet), (methods) => methods.slice(2));

anvil("guide: a button with steps", (it) => {
  it.effect("a wallet that batches: one row, one click", () =>
    Effect.gen(function* () {
      const asking = user();
      const { alice, vault, wallet, stored, flow } = yield* depositing({
        atomic: "supported",
        permitted: false,
        approve: asking.approve,
      });
      assert.deepStrictEqual(flow.shown, ["approve + deposit: todo"]);
      assert.strictEqual(flow.button, "approve + deposit");
      assert.isTrue(flow.rows![0]!.step?.atomic);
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

  it.effect("no contract at the first address: the page says so, and nobody clicked", () =>
    Effect.gen(function* () {
      const { alice, vault, wallet, flow } = yield* depositing({ atomic: "supported" });
      const nowhere = `0x${"9b".repeat(20)}` as Address.Address;
      flow.render(callsOf(nowhere, vault, 40n, alice), alice);
      yield* eventually(() => flow.problem !== undefined);
      assert.include(flow.problem, `There is no contract at ${nowhere} on chain 31337`);
      assert.deepStrictEqual([flow.shown, flow.button], [[], "Cannot deposit, disabled"]);
      assert.notInclude(yield* since(wallet), "wallet_sendCalls");
      // the right address: the button works again
      flow.render(callsOf(vault, vault, 40n, alice), alice);
      yield* eventually(() => flow.rows !== undefined);
      assert.deepStrictEqual([flow.problem, flow.button], [undefined, "approve + deposit"]);
    }),
  );

  it.effect("a wallet that does not: one row per call, one click each", () =>
    Effect.gen(function* () {
      const asking = user();
      const { alice, vault, wallet, flow } = yield* depositing({
        atomic: "unsupported",
        permitted: false,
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

  it.effect("a declined upgrade: one row per call in the place of the batch", () =>
    Effect.gen(function* () {
      const declining = user("upgrade");
      const { alice, vault, flow } = yield* depositing({
        atomic: "ready",
        permitted: false,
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

  it.effect("a wallet that says it batches and refuses the batch: one row per call as well", () =>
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

  it.effect(
    "a batch refused after a row that is done: that one stays done, and goes out once",
    () =>
      Effect.gen(function* () {
        const { alice, vault, flow, calls, wallet } = yield* depositing({}, 40n, refusingBatches);
        flow.render([{ data: Probe.creation }, ...calls(alice)], alice);
        yield* eventually(() => flow.rows !== undefined);
        assert.deepStrictEqual(flow.shown, ["transfer: todo", "approve + deposit: todo"]);
        yield* flow.click;
        yield* flow.click;
        assert.deepStrictEqual(flow.shown, ["transfer: done", "approve: todo", "deposit: todo"]);
        yield* flow.click;
        yield* flow.click;
        assert.strictEqual(flow.button, "Done, disabled");
        assert.strictEqual(yield* sharesOf(vault, alice), 40n);
        const sent = (yield* asked(wallet)).filter((method) => method === "eth_sendTransaction");
        assert.lengthOf(sent, 3);
      }),
  );

  it.effect("a wallet that lacks what is asked: the refusal is shown, and nothing goes out", () =>
    Effect.gen(function* () {
      // 5700: a capability, which it would lack for each call alone too
      const { flow, wallet } = yield* depositing({}, 40n, refusingWith(5700));
      yield* flow.click;
      assert.deepStrictEqual(flow.shown, ["approve + deposit: failed"]);
      assert.include(flow.rows?.[0]?.error?.message, "lacks a capability");
      assert.notInclude(yield* asked(wallet), "eth_sendTransaction");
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

  it.effect("a call that reverts in a batch: the reason is the error of the call", () =>
    Effect.gen(function* () {
      const { alice, vault, token, flow } = yield* depositing({}, CAP + 1n);
      yield* flow.click;
      assert.deepStrictEqual(flow.shown, ["approve + deposit: failed"]);
      const error = flow.rows![0]!.error!;
      assert.strictEqual(error._tag, "TxReverted");
      // What the code of the wallet reverted with, which is the error as the vault gave it.
      assert.include(
        error.message,
        `ERC4626ExceededMaxDeposit(receiver: ${alice}, assets: 101, max: 100)`,
      );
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
        assert.strictEqual(flow.rows![0]!.step?.from, bob);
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
      assert.deepStrictEqual(again.shown, ["Your earlier transaction: pending"]);
      assert.strictEqual(again.button, "Your earlier transaction, disabled");
      assert.isDefined(stored(alice));
      // In a block: the node says so, and the wallet is asked nothing about it.
      const before = yield* asked(wallet);
      yield* Chain.mine();
      yield* eventually(() => stored(alice) === undefined);
      assert.notInclude((yield* asked(wallet)).slice(before.length), "wallet_getCallsStatus");
      yield* eventually(() => planned(again.rows));
      assert.deepStrictEqual(again.shown, [
        "Your earlier transaction: done",
        "approve: todo",
        "deposit: todo",
      ]);
      assert.strictEqual(again.button, "approve");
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
      yield* eventually(() => planned(again.rows));
      // the user is told, and decides whether to deposit once more
      assert.deepStrictEqual(again.shown, [
        "Your earlier transaction: done",
        "approve + deposit: todo",
      ]);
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
      assert.strictEqual(again.button, "Your earlier transaction, disabled");
      assert.isDefined(stored(alice));
      // The wallet is there: asked again at the next block, it answers, and the plan follows
      // by itself.
      yield* reloaded.click(Connection.connect(wallet.wallet));
      yield* Chain.mine();
      yield* eventually(() => stored(alice) === undefined);
      yield* eventually(() => planned(again.rows));
      assert.deepStrictEqual(again.shown, [
        "Your earlier transaction: done",
        "approve + deposit: todo",
      ]);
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
      yield* eventually(() => planned(again.rows));
      assert.isUndefined(stored(alice));
      assert.deepStrictEqual(again.shown, [
        "Your earlier transaction: failed",
        "approve: todo",
        "deposit: todo",
      ]);
      assert.strictEqual(again.rows![0]!.error?._tag, "TxReverted");
      assert.strictEqual(again.button, "approve");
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
      assert.strictEqual(again.rows![0]!.step?.from, bob);
      assert.notInclude(yield* asked(other), "wallet_getCallsStatus");
      assert.deepStrictEqual(stored(alice), pending);

      // Why the page keeps one pending per account. A wallet that is asked about a batch of
      // another wallet answers that it does not know it. That is no word on the batch, which
      // is still on its way: the wait says so, and does not say the batch was dropped.
      const asking = yield* reloaded.click(reasonOf(Tx.wait(pending)));
      assert.deepStrictEqual(asking, Exit.succeed("UnknownBatch"));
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
      // Said at once: this wallet will not know the batch later either.
      yield* eventually(() => planned(again.rows));
      const shown = ["Your earlier transaction: unsure", "approve + deposit: todo"];
      assert.deepStrictEqual(again.shown, shown);
      const error = again.rows![0]!.error!;
      assert.strictEqual(error._tag, "TxLost");
      assert.include(error.message, "look in the wallet before you sign again");
      assert.isTrue(again.unsure);

      // A click asks for no signature, and the batch that may still be mined stays stored.
      assert.strictEqual(again.button, "Check again");
      yield* again.click;
      assert.deepStrictEqual(again.shown, shown);
      assert.deepStrictEqual(stored(alice), pending);

      // It was still on its way: mined once, and not sent a second time.
      yield* Chain.mine();
      yield* Chain.automine(true);
      yield* again.click;
      assert.notInclude(yield* asked(other), "wallet_sendCalls");

      // With the wallet that took it, the same click says how it ended. It signs nothing.
      yield* reloaded.click(Connection.connect(wallet.wallet));
      yield* again.click;
      assert.deepStrictEqual(again.shown, [
        "Your earlier transaction: done",
        "approve + deposit: todo",
      ]);
      assert.isUndefined(stored(alice));
      assert.strictEqual(yield* sharesOf(vault, alice), 40n);
    }),
  );

  /** The number of batches a wallet was asked to sign. */
  const batches = (wallet: TestWallet.TestWallet) =>
    Effect.map(
      asked(wallet),
      (methods) => methods.filter((one) => one === "wallet_sendCalls").length,
    );

  it.effect("nobody says how it ended, then the wallet does: one deposit, and one signature", () =>
    Effect.gen(function* () {
      let known = false;
      // it gives up on a batch it has just sent, as wallets do after a while
      const givingUp = (wallet: TestWallet.TestWallet) =>
        answering(wallet, ({ method }) =>
          method === "wallet_getCallsStatus" && !known
            ? Promise.resolve({ version: "2.0.0", id: "0x01", chainId: "0x7a69", status: 400 })
            : undefined,
        );
      const { alice, vault, wallet, stored, flow } = yield* depositing({}, 40n, givingUp);
      yield* Chain.automine(false);
      yield* flow.click;
      assert.deepStrictEqual(flow.shown, ["approve + deposit: unsure"]);
      assert.isDefined(stored(alice));
      yield* Chain.mine();
      known = true;
      yield* flow.click;
      assert.deepStrictEqual(flow.shown, ["approve + deposit: done"]);
      assert.isUndefined(stored(alice));
      assert.strictEqual(yield* sharesOf(vault, alice), 40n);
      assert.strictEqual(yield* batches(wallet), 1);
    }),
  );

  it.effect.each([500, 600])(
    "the wallet answers %s and names a success: no click signs a second deposit",
    (status) =>
      Effect.gen(function* () {
        const wrong = (wallet: TestWallet.TestWallet) =>
          answering(wallet, (args) =>
            args.method === "wallet_getCallsStatus"
              ? wallet.provider.request(args).then((said) => {
                  // the batch is on its way until its block is there
                  const { receipts } = said as { readonly receipts?: ReadonlyArray<unknown> };
                  return receipts?.length ? { ...(said as object), status } : said;
                })
              : undefined,
          );
        const { alice, vault, wallet, stored, flow } = yield* depositing({}, 40n, wrong);
        yield* flow.click;
        assert.deepStrictEqual(flow.shown, ["approve + deposit: unsure"]);
        assert.include(flow.rows![0]!.error!.message, "it says that the calls reverted");
        assert.isDefined(stored(alice));
        // it waits again, and signs nothing
        assert.strictEqual(flow.button, "Check again");
        yield* flow.click;
        assert.strictEqual(yield* batches(wallet), 1);
        assert.strictEqual(yield* sharesOf(vault, alice), 40n);
        // the user finds it in their wallet
        yield* flow.wentThrough;
        assert.deepStrictEqual(flow.shown, ["approve + deposit: done"]);
        assert.isUndefined(stored(alice));
      }),
  );

  it.effect("the wallet sent it and then failed: no click signs until the user says so", () =>
    Effect.gen(function* () {
      const failing = (wallet: TestWallet.TestWallet) =>
        answering(wallet, (args) =>
          args.method === "eth_sendTransaction"
            ? wallet.provider.request(args).then(() => refuses(-32603, args.method))
            : undefined,
        );
      const { alice, vault, usdc, stored, flow } = yield* depositing(
        { atomic: "unsupported" },
        40n,
        failing,
      );
      yield* flow.click;
      assert.deepStrictEqual(flow.shown, ["approve: unsure", "deposit: todo"]);
      assert.strictEqual(flow.rows![0]!.error?._tag, "TxLost");
      // it was sent, and there is no hash to ask about: nobody waited for its block
      yield* Effect.repeat(Erc20(usdc).allowance(alice, vault), {
        until: (allowed) => allowed === 40n,
        schedule: Schedule.spaced("10 millis"),
      });
      assert.isUndefined(stored(alice));
      assert.isTrue(flow.unsure);
      assert.strictEqual(flow.button, "Check again, disabled");
      // the user found it in their wallet
      yield* flow.wentThrough;
      assert.deepStrictEqual(flow.shown, ["approve: done", "deposit: todo"]);
      assert.strictEqual(flow.button, "deposit");
      // and did not find the next one: what is done stays done
      yield* flow.click;
      assert.deepStrictEqual(flow.shown, ["approve: done", "deposit: unsure"]);
      yield* flow.startAgain;
      assert.deepStrictEqual(flow.shown, ["approve: done", "deposit: todo"]);
      assert.isFalse(flow.unsure);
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
        yield* eventually(() => planned(again.rows));
        yield* again.click;
        const left = "Your earlier transaction";
        assert.deepStrictEqual(again.shown, [`${left}: unsure`, "approve: todo", "deposit: todo"]);
        assert.isTrue(again.unsure);
        assert.isDefined(stored(alice));

        // The user looked in the wallet that took it, and it was mined: they go on from there.
        yield* Chain.mine();
        assert.strictEqual(yield* sharesOf(vault, alice), 40n);
        yield* again.wentThrough;
        assert.deepStrictEqual(again.shown, [`${left}: done`, "approve: todo", "deposit: todo"]);
        assert.isFalse(again.unsure);
        assert.isUndefined(stored(alice));
        assert.strictEqual(again.button, "approve");
      }),
  );

  it.effect("a node that does not answer: asked again, then the row says so and it is kept", () =>
    Effect.gen(function* () {
      const { alice, vault, stored, app, wallet, localStorage, calls, flow } = yield* depositing({
        atomic: "unsupported",
      });
      yield* flow.click;
      yield* Chain.automine(false);
      void flow.next();
      yield* eventually(() => flow.rows?.[1]?.status === "pending");
      const pending = stored(alice)!;
      yield* closed(app);
      yield* Chain.mine();
      // the node is away for longer than the page asks it
      let away = true;
      const reloaded = yield* ethect(Wallets.of([wallet.wallet]), {
        away: (method) => away && method === "eth_getTransactionReceipt",
      });
      yield* reloaded.click(Connection.connect(wallet.wallet));
      const again = page(localStorage).useFlow(reloaded, calls(alice), alice);
      yield* eventually(() => !again.busy);
      assert.strictEqual(again.shown?.[0], "Your earlier transaction: unsure");
      assert.deepStrictEqual(stored(alice), pending);
      assert.isTrue(again.unsure);
      // it is back: the click waits, and signs nothing
      away = false;
      yield* again.click;
      assert.strictEqual(again.shown?.[0], "Your earlier transaction: done");
      assert.strictEqual(yield* sharesOf(vault, alice), 40n);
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
      yield* eventually(() => !again.busy);
      assert.strictEqual(again.shown?.[0], "Your earlier transaction: done");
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
