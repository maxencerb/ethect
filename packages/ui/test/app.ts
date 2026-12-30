/** What the tests share: wallets whose person answers when the test says, and a page over them. */
import { vi } from "@effect/vitest";
import {
  Cause,
  Context,
  Effect,
  Exit,
  type Fiber,
  Layer,
  Option,
  Stream,
  SubscriptionRef,
} from "effect";
import { TestClock } from "effect/testing";
import {
  type Address,
  Call,
  Connection,
  type Eip1193,
  Signer,
  Transport,
  Wallets,
} from "@ethect/core";
import { base, mainnet, optimism } from "@ethect/core/chains";
import { MockProvider } from "@ethect/core/testing";
import type { Panel, State } from "../src/internal/data.ts";
import type { Told } from "../src/internal/service.ts";
import * as WalletUi from "../src/WalletUi.ts";

export const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
export const bob = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as Address.Address;

/** A provider as a wallet of the list, under an id of its own. */
export const listed = (
  id: string,
  provider: Eip1193.Provider,
  more: Partial<Wallets.Wallet> = {},
): Wallets.Wallet => ({ id, name: id, provider: Effect.succeed(provider), ...more });

/** Lets what was asked reach the wallet, and what the wallet said reach the page. */
export const turn = Effect.promise(
  () => new Promise<void>((resolve) => setImmediate(resolve)),
).pipe(Effect.repeat({ times: 20 }));

/** The person leaves the page for another tab, or comes back to it. Its test restores the mocks. */
export const sees = (what: DocumentVisibilityState) =>
  Effect.andThen(
    Effect.sync(() => {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue(what);
      document.dispatchEvent(new Event("visibilitychange"));
    }),
    turn,
  );

/** The device loses the network, or has it again. Its test restores the mocks. */
export const reaches = (isOnline: boolean) =>
  Effect.andThen(
    Effect.sync(() => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(isOnline);
      window.dispatchEvent(new Event(isOnline ? "online" : "offline"));
    }),
    turn,
  );

const unreadable = (): never => {
  throw new Error("This one cannot be read");
};
const revoked = Proxy.revocable({}, {});
revoked.revoke();
/** What the code of others fails with. Half of them throw again, once somebody reads them. */
export const faults: ReadonlyArray<unknown> = [
  new TypeError("This has a fault"),
  Object.assign(new Error(), { message: undefined }),
  Object.create(null),
  undefined,
  { message: Symbol("a fault") },
  Object.defineProperty(new Error(), "message", { get: unreadable }),
  { toJSON: unreadable },
  revoked.proxy,
];

// --- wallets ----------------------------------------------------------------------------

interface Prompt {
  readonly method: string;
  readonly params: any;
  readonly resolve: (answer: unknown) => void;
  readonly reject: (error: unknown) => void;
}

/** What a person and their wallet do. Each gives the page the time to hear of it. */
interface Options extends Partial<Omit<Wallets.Wallet, "id" | "provider">> {
  readonly accounts?: ReadonlyArray<Address.Address>;
  readonly chainId?: number;
  /** Whether the person let the site in before. */
  readonly isKnown?: boolean;
  /** What it can do, as it says it. A wallet that is given none does not have the method. */
  readonly capabilities?: () => Promise<unknown>;
}

const noMethod = () =>
  Promise.reject(Object.assign(new Error("The method does not exist"), { code: -32601 }));

/** A wallet that asks its person, who answers when the test says. */
export const wallet = (
  id: string,
  {
    accounts = [alice],
    capabilities = noMethod,
    chainId = 1,
    isKnown = false,
    ...more
  }: Options = {},
) => {
  const events = MockProvider.make([]);
  const prompts: Array<Prompt> = [];
  const is = { chainId, accounts: isKnown ? accounts : [] };
  const answers = (answer: (prompt: Prompt) => void) =>
    Effect.andThen(
      Effect.sync(() => {
        const prompt = prompts.shift();
        if (prompt === undefined) throw new Error(`${id} has nothing to answer`);
        answer(prompt);
      }),
      turn,
    );
  const says = (event: string, payload: unknown) =>
    Effect.andThen(
      Effect.sync(() => events.emit(event, payload)),
      turn,
    );
  const provider: Eip1193.Provider = {
    ...events,
    request: ({ method, params }) => {
      if (method === "eth_accounts") return Promise.resolve(is.accounts);
      if (method === "eth_chainId") return Promise.resolve(`0x${is.chainId.toString(16)}`);
      if (method === "wallet_getCapabilities") return capabilities();
      return new Promise((resolve, reject) => prompts.push({ method, params, resolve, reject }));
    },
  };
  const fails = (error: unknown) => answers(({ reject }) => reject(error));
  const isLocked = Effect.sync(() => {
    is.accounts = [];
  });
  return {
    wallet: listed(id, provider, { kind: "extension", ...more }),
    /** What waits for the person, the oldest first. */
    get asked() {
      return prompts.map(({ method }) => method);
    },
    yes: answers(({ method, params, resolve }) => {
      if (method === "eth_requestAccounts") is.accounts = accounts;
      if (method === "wallet_switchEthereumChain") is.chainId = Number(params[0].chainId);
      resolve(
        method === "eth_requestAccounts"
          ? accounts
          : method === "wallet_switchEthereumChain"
            ? null
            : `0x${"5a".repeat(65)}`,
      );
    }),
    no: fails({ code: 4001, message: "User rejected the request." }),
    fails,
    /** The person goes to another network in the wallet itself. */
    goes: (to: number) =>
      Effect.andThen(
        Effect.sync(() => {
          is.chainId = to;
        }),
        says("chainChanged", `0x${to.toString(16)}`),
      ),
    /** The wallet locks itself, and does not say it. */
    isLocked,
    /** The person takes the site away in the wallet, or locks it. */
    locks: Effect.andThen(isLocked, says("accountsChanged", [])),
    /** The person picks other accounts, or unlocks the wallet. */
    has: (now: ReadonlyArray<Address.Address>) =>
      Effect.andThen(
        Effect.sync(() => {
          is.accounts = now;
        }),
        says("accountsChanged", now),
      ),
  };
};

/** A wallet that has the page show something: the code of a phone, a window the browser refused. */
export const showing = Effect.fnUntraced(function* (id: string, options: Options = {}) {
  const shows = yield* SubscriptionRef.make(Option.none<Wallets.Shown>());
  const did: Array<string> = [];
  const does = (what: string) => Effect.sync(() => void did.push(what));
  const show = (shown: Option.Option<Wallets.Shown>) =>
    Effect.andThen(SubscriptionRef.set(shows, shown), turn);
  const cancel = Effect.andThen(does("cancel"), SubscriptionRef.set(shows, Option.none()));
  const person = wallet(id, { kind: "phone", ...options });
  const shown: Wallets.Wallet = { ...person.wallet, shows: SubscriptionRef.changes(shows), cancel };
  return {
    ...person,
    get asked() {
      return person.asked;
    },
    wallet: shown,
    /** What the page had it do. */
    did,
    code: (link?: string, uri = "wc:1") =>
      show(Option.some({ _tag: "Code", uri, ...(link !== undefined && { link }), cancel })),
    window: show(Option.some({ _tag: "Window", open: does("open"), cancel })),
    app: (link: string) => show(Option.some({ _tag: "App", link, cancel })),
    hides: show(Option.none()),
  };
});

// --- the page ---------------------------------------------------------------------------

/** The nodes of the app: what each account has, and how many times they were asked. */
export const nodes = (
  has: Effect.Effect<bigint, unknown> = Effect.succeed(1n),
  all: Transport.Chains["Service"]["all"] = [mainnet, base, optimism],
) => {
  const asked: Array<number> = [];
  const layer = Layer.succeed(Transport.Chains)({
    all,
    get: (chainId) =>
      Effect.succeed(
        Context.make(Transport.Transport, {
          request: (method: string) =>
            Effect.suspend(() => {
              asked.push(chainId);
              return method === "eth_getBalance"
                ? Effect.map(has, (wei) => `0x${wei.toString(16)}`)
                : Effect.die(`no node answers ${method} here`);
            }),
        } as Transport.Transport["Service"]),
      ),
  });
  return { asked, layer };
};

/** What an app has: its wallets, the connection of the last visit, and its nodes. */
interface App {
  readonly wallets: ReadonlyArray<Wallets.Wallet> | Layer.Layer<Wallets.Wallets>;
  readonly initial?: Connection.State;
  readonly nodes?: Layer.Layer<Transport.Chains>;
}

/** The app that a wallet interface is made over, with the real `Connection`. */
export const app = ({ initial, nodes: given, wallets }: App) =>
  Signer.connected().pipe(
    Layer.provideMerge(Connection.layer({ ...(initial !== undefined && { initial }) })),
    Layer.provideMerge("length" in wallets ? Wallets.of(wallets) : wallets),
    Layer.provideMerge(given ?? nodes().layer),
    Layer.provideMerge(Call.direct),
  );

/** The wallet interface of an app made with effect/ui. */
export const page = ({ initial, nodes: given, wallets, ...options }: App & WalletUi.Options) =>
  Effect.provide(
    WalletUi.layer(options).pipe(
      Layer.provideMerge(
        app({
          wallets,
          ...(initial !== undefined && { initial }),
          ...(given !== undefined && { nodes: given }),
        }),
      ),
    ),
  );

/** Every state that the components are shown, from now on. */
export const watched = Effect.gen(function* () {
  const seen: Array<State> = [];
  yield* Effect.forkScoped(
    Stream.runForEach(WalletUi.changes, (state) => Effect.sync(() => void seen.push(state))),
  );
  yield* turn;
  return seen;
});

/** The state there is now, once what is due has come. */
export const state = Effect.andThen(
  turn,
  WalletUi.WalletUi.use((ui) => ui.get),
);

/** Time passes, and the page does what is due. */
export const after = (time: Parameters<typeof TestClock.adjust>[0]) =>
  Effect.andThen(TestClock.adjust(time), turn);

/** A program that waits for the connection. */
export const waiting = Effect.gen(function* () {
  const fiber = yield* Effect.forkScoped(WalletUi.connect);
  yield* turn;
  return fiber;
});

/** What a program that waited was told: nothing yet, a wallet, or a refusal. */
export const told = (fiber: Fiber.Fiber<Connection.Connected, Signer.Rejected>): string => {
  const exit = fiber.pollUnsafe();
  if (exit === undefined) return "waits";
  if (Exit.isSuccess(exit)) return exit.value.wallet;
  if (Cause.hasInterruptsOnly(exit.cause)) return "interrupted";
  return (Cause.squash(exit.cause) as Signer.Rejected)._tag;
};

/** A place of the page that does what it is told as the components do. */
export const place = Effect.fnUntraced(function* (
  what: "Button" | "List" | "Request" = "Button",
  around: Element = document.body,
) {
  const ui = yield* WalletUi.WalletUi;
  const element = document.createElement("div");
  yield* Effect.acquireRelease(
    Effect.sync(() => around.append(element)),
    () => Effect.sync(() => element.remove()),
  );
  const panel = yield* SubscriptionRef.make<Panel | null>(null);
  const told: Array<Told> = [];
  const close = Effect.andThen(SubscriptionRef.set(panel, null), ui.leave);
  yield* Effect.forkScoped(
    Stream.runForEach(ui.place(element, what, SubscriptionRef.changes(panel)), (one) => {
      told.push(one);
      switch (one._tag) {
        case "Open":
          return what === "Button" ? SubscriptionRef.set(panel, one.panel) : Effect.void;
        case "Close":
          return close;
        case "Leads":
          return Effect.void;
      }
    }),
  );
  yield* turn;
  return {
    element,
    told,
    get panel() {
      return SubscriptionRef.getUnsafe(panel);
    },
    get leads() {
      return told.findLast((one) => one._tag === "Leads")?.leads === true;
    },
    /** The person opens it. */
    open: (to: Panel) => Effect.andThen(SubscriptionRef.set(panel, to), turn),
    /** The person closes it. */
    close: Effect.andThen(close, turn),
  };
});
