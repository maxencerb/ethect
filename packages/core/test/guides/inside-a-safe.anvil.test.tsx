import { assert } from "@effect/vitest";
import { Context, Effect, Layer, type ManagedRuntime, Schedule, Semaphore } from "effect";
import { Window } from "happy-dom";
import type { FunctionComponent } from "react";
import { anvil as local } from "../../src/chains.ts";
import {
  Address,
  type Call,
  Connection,
  Erc20,
  type Hex,
  Signature,
  Signer,
  Transport,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { SafeApp, SafeQueue } from "../../src/safe.ts";
import { AnvilNode, TestSafe } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { programs } from "../harness/page.ts";
import { sendNow } from "../tx/kit.ts";
import { eventually } from "./ethect.ts";

// The files of `guides/inside-a-safe`, taken from the page and rendered by React in a page of
// happy-dom. The page around is a `TestSafe` over the anvil of the harness, and Safe's service is its
// `queue`.
//
// What differs is in `edited`: the three layers that reach the outside are those of the test, and what
// is asked every minute, or every 5 seconds, is asked every 10 ms.

type Calls = ReadonlyArray<Call.Call<unknown, unknown>>;
interface Guide {
  readonly App: FunctionComponent<{ readonly salaries: Calls }>;
  readonly runtime: ManagedRuntime.ManagedRuntime<never, never>;
}

const edited = (code: string) =>
  code
    .replace("SafeApp.layer()", "globalThis.outside.safe")
    .replace("SafeQueue.hosted()", "globalThis.outside.queue")
    .replace("Transport.layer(mainnet)", "globalThis.outside.node")
    .replace("const runtime =", "export const runtime =")
    .replaceAll(`"1 minute"`, `"10 millis"`)
    .replace("SafeApp.changes(pending)", `SafeApp.changes(pending, { interval: "10 millis" })`);

const site = "https://payroll.example";
const app = { name: "Payroll", url: `${site}/safe/` };

/** There is one `window`, and the tests of a suite run side by side: one is in it at a time. */
const turn = Semaphore.withPermit(Semaphore.makeUnsafe(1));

/** What is around a page of the test. */
interface Outside {
  readonly safe: Layer.Layer<SafeApp.SafeApp>;
  readonly queue: Layer.Layer<SafeQueue.SafeQueue>;
}

/** An owner opens the page, until the scope closes. Gives what it shows, and its button. */
const visit = Effect.fnUntraced(function* ({ safe, queue }: Outside, salaries: Calls) {
  const { httpUrl } = yield* AnvilNode.AnvilNode;
  const window = new Window({ url: `${site}/safe/` });
  const { document, location } = window;
  document.body.innerHTML = `<div id="root"></div>`;
  const node = Transport.layer(local.pipe(Transport.http(httpUrl)));
  const globals = { window, document, location, outside: { safe, queue, node } };
  yield* Effect.acquireRelease(
    Effect.sync(() => Object.assign(globalThis, globals)),
    () =>
      Effect.sync(() => {
        for (const name of Object.keys(globals)) Reflect.deleteProperty(globalThis, name);
      }),
  );
  const { App, runtime } = yield* programs<Guide>(
    "guides/inside-a-safe",
    ["sentence.ts", "payments.ts", "ethect.tsx", "Progress.tsx", "Payroll.tsx", "App.tsx"],
    undefined,
    {},
    edited,
  );
  yield* Effect.addFinalizer(() => runtime.disposeEffect);
  // React reads what the page is as it loads
  const { createRoot } = yield* Effect.promise(() => import("react-dom/client"));
  const element = document.getElementById("root")! as unknown as HTMLElement;
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const root = createRoot(element);
      root.render(<App salaries={salaries} />);
      return root;
    }),
    (root) =>
      Effect.promise(async () => {
        root.unmount();
        for (let turn = 0; turn < 3; turn++) await new Promise((next) => setImmediate(next));
      }),
  );
  const text = () => element.textContent;
  return {
    text,
    says: (words: string) =>
      eventually(() => text().includes(words)).pipe(
        Effect.timeoutOrElse({
          duration: "8 seconds",
          orElse: () => Effect.die(new Error(`It says "${text()}", and not "${words}"`)),
        }),
      ),
    click: Effect.sync(() => element.querySelector("button")!.click()),
    isBusy: () => element.querySelector("button")?.disabled,
  };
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

const outsideOf = (page: TestSafe.TestSafe): Outside => ({ safe: page.layer, queue: page.queue });

/** A Safe of alice, bob and carol with some USDC, where two sign. */
const team = Effect.gen(function* () {
  const [alice] = (yield* Eth.accounts()) as [Address.Address];
  const usdc = yield* deploy(TokenCode);
  const page = yield* TestSafe.make({ owners: [alice, bob, carol], threshold: 2, app });
  yield* sendNow(alice, { to: usdc, data: Token.mint(page.address, 1_000n) });
  const salaries = [Erc20(usdc).transfer(carol, 100n), Erc20(usdc).transfer(dave, 200n)];
  return { page, usdc, salaries };
});

/** What the page of the guide prints, word for word. */
const FIRST = `1 of 2 signed. 1 more needed, from: ${[bob, carol].map(Address.checksum).join(", ")}`;

anvil("guides/inside-a-safe", (it) => {
  it.effect("is connected with no click, and shows a payment from one owner to the next", () =>
    Effect.gen(function* () {
      const { page, usdc, salaries } = yield* team;

      // alice pays, sees who has to sign, and closes the page
      yield* Effect.gen(function* () {
        const seen = yield* visit(outsideOf(page), salaries);
        yield* seen.says("Pay 2 people");
        yield* seen.click;
        yield* seen.says(FIRST);
      }).pipe(Effect.scoped);

      // the next day, bob opens it
      const bobs = outsideOf(page.as(bob));
      yield* Effect.gen(function* () {
        const seen = yield* visit(bobs, salaries);
        yield* seen.says(`2 payments: ${FIRST}`);
        const [payment] = yield* page.waiting;
        yield* page.confirm(payment!.safeTxHash, bob);
        yield* seen.says("Signed. An owner has to execute it");
        yield* page.execute(payment!.safeTxHash);
        yield* seen.says("Paid");
        assert.strictEqual(yield* Erc20(usdc).balanceOf(carol), 100n);
        assert.strictEqual(yield* Erc20(usdc).balanceOf(dave), 200n);
      }).pipe(Effect.scoped);

      // it is over: the next visit has the button again
      yield* (yield* visit(bobs, salaries)).says("Pay 2 people");
    }).pipe(Effect.scoped, turn),
  );

  it.effect("shows what this app asked for, and no other", () =>
    Effect.gen(function* () {
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      const asked = Effect.fnUntraced(function* (of: SafeQueue.Origin) {
        const page = yield* TestSafe.make({ owners: [alice, bob], threshold: 2, app: of });
        yield* Effect.gen(function* () {
          const seen = yield* visit(outsideOf(page), [{ to: bob }]);
          yield* seen.says("Pay 1 people");
          yield* seen.click;
          yield* seen.says("1 of 2 signed");
        }).pipe(Effect.scoped);
        const again = yield* visit(outsideOf(page), [{ to: bob }]);
        yield* eventually(() => /^(Pay|1 payments)/.test(again.text()));
        return again.text().startsWith("1 payments");
      }, Effect.scoped);
      assert.isTrue(yield* asked(app));
      assert.isFalse(yield* asked({ name: "Payroll" }));
      assert.isFalse(yield* asked({ name: "Payroll", url: "none" }));
      assert.isFalse(yield* asked({ name: "P", url: `${site}.other.example` }));
    }).pipe(Effect.scoped, turn),
  );

  it.effect("says that the owners did something else", () =>
    Effect.gen(function* () {
      const { page, salaries } = yield* team;
      const seen = yield* visit(outsideOf(page), salaries);
      yield* seen.says("Pay 2 people");
      yield* seen.click;
      yield* seen.says(FIRST);
      const [payment] = yield* page.waiting;
      yield* page.reject(payment!.safeTxHash);
      // said once no reorg can bring the payment back
      yield* Anvil.mine(10);
      yield* seen.says("The owners did something else instead");
    }).pipe(Effect.scoped, turn),
  );

  it.effect("has the button again when the owner closes the window", () =>
    Effect.gen(function* () {
      const { page, salaries } = yield* team;
      const seen = yield* visit(outsideOf(page), salaries);
      yield* seen.says("Pay 2 people");
      yield* page.leaveNext;
      yield* seen.click;
      // one click, one window
      yield* eventually(() => seen.isBusy() === true);
      yield* page.close;
      yield* seen.says("The user refused");
      yield* eventually(() => seen.isBusy() === false);
      assert.lengthOf(yield* page.waiting, 0);
    }).pipe(Effect.scoped, turn),
  );

  it.effect("offers to load the page again when the owner went to another Safe", () =>
    Effect.gen(function* () {
      const first = yield* team;
      const second = yield* team;
      const around = ({ page }: typeof first) =>
        Effect.map(Layer.build(page.layer), Context.get(SafeApp.SafeApp));
      const A = yield* around(first);
      const B = yield* around(second);
      let shown = A;
      const safe = Layer.succeed(SafeApp.SafeApp)(
        new Proxy(A, { get: (_, name) => shown[name as keyof typeof A] }),
      );
      const seen = yield* visit({ safe, queue: first.page.queue }, first.salaries);
      yield* seen.says("Pay 2 people");
      let loads = 0;
      window.location.reload = () => void loads++;
      shown = B;
      yield* seen.click;
      yield* seen.says("Load this Safe");
      yield* seen.click;
      assert.strictEqual(loads, 1);
      // neither the owners of one nor those of the other were asked
      assert.lengthOf(yield* first.page.waiting, 0);
      assert.lengthOf(yield* second.page.waiting, 0);
    }).pipe(Effect.scoped, turn),
  );

  it.effect("says that the queue is away, pays all the same, and finds it when it is back", () =>
    Effect.gen(function* () {
      const { page, salaries } = yield* team;
      let isAway = true;
      const away = new SafeQueue.Error({ reason: { _tag: "Unavailable" }, message: "No answer" });
      const queue = Layer.effect(SafeQueue.SafeQueue)(
        Effect.map(SafeQueue.SafeQueue, (queue) => ({
          ...queue,
          waiting: (of) => Effect.suspend(() => (isAway ? Effect.fail(away) : queue.waiting(of))),
        })),
      ).pipe(Layer.provide(page.queue));
      const outside = { safe: page.layer, queue };
      yield* Effect.gen(function* () {
        const seen = yield* visit(outside, salaries);
        yield* seen.says("look in Safe first: No answer");
        yield* seen.click;
        // Safe{Wallet} says where it stands
        yield* seen.says(FIRST);
      }).pipe(Effect.scoped);
      const seen = yield* visit(outside, salaries);
      yield* seen.says("look in Safe first: No answer");
      isAway = false;
      yield* seen.says(`2 payments: ${FIRST}`);
    }).pipe(Effect.scoped, turn),
  );

  it.effect("in a tab of its own, there is no Safe", () =>
    Effect.gen(function* () {
      const seen = yield* visit({ safe: SafeApp.layer(), queue: SafeQueue.memory }, []);
      yield* Effect.sleep("50 millis");
      assert.strictEqual(seen.text(), "Open this page in Safe");
    }).pipe(Effect.scoped, turn),
  );

  it.effect("signs a message once, and finds the signature the owners finished later", () =>
    Effect.gen(function* () {
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      const { signIn } = yield* programs<{
        readonly signIn: (
          message: string,
        ) => Effect.Effect<Hex.Hex, unknown, Signer.Signer | SafeApp.SafeApp>;
      }>("reference/safe/app/signed-message", ["sign-in.ts"]);
      const message = "Sign in to Example";
      const page = yield* TestSafe.make({ owners: [alice, bob], threshold: 2 });
      const App = Connection.page({ wallets: SafeApp.wallets, remember: false }).pipe(
        Layer.provideMerge(page.layer),
      );
      // alice signs, and closes the page before bob has
      const [asked] = yield* Effect.gen(function* () {
        yield* Connection.reconnect;
        yield* Effect.forkChild(Signer.signMessage(message));
        return yield* page.messages.pipe(
          Effect.repeat({
            until: (messages) => messages.length > 0,
            schedule: Schedule.spaced("5 millis"),
          }),
        );
      }).pipe(Effect.provide(App));
      yield* page.confirm(asked!.id, bob);

      yield* page.refuseNext; // a prompt would fail
      const signature = yield* Effect.andThen(Connection.reconnect, signIn(message)).pipe(
        Effect.provide(App),
      );
      assert.isTrue(yield* Signature.verifyMessage({ address: page.address, message, signature }));
    }),
  );
});
