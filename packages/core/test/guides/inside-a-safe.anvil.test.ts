import { assert } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer, Option, Result, Schedule, Stream } from "effect";
import {
  Address,
  type Call,
  Connection,
  Erc20,
  Err,
  Signature,
  Signer,
  Tx,
  Wallets,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { type Safe, SafeApp } from "../../src/safe.ts";
import { TestSafe, TestWallet } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { sendNow } from "../tx/kit.ts";
import { type Ethect, ethect, eventually, last } from "./ethect.ts";

// The guide `guides/inside-a-safe`, run without React and without a browser: the two layers of its
// `ethect.tsx`, its `pending.ts`, its `Payroll.tsx` and its `sign-in.ts`, as the page has them. The
// page around is a `TestSafe` over the anvil of the harness, and `localStorage` is a map.
//
// Two things differ: `SafeApp.changes` asks every 10 ms, so that a test does not wait 5 seconds for
// each owner, and `settled` is `Tx.wait`: what it adds is tested with the guide it comes from.

type Calls = ReadonlyArray<Call.Call<unknown, unknown>>;

const storage = () => {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
};
type Storage = ReturnType<typeof storage>;

// --- `pending.ts` ----------------------------------------------------------------------------

const key = (account: Address.Address) => `pending:${account}`;

const pendings = (localStorage: Storage) => {
  const settled = (pending: Tx.Pending) =>
    Tx.wait(pending, { errors: Err.of([]) }).pipe(Effect.tap(forget(pending.from)));

  const stored = (safe: Address.Address) =>
    Tx.fromJson(Result.getOrNull(Result.try(() => localStorage.getItem(key(safe)))));

  const keep = (pending: Tx.Pending) =>
    Effect.ignore(Effect.try(() => localStorage.setItem(key(pending.from), Tx.toJson(pending))));

  const forget = (safe: Address.Address) =>
    Effect.ignore(Effect.try(() => localStorage.removeItem(key(safe))));

  const submit = (calls: Calls) => Effect.tap(Tx.submit(calls), keep);

  const sentence = (status: Safe.Status): string => {
    switch (status._tag) {
      case "Confirming": {
        const { confirmedBy, notYet, required } = status;
        const owners = notYet.map((owner) => Address.checksum(owner)).join(", ");
        const missing = required - confirmedBy.length;
        return `${confirmedBy.length} of ${required} signed. ${missing} more needed, from: ${owners}`;
      }
      case "Confirmed":
        return "Signed. An owner has to execute it";
      case "Executed":
        return "Paid";
      case "Failed":
        return "The payment reverted, and nobody was paid";
      case "Replaced":
        return "The owners did something else instead";
    }
  };

  const progress = (pending: Tx.Pending) =>
    SafeApp.changes(pending, { interval: "10 millis" }).pipe(
      Stream.map(sentence),
      Stream.onEnd(forget(pending.from)),
      Stream.catch(({ message, reason }) =>
        reason === "Outside" ? Stream.fromEffect(paid(pending)) : Stream.make(message),
      ),
    );

  const paid = (pending: Tx.Pending) =>
    Effect.match(settled(pending), {
      onSuccess: () => "Paid",
      onFailure: ({ message }) => message,
    });

  return { forget, stored, submit, progress };
};

// --- the page, loaded ------------------------------------------------------------------------

/** The app, with this page around it, once it has run the last line of its `ethect.tsx`. */
const loaded = (
  around: Layer.Layer<SafeApp.SafeApp>,
  browser: Layer.Layer<Wallets.Wallets> = Wallets.of([]),
) =>
  Effect.gen(function* () {
    const app = yield* ethect(
      Wallets.all(SafeApp.wallets, browser).pipe(Layer.provideMerge(around)),
    );
    app.fork(Connection.reconnect);
    const connection = app.useConnection({ status: "disconnected" });
    return { app, connection };
  });

type App = Ethect<SafeApp.SafeApp>;

/** `Payroll`, mounted: the button, or the sentences. */
const payroll = (
  app: App,
  localStorage: Storage,
  props: { readonly safe: Address.Address; readonly calls: Calls },
) => {
  const { forget, progress, stored, submit } = pendings(localStorage);
  let pending = Option.getOrUndefined(stored(props.safe));
  let paying = false;
  let error = "";
  return {
    /** What it renders: the button, its state and the message under it, or the sentences. */
    view: () => ({ pending, paying, error }),
    /** A click on the button. */
    pay: Effect.gen(function* () {
      paying = true;
      error = "";
      const submitted = Effect.match(submit(props.calls), {
        onSuccess: (value) => void (pending = value),
        onFailure: ({ message }) => void (error = message),
      });
      yield* app.click(submitted);
      paying = false;
    }),
    /** `Progress`. */
    show: (pending: Tx.Pending) => app.useStream(progress(pending), "…"),
    /** A click on "Forget this payment". */
    forgetIt: Effect.andThen(
      app.click(forget(props.safe)),
      Effect.sync(() => (pending = undefined)),
    ),
  };
};

const [bob, carol, dave] = [
  "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
  "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
].map((address) => Address.makeUnsafe(address)) as [
  Address.Address,
  Address.Address,
  Address.Address,
];

const connected = (renders: ReadonlyArray<Connection.State>) =>
  eventually(() => last(renders).status === "connected");

anvil("guides/inside-a-safe", (it) => {
  it.effect("pays the team once its owners have signed, whenever they do", () =>
    Effect.gen(function* () {
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      const usdc = yield* deploy(TokenCode);
      const page = yield* TestSafe.make({ owners: [alice, bob, carol], threshold: 2 });
      yield* sendNow(alice, { to: usdc, data: Token.mint(page.address, 1_000n) });
      const localStorage = storage();
      const calls = [Erc20(usdc).transfer(carol, 100n), Erc20(usdc).transfer(dave, 200n)];
      const props = { safe: page.address, calls };

      // the first visit: alice pays, and closes the page
      yield* Effect.gen(function* () {
        const { app, connection } = yield* loaded(page.layer);
        yield* connected(connection.renders);
        assert.deepStrictEqual(last(connection.renders), {
          status: "connected",
          wallet: "safe",
          accounts: [page.address],
          chainId: 31337,
          host: true,
        });
        const component = payroll(app, localStorage, props);
        assert.isUndefined(component.view().pending);
        yield* component.pay;
        const { renders } = component.show(component.view().pending!);
        const owners = [bob, carol].map((owner) => Address.checksum(owner)).join(", ");
        yield* eventually(() => last(renders) === `1 of 2 signed. 1 more needed, from: ${owners}`);
      }).pipe(Effect.scoped);

      // the next day
      const [waiting] = yield* page.waiting;
      const { app, connection } = yield* loaded(page.layer);
      yield* connected(connection.renders);
      const component = payroll(app, localStorage, props);
      const { renders } = component.show(component.view().pending!);
      yield* eventually(() => last(renders).startsWith("1 of 2 signed"));
      yield* page.confirm(waiting!.safeTxHash, bob);
      yield* eventually(() => last(renders) === "Signed. An owner has to execute it");
      yield* page.execute(waiting!.safeTxHash);
      yield* eventually(() => last(renders) === "Paid");
      assert.strictEqual(yield* Erc20(usdc).balanceOf(carol), 100n);
      assert.strictEqual(yield* Erc20(usdc).balanceOf(dave), 200n);
      // it is over: the next visit has the button again
      yield* eventually(() => localStorage.getItem(key(page.address)) === null);
    }),
  );

  it.effect("says that the owners did something else", () =>
    Effect.gen(function* () {
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      const page = yield* TestSafe.make({ owners: [alice, bob], threshold: 2 });
      const { app, connection } = yield* loaded(page.layer);
      yield* connected(connection.renders);
      const usdc = yield* deploy(TokenCode);
      const calls = [Erc20(usdc).transfer(carol, 100n)];
      const component = payroll(app, storage(), { safe: page.address, calls });
      yield* component.pay;
      const { renders } = component.show(component.view().pending!);
      const [waiting] = yield* page.waiting;
      yield* page.reject(waiting!.safeTxHash);
      yield* eventually(() => last(renders) === "The owners did something else instead");
    }),
  );

  it.effect("says why a payment was not made, and has the button again", () =>
    Effect.gen(function* () {
      const page = yield* TestSafe.make();
      const { app, connection } = yield* loaded(page.layer);
      yield* connected(connection.renders);
      const calls = [Erc20(yield* deploy(TokenCode)).transfer(carol, 100n)];
      const component = payroll(app, storage(), { safe: page.address, calls });
      yield* page.leaveNext;
      const paying = yield* Effect.forkChild(component.pay, { startImmediately: true });
      assert.deepInclude(component.view(), { paying: true, error: "" });
      yield* page.close;
      yield* Fiber.join(paying);
      const { error, ...view } = component.view();
      assert.deepStrictEqual(view, { pending: undefined, paying: false });
      assert.include(error, "The user refused");
    }),
  );

  it.effect("loses nothing but the memory of it when the browser blocks the storage", () =>
    Effect.gen(function* () {
      const blocked = () => {
        throw new Error("Access is denied for this document");
      };
      const localStorage = { getItem: blocked, setItem: blocked, removeItem: blocked };
      const usdc = yield* deploy(TokenCode);
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      const page = yield* TestSafe.make({ owners: [alice, bob], threshold: 2 });
      yield* sendNow(alice, { to: usdc, data: Token.mint(page.address, 1_000n) });
      const { app, connection } = yield* loaded(page.layer);
      yield* connected(connection.renders);
      const calls = [Erc20(usdc).transfer(carol, 100n)];
      const component = payroll(app, localStorage, { safe: page.address, calls });
      assert.isUndefined(component.view().pending);
      yield* component.pay;
      assert.strictEqual(component.view().error, "");
      const { renders } = component.show(component.view().pending!);
      const [waiting] = yield* page.waiting;
      yield* page.confirm(waiting!.safeTxHash, bob);
      yield* page.execute(waiting!.safeTxHash);
      yield* eventually(() => last(renders) === "Paid");
      yield* component.forgetIt;
      assert.isUndefined(component.view().pending);
    }),
  );

  it.effect("says that it is paid, when the visitor of a Safe pays with another wallet", () =>
    Effect.gen(function* () {
      const usdc = yield* deploy(TokenCode);
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      yield* sendNow(alice, { to: usdc, data: Token.mint(alice, 1_000n) });
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const page = yield* TestSafe.make({ owners: [alice, bob], threshold: 2 });
      const { app, connection } = yield* loaded(page.layer, Wallets.of([wallet.wallet]));
      yield* connected(connection.renders);
      yield* app.click(Connection.connect(wallet.wallet));
      const localStorage = storage();
      const calls = [Erc20(usdc).transfer(carol, 100n), Erc20(usdc).transfer(dave, 200n)];
      const component = payroll(app, localStorage, { safe: alice, calls });
      yield* component.pay;
      const { renders } = component.show(component.view().pending!);
      yield* eventually(() => last(renders) === "Paid");
      assert.deepStrictEqual(renders, ["…", "Paid"]);
      assert.deepStrictEqual(yield* page.waiting, []);
      assert.isNull(localStorage.getItem(key(alice)));
    }),
  );

  it.effect("is the same app in a tab of its own", () =>
    Effect.gen(function* () {
      const usdc = yield* deploy(TokenCode);
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      yield* sendNow(alice, { to: usdc, data: Token.mint(alice, 1_000n) });
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      // a test runs in no frame: this is `SafeApp.layer()` in a tab
      const { app } = yield* loaded(SafeApp.layer(), Wallets.of([wallet.wallet]));
      const wallets = app.useWallets();
      yield* eventually(() => last(wallets.renders).length > 0);
      assert.deepStrictEqual(
        last(wallets.renders).map(({ id }) => id),
        [wallet.wallet.id],
      );
      yield* app.click(Connection.connect(wallet.wallet));
      const calls = [Erc20(usdc).transfer(carol, 100n), Erc20(usdc).transfer(dave, 200n)];
      const localStorage = storage();
      const component = payroll(app, localStorage, { safe: alice, calls });
      yield* component.pay;
      const { renders } = component.show(component.view().pending!);
      yield* eventually(() => last(renders) === "Paid");
      assert.deepStrictEqual(renders, ["…", "Paid"]);
      assert.isNull(localStorage.getItem(key(alice)));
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
        const { app, connection } = yield* loaded(page.layer);
        yield* connected(connection.renders);
        app.fork(Signer.signMessage(message));
        return yield* page.messages.pipe(
          Effect.repeat({
            until: (messages) => messages.length > 0,
            schedule: Schedule.spaced("5 millis"),
          }),
        );
      }).pipe(Effect.scoped);
      yield* page.confirm(asked!.id, bob);

      const { app, connection } = yield* loaded(page.layer);
      yield* connected(connection.renders);
      yield* page.refuseNext; // a prompt would fail
      const found = yield* app.click(signIn(message));
      const signature = Exit.isSuccess(found) ? found.value : "0x";
      assert.isTrue(yield* Signature.verifyMessage({ address: page.address, message, signature }));
    }),
  );
});
