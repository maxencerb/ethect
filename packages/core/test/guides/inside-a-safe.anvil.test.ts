import { assert } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer, Option, Result, Schedule, Stream } from "effect";
import {
  Address,
  type Call,
  Connection,
  Erc20,
  Signature,
  Signer,
  Tx,
  Wallets,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Safe, SafeApp, SafeQueue } from "../../src/safe.ts";
import { TestSafe, TestWallet } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { sendNow } from "../tx/kit.ts";
import { type Ethect, ethect, eventually, last } from "./ethect.ts";

// The guide `guides/inside-a-safe`, run without React and without a browser: the layers of its
// `ethect.tsx`, its `payments.ts`, its `Payroll.tsx` and its `sign-in.ts`, as the page has them. The
// page around is a `TestSafe` over the anvil of the harness, and Safe's service is its `queue`.
//
// One thing differs: what the page asks every minute, or every 5 seconds, is asked every 10 ms.

type Calls = ReadonlyArray<Call.Call<unknown, unknown>>;

const location = { origin: "https://payroll.example" };
const app = { name: "Payroll", url: `${location.origin}/safe/` };

// --- `payments.ts` ---------------------------------------------------------------------------

const EACH = "10 millis";

const isOurs = ({ origin }: Safe.Transaction) =>
  URL.parse(origin?.url ?? "")?.origin === location.origin;

const waiting = (safe: Address.Address) =>
  Safe.waiting(safe).pipe(
    Effect.map((transactions) => transactions.filter(isOurs)),
    Effect.result,
    (asked) => Stream.fromEffectSchedule(asked, Schedule.spaced(EACH)),
    Stream.takeUntil(Result.isSuccess),
  );

const followed = (transaction: Safe.Transaction) =>
  sentences(Safe.changes(transaction, { interval: EACH }));

const submitted = (pending: Tx.Pending) => sentences(SafeApp.changes(pending, { interval: EACH }));

const sentences = <E extends { readonly message: string }, R>(
  changes: Stream.Stream<Safe.Status | Safe.Missing, E, R>,
) =>
  changes.pipe(
    Stream.map(sentence),
    Stream.catch(({ message }) => Stream.make(message)),
  );

const sentence = (status: Safe.Status | Safe.Missing): string => {
  switch (status._tag) {
    case "Confirming": {
      const { confirmedBy, notYet, required } = status;
      const owners = notYet.map((owner) => Address.checksum(owner)).join(", ");
      const missing = required - confirmedBy.length;
      return `${confirmedBy.length} of ${required} signed. ${missing} more needed, from: ${owners}`;
    }
    case "Confirmed":
      return "Signed. An owner has to execute it";
    case "NonceUsed":
      return "The Safe did something: looking whether it was this";
    case "Executed":
      return "Paid";
    case "Failed":
      return "The payment reverted, and nobody was paid";
    case "Replaced":
      return "The owners did something else instead";
    case "Missing":
      return "The owners were not asked for this payment";
  }
};

// --- the page, loaded ------------------------------------------------------------------------

/** What is around the app: Safe{Wallet}, and the service that keeps what its owners are asked. */
type Around = Layer.Layer<SafeApp.SafeApp | SafeQueue.SafeQueue>;

const around = (page: TestSafe.TestSafe, queue = page.queue): Around =>
  Layer.merge(page.layer, queue);

const connected = (renders: ReadonlyArray<Connection.State>) =>
  eventually(() => last(renders).status === "connected");

/** The app, with this page around it, once it has run the last line of its `ethect.tsx`. */
const opened = (page: Around, browser: Layer.Layer<Wallets.Wallets> = Wallets.of([])) =>
  Effect.gen(function* () {
    const app = yield* ethect(Wallets.all(SafeApp.wallets, browser).pipe(Layer.provideMerge(page)));
    app.fork(Connection.reconnect);
    return { app, connection: app.useConnection({ status: "disconnected" }) };
  });

/** The same, once the Safe is connected. */
const loaded = (page: Around) =>
  Effect.tap(opened(page), ({ connection }) => connected(connection.renders));

type App = Ethect<SafeApp.SafeApp | SafeQueue.SafeQueue>;

/** `Payroll`, mounted. */
const payroll = (app: App, props: { readonly safe: Address.Address; readonly calls: Calls }) => {
  const { renders } = app.useStream(waiting(props.safe), undefined);
  let mine: Tx.Pending | undefined;
  let paying = false;
  let error = "";
  return {
    /** What it renders. */
    view: () => {
      const asked = last(renders);
      if (mine !== undefined) return { mine };
      if (asked === undefined) return "Asking the Safe…";
      if (Result.isSuccess(asked) && asked.success.length > 0) return { waiting: asked.success };
      return { paying, error, unknown: Result.isFailure(asked) ? asked.failure.message : "" };
    },
    /** A click on the button. */
    pay: Effect.gen(function* () {
      paying = true;
      error = "";
      yield* app.click(
        Effect.match(Tx.submit(props.calls), {
          onSuccess: (pending) => void (mine = pending),
          onFailure: ({ message }) => void (error = message),
        }),
      );
      paying = false;
    }),
    /** `Progress`, of what was submitted here, or of one that waits. */
    show: (sentences: ReturnType<typeof submitted> | ReturnType<typeof followed>) =>
      app.useStream(sentences, "…").renders,
  };
};

type View = ReturnType<ReturnType<typeof payroll>["view"]>;
const button = { paying: false, error: "", unknown: "" };

/** The payments it shows, once it has asked. */
const shown = Effect.fnUntraced(function* (component: { readonly view: () => View }) {
  yield* eventually(() => component.view() !== "Asking the Safe…");
  const view = component.view();
  return typeof view === "object" && "waiting" in view ? view.waiting! : [];
});

const [bob, carol, dave] = [
  "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
  "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
].map((address) => Address.makeUnsafe(address)) as [
  Address.Address,
  Address.Address,
  Address.Address,
];

/** A Safe of alice, bob and carol with some USDC, where two sign. */
const team = Effect.gen(function* () {
  const [alice] = (yield* Eth.accounts()) as [Address.Address];
  const usdc = yield* deploy(TokenCode);
  const page = yield* TestSafe.make({ owners: [alice, bob, carol], threshold: 2, app });
  yield* sendNow(alice, { to: usdc, data: Token.mint(page.address, 1_000n) });
  const calls = [Erc20(usdc).transfer(carol, 100n), Erc20(usdc).transfer(dave, 200n)];
  return { page, usdc, props: { safe: page.address, calls } };
});

anvil("guides/inside-a-safe", (it) => {
  it.effect("shows what waits to the next owner, in their own browser", () =>
    Effect.gen(function* () {
      const { page, usdc, props } = yield* team;

      // alice pays, sees who has to sign, and closes the page
      yield* Effect.gen(function* () {
        const { app, connection } = yield* loaded(around(page));
        assert.deepStrictEqual(last(connection.renders), {
          status: "connected",
          wallet: "safe",
          accounts: [page.address],
          chainId: 31337,
          host: true,
        });
        const component = payroll(app, props);
        assert.deepStrictEqual(yield* shown(component), []);
        assert.deepStrictEqual(component.view(), button);
        yield* component.pay;
        const view = component.view();
        assert.property(view, "mine");
        const renders = component.show(submitted((view as { mine: Tx.Pending }).mine));
        const owners = [bob, carol].map((owner) => Address.checksum(owner)).join(", ");
        yield* eventually(() => last(renders) === `1 of 2 signed. 1 more needed, from: ${owners}`);
      }).pipe(Effect.scoped);

      // the next day, bob opens the app
      const bobs = page.as(bob);
      const { app } = yield* loaded(around(bobs));
      const component = payroll(app, props);
      const [payment, ...others] = yield* shown(component);
      assert.deepStrictEqual(others, []);
      assert.strictEqual(payment!.calls.length, 2);
      const renders = component.show(followed(payment!));
      yield* eventually(() => last(renders).startsWith("1 of 2 signed"));
      yield* page.confirm(payment!.safeTxHash, bob);
      yield* eventually(() => last(renders) === "Signed. An owner has to execute it");
      yield* page.execute(payment!.safeTxHash);
      yield* eventually(() => last(renders) === "Paid");
      assert.strictEqual(yield* Erc20(usdc).balanceOf(carol), 100n);
      assert.strictEqual(yield* Erc20(usdc).balanceOf(dave), 200n);

      // it is over: the next visit has the button again
      const next = payroll((yield* loaded(around(bobs))).app, props);
      assert.deepStrictEqual(yield* shown(next), []);
      assert.deepStrictEqual(next.view(), button);
    }),
  );

  it.effect("shows what this app asked for, and no other", () =>
    Effect.gen(function* () {
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      const asked = Effect.fnUntraced(function* (of: SafeQueue.Origin) {
        const page = yield* TestSafe.make({ owners: [alice, bob], threshold: 2, app: of });
        const { app } = yield* loaded(around(page));
        const component = payroll(app, { safe: page.address, calls: [{ to: bob }] });
        yield* component.pay;
        const again = payroll(app, { safe: page.address, calls: [{ to: bob }] });
        return (yield* shown(again)).length;
      });
      assert.strictEqual(yield* asked(app), 1);
      assert.strictEqual(yield* asked({ name: "Payroll" }), 0);
      assert.strictEqual(yield* asked({ name: "Payroll", url: "none" }), 0);
      assert.strictEqual(yield* asked({ name: "P", url: `${location.origin}.other.example` }), 0);
    }),
  );

  it.effect("says that the owners did something else", () =>
    Effect.gen(function* () {
      const { page, props } = yield* team;
      const { app } = yield* loaded(around(page));
      const component = payroll(app, props);
      yield* component.pay;
      const [payment] = yield* shown(payroll(app, props));
      const { mine } = component.view() as { readonly mine: Tx.Pending };
      const here = component.show(submitted(mine));
      const there = component.show(followed(payment!));
      yield* page.reject(payment!.safeTxHash);
      yield* eventually(() => last(here) === "The owners did something else instead");
      // the node says it alone: once no reorg can bring the payment back
      yield* Anvil.mine(10);
      yield* eventually(() => last(there) === "The owners did something else instead");
    }),
  );

  it.effect("says why a payment was not made, and has the button again", () =>
    Effect.gen(function* () {
      const { page, props } = yield* team;
      const { app } = yield* loaded(around(page));
      const component = payroll(app, props);
      yield* shown(component);
      yield* page.leaveNext;
      const paying = yield* Effect.forkChild(component.pay, { startImmediately: true });
      assert.deepStrictEqual(component.view(), { ...button, paying: true });
      yield* page.close;
      yield* Fiber.join(paying);
      const view = component.view();
      assert.deepInclude(view, { paying: false });
      assert.include((view as typeof button).error, "The user refused");
    }),
  );

  it.effect("says that the queue is away, pays all the same, and finds it when it is back", () =>
    Effect.gen(function* () {
      const { page, props } = yield* team;
      let isAway = true;
      const away = new SafeQueue.Error({ reason: { _tag: "Unavailable" }, message: "No answer" });
      const queue = Layer.effect(SafeQueue.SafeQueue)(
        Effect.map(SafeQueue.SafeQueue, (queue) => ({
          ...queue,
          waiting: (of) => Effect.suspend(() => (isAway ? Effect.fail(away) : queue.waiting(of))),
        })),
      ).pipe(Layer.provide(page.queue));
      const { app } = yield* loaded(around(page, queue));
      const component = payroll(app, props);
      assert.deepStrictEqual(yield* shown(component), []);
      assert.deepStrictEqual(component.view(), { ...button, unknown: "No answer" });
      yield* component.pay;
      // Safe{Wallet} says where it stands
      const { mine } = component.view() as { readonly mine: Tx.Pending };
      const renders = component.show(submitted(mine));
      yield* eventually(() => last(renders).startsWith("1 of 2 signed"));
      // another owner has the page open since before
      const other = payroll(app, props);
      yield* eventually(() => typeof other.view() === "object");
      isAway = false;
      yield* eventually(() => "waiting" in (other.view() as object));
    }),
  );

  it.effect("is the same app in a tab of its own", () =>
    Effect.gen(function* () {
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      // a test runs in no frame: this is `SafeApp.layer()` in a tab
      const { app, connection } = yield* opened(
        Layer.merge(SafeApp.layer(), SafeQueue.memory),
        Wallets.of([wallet.wallet]),
      );
      const wallets = app.useWallets();
      yield* eventually(() => last(wallets.renders).length > 0);
      assert.deepStrictEqual(
        last(wallets.renders).map(({ id }) => id),
        [wallet.wallet.id],
      );
      yield* app.click(Connection.connect(wallet.wallet));
      yield* connected(connection.renders);
      assert.isTrue(Exit.isSuccess(yield* app.click(Tx.send({ to: bob, value: 1n }))));
    }),
  );

  it.effect("signs in, and finds the signature the owners finished later", () =>
    Effect.gen(function* () {
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      const message = "Sign in to Example";
      // `sign-in.ts`
      const signIn = (message: string) =>
        Effect.gen(function* () {
          const earlier = yield* SafeApp.signedMessage(message).pipe(
            Effect.orElseSucceed(() => Option.none()),
          );
          if (Option.isSome(earlier)) return earlier.value;
          return yield* Signer.signMessage(message).pipe(Effect.timeout("10 minutes"));
        });

      const page = yield* TestSafe.make({ owners: [alice, bob], threshold: 2 });
      // alice signs, and closes the page before bob has
      const [asked] = yield* Effect.gen(function* () {
        const { app } = yield* loaded(around(page));
        app.fork(Signer.signMessage(message));
        return yield* page.messages.pipe(
          Effect.repeat({
            until: (messages) => messages.length > 0,
            schedule: Schedule.spaced("5 millis"),
          }),
        );
      }).pipe(Effect.scoped);
      yield* page.confirm(asked!.id, bob);

      const { app } = yield* loaded(around(page));
      yield* page.refuseNext; // a prompt would fail
      const found = yield* app.click(signIn(message));
      const signature = Exit.isSuccess(found) ? found.value : "0x";
      assert.isTrue(yield* Signature.verifyMessage({ address: page.address, message, signature }));
    }),
  );
});
