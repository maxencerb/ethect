import { assert } from "@effect/vitest";
import { Effect, Exit, Layer, Option, Schedule, Stream } from "effect";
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
  const forget = (pending: Tx.Pending) =>
    Effect.sync(() => localStorage.removeItem(key(pending.from)));
  const settled = (pending: Tx.Pending) =>
    Tx.wait(pending, { errors: Err.of([]) }).pipe(Effect.tap(forget(pending)));

  const stored = (safe: Address.Address) => Tx.fromJson(localStorage.getItem(key(safe)));

  const submit = (calls: Calls) =>
    Effect.tap(Tx.submit(calls), (pending) =>
      Effect.sync(() => localStorage.setItem(key(pending.from), Tx.toJson(pending))),
    );

  const sentence = (status: Safe.Status): string => {
    switch (status._tag) {
      case "Confirming": {
        const { confirmedBy, notYet, required } = status;
        const missing = notYet.map((owner) => Address.checksum(owner)).join(", ");
        return `${confirmedBy.length} of ${required} signed. Not yet: ${missing}`;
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
    SafeApp.changes(pending, { every: "10 millis" }).pipe(
      Stream.map(sentence),
      Stream.onEnd(forget(pending)),
      Stream.catch(() =>
        Stream.fromEffect(
          settled(pending).pipe(
            Effect.as("Paid"),
            Effect.catch(({ message }) => Effect.succeed(message)),
          ),
        ),
      ),
    );

  return { stored, submit, progress };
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
  const { progress, stored, submit } = pendings(localStorage);
  const initial = Option.getOrUndefined(stored(props.safe));
  return {
    initial,
    /** The button: what is submitted, when the owner signs. */
    pay: Effect.map(app.click(submit(props.calls)), (exit) =>
      Exit.isSuccess(exit) ? exit.value : undefined,
    ),
    /** `Progress`. */
    show: (pending: Tx.Pending) => app.useStream(progress(pending), "…"),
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
        });
        const component = payroll(app, localStorage, props);
        assert.isUndefined(component.initial);
        const pending = yield* component.pay;
        const { renders } = component.show(pending!);
        const missing = [bob, carol].map((owner) => Address.checksum(owner)).join(", ");
        yield* eventually(() => last(renders) === `1 of 2 signed. Not yet: ${missing}`);
      }).pipe(Effect.scoped);

      // the next day
      const [waiting] = yield* page.waiting;
      const { app, connection } = yield* loaded(page.layer);
      yield* connected(connection.renders);
      const component = payroll(app, localStorage, props);
      const { renders } = component.show(component.initial!);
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
      const { renders } = component.show((yield* component.pay)!);
      const [waiting] = yield* page.waiting;
      yield* page.reject(waiting!.safeTxHash);
      yield* eventually(() => last(renders) === "The owners did something else instead");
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
      const { renders } = component.show((yield* component.pay)!);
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
