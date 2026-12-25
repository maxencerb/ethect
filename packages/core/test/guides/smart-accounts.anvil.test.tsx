import { assert, it } from "@effect/vitest";
import {
  ConfigProvider,
  Deferred,
  Effect,
  Layer,
  ManagedRuntime,
  type Option,
  Redacted,
} from "effect";
import type { FunctionComponent } from "react";
import { vi } from "vite-plus/test";
import { base } from "../../src/chains.ts";
import { Bundler, EntryPoint, Passkey, Paymaster, SmartAccount } from "../../src/erc4337.ts";
import { Address, type Call, Erc20, type Hex, Signer, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth, type Receipt } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import { accounts } from "../crypto/keys.ts";
import { page } from "../harness/browser.ts";
import { bob, hurried, key } from "../erc4337/kit.ts";
import { browser } from "./browser.ts";
import { type Asked, guide, paid, type Post, served, USDC, usdc, World } from "./gasless.ts";

// The files of `guides/smart-accounts`, taken from the page. What surrounds them is what a person has:
// a browser with a passkey, the server of the app with the route of the page, a service behind it that
// sends and pays, and Base. Here the service is `TestBundler` with a paymaster that signs, and Base is an
// anvil with its chain id, where a token is at the address of USDC.

const GUIDE = "guides/smart-accounts";
const SHOP = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
const ROUTE = ["gas.ts", "policy.ts"];
const PAGE = ["usdc.ts", "account.ts", "passkey.ts", "pay.ts", "Home.tsx", "App.tsx"];

/** What a page of the guide runs with. */
type Visit =
  | Signer.Signer
  | Signer.Sender
  | Passkey.Passkey
  | Bundler.Bundler
  | Paymaster.Paymaster
  | Transport.Transport;

/** What the files of the page export. */
interface Guide {
  readonly POST: Post;
  readonly App: FunctionComponent;
  readonly pay: (
    to: Address.Address,
    typed: string,
  ) => Effect.Effect<Hex.Hex, unknown, Signer.Signer | Signer.Sender | Transport.Transport>;
  readonly accountOf: (passkey: Passkey.Credential) => Layer.Layer<Visit, unknown>;
  readonly signUp: (name: string) => Effect.Effect<Passkey.Credential, unknown, Passkey.Passkey>;
  readonly send: (
    passkey: Passkey.Credential,
    call: Call.Call<any, any>,
  ) => Effect.Effect<ReadonlyArray<Receipt.Receipt>, unknown, Visit>;
  readonly resume: (
    passkey: Passkey.Credential,
    pending: Tx.Pending,
  ) => Effect.Effect<ReadonlyArray<Receipt.Receipt>, unknown, Visit>;
  readonly keptBy: (passkey: Passkey.Credential) => Option.Option<Tx.Pending>;
  readonly forget: (passkey: Passkey.Credential, pending: Tx.Pending) => void;
  readonly Treasury: Layer.Layer<Signer.Signer | Signer.Sender | Transport.Transport, unknown>;
}

const cleared = Effect.addFinalizer(() =>
  Effect.sync(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }),
);

/** The memory of one browser, which lasts from one visit to the next. */
const storage = () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, text: string) => void kept.set(key, text),
    removeItem: (key: string) => void kept.delete(key),
  });
  return kept;
};

/** The server of the app: its route, its table of passkeys, and who is signed in. */
const app = Effect.gen(function* () {
  yield* usdc;
  yield* cleared;
  const server = yield* served;
  const { dialogs } = yield* page(server.origin);
  vi.stubEnv("SERVICE_URL", `${server.origin}/service`);
  const saved: Array<Passkey.Credential> = [];
  vi.stubGlobal("save", (passkey: Passkey.Credential) =>
    Effect.sync(() => void saved.push(passkey)),
  );
  vi.stubGlobal("find", (id: string) =>
    Effect.sync(() => saved.find((passkey) => passkey.id === id)!),
  );
  const { httpUrl } = yield* AnvilNode.AnvilNode;
  const Node = Transport.layer(base.pipe(Transport.http(httpUrl)));
  const addressOf = (passkey: Passkey.Credential) =>
    SmartAccount.coinbasePasskey(passkey).pipe(
      Effect.map(({ address }) => address),
      Effect.provide([Node, Passkey.browser]),
    );
  vi.stubGlobal("accountOfSession", async () => saved[0] && Effect.runPromise(addressOf(saved[0])));
  const { POST } = yield* guide<Guide>(GUIDE, ...ROUTE);
  server.routes["/api/gas"] = POST;
  const sends = () =>
    server.asked.filter(({ method }) => method === "eth_sendUserOperation").length;
  return { ...server, dialogs, saved, addressOf, POST, sends };
});

/** What "1.5" is, in the units of the token. */
const typed = (amount: number) =>
  Effect.map(
    Erc20(USDC).decimals(),
    (decimals) => BigInt(amount * 10) * 10n ** BigInt(decimals - 1),
  );

it.live("the page: a person with a passkey and no ether pays, and comes back", () =>
  Effect.gen(function* () {
    const { origin, asked, dialogs, saved, addressOf, sends } = yield* app;
    const price = yield* typed(1.5);
    const kept = storage();
    const { createElement } = yield* Effect.promise(() => import("react"));
    const visit = Effect.gen(function* () {
      const seen = yield* browser({ url: origin, localStorage });
      const { App } = yield* guide<Guide>(GUIDE, ...PAGE);
      yield* seen.render(createElement(App));
      return seen;
    });

    // somebody new, who first closes the dialog
    const ada = yield* Effect.gen(function* () {
      const seen = yield* visit;
      const create = navigator.credentials.create.bind(navigator.credentials);
      navigator.credentials.create = () =>
        Promise.reject(new DOMException("Closed", "NotAllowedError"));
      yield* seen.click("Create my account");
      yield* seen.shows("passkey");
      assert.lengthOf(saved, 0);
      navigator.credentials.create = create;
      yield* seen.click("Create my account");
      yield* seen.shows("Send USDC on Base to 0x");
      const [passkey] = saved;
      const ada = yield* addressOf(passkey!);
      yield* seen.shows(`Send USDC on Base to ${ada}`);
      // the address is known, and nobody was asked for it
      assert.deepStrictEqual(asked, []);
      assert.strictEqual(yield* Eth.getCode(ada), "0x");

      yield* paid(ada, 2n * price);
      yield* seen.click("Pay 1.5 USDC");
      yield* seen.shows("Paid: 0x");
      assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), price);
      assert.deepStrictEqual(dialogs, ["create", "get"]);
      assert.strictEqual(yield* Eth.getBalance(ada), 0n);
      return ada;
    }).pipe(Effect.scoped);

    // the same browser knows them, and asks for nothing until they pay
    yield* Effect.gen(function* () {
      const seen = yield* visit;
      yield* seen.shows(`Send USDC on Base to ${ada}`);
      assert.lengthOf(dialogs, 2);
      yield* seen.click("Pay 1.5 USDC");
      yield* seen.shows("Paid: 0x");
      assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), 2n * price);
      // there is nothing left: they read why, and no operation leaves
      yield* seen.click("Pay 1.5 USDC");
      yield* seen.shows("reverted");
      assert.strictEqual(sends(), 2);
    }).pipe(Effect.scoped);

    // another browser: they pick their passkey
    kept.clear();
    const seen = yield* visit;
    yield* seen.click("I have one");
    yield* seen.shows(`Send USDC on Base to ${ada}`);
    assert.lengthOf(saved, 1);
  }).pipe(Effect.scoped, Effect.provide(World)),
);

it.live("a page that is closed between the finger and the block pays once", () =>
  Effect.gen(function* () {
    const { routes, dialogs, addressOf, POST, sends } = yield* app;
    const kept = storage();
    const files = ["usdc.ts", "account.ts", "passkey.ts", "kept.ts", "send.ts"];
    const { accountOf, signUp, send, resume, keptBy, forget } = yield* guide<Guide>(
      GUIDE,
      ...files,
    );
    const passkey = yield* signUp("ada@example.com").pipe(Effect.provide(Passkey.browser));
    const ada = yield* addressOf(passkey);
    yield* paid(ada, 100n);
    const giving = (amount: bigint) => Token(USDC).transfer(bob, amount);
    const place = `payment:${passkey.id}`;
    const visit = Effect.acquireRelease(
      Effect.sync(() => ManagedRuntime.make(accountOf(passkey))),
      (page) => Effect.promise(() => page.dispose()),
    );
    /** What a page does, on a visit of its own. */
    const on = <A, E>(effect: Effect.Effect<A, E, Visit>) =>
      Effect.scoped(
        Effect.flatMap(visit, (page) => Effect.promise(() => page.runPromise(Effect.exit(effect)))),
      ).pipe(Effect.flatten);
    const kepts = () => {
      const found = keptBy(passkey);
      assert.strictEqual(found._tag, "Some");
      return (found as { readonly value: Tx.Pending }).value;
    };

    /** Pays, and closes the page once the operation left: with or without the service having it. */
    const closed = Effect.fnUntraced(function* (isTaken: boolean, amount: bigint) {
      const page = yield* visit;
      const left = Deferred.makeUnsafe<void>();
      routes["/api/gas"] = async (request) => {
        const { method } = (await request.clone().json()) as Asked;
        if (method !== "eth_sendUserOperation") return POST(request);
        if (isTaken) await POST(request);
        Deferred.doneUnsafe(left, Effect.void);
        return new Promise<never>(() => {}); // the page never hears of it
      };
      page.runFork(send(passkey, giving(amount)));
      yield* Deferred.await(left);
      yield* Effect.promise(() => page.dispose());
      routes["/api/gas"] = POST;
    }, Effect.scoped);

    let given = 0n;
    for (const isTaken of [false, true]) {
      const [before, asked] = [sends(), dialogs.length];
      yield* closed(isTaken, 3n);
      assert.strictEqual(sends(), before + (isTaken ? 1 : 0));
      assert.isTrue(kept.has(place));
      const [receipt] = yield* on(resume(passkey, kepts()));
      assert.strictEqual(receipt?.status, "success");
      // it went through once, and the passkey was asked once
      given += 3n;
      assert.strictEqual(yield* Token(USDC).balanceOf(bob), given);
      assert.strictEqual(dialogs.length, asked + 1);
      assert.isFalse(kept.has(place));
    }

    // a click while one is kept ends that one, and signs nothing new
    yield* closed(false, 5n);
    const asked = dialogs.length;
    yield* on(send(passkey, giving(50n)));
    given += 5n;
    assert.strictEqual(yield* Token(USDC).balanceOf(bob), given);
    assert.strictEqual(dialogs.length, asked);

    // the service refuses: nothing was sent, nothing is kept
    routes["/api/gas"] = async (request) => {
      const { id, method } = (await request.clone().json()) as Asked & { readonly id: number };
      return method === "eth_sendUserOperation"
        ? Response.json({ jsonrpc: "2.0", id, error: { code: -32501, message: "No" } })
        : POST(request);
    };
    const no = yield* Effect.flip(on(send(passkey, giving(1n))));
    assert.strictEqual((no as { readonly _tag: string })._tag, "UserOperationRefused");
    assert.isFalse(kept.has(place));

    // the service takes one, forgets it, and nobody can say what became of it
    let first: string | undefined;
    routes["/api/gas"] = async (request) => {
      const text = await request.clone().text();
      const { id, method } = JSON.parse(text) as Asked & { readonly id: number };
      if (method === "eth_sendUserOperation") {
        first = text;
        const hash = (kepts() as Tx.Handle).id;
        return Response.json({ jsonrpc: "2.0", id, result: hash });
      }
      if (/ByHash|Receipt/.test(method)) return Response.json({ jsonrpc: "2.0", id, result: null });
      return POST(request);
    };
    const lost = yield* Effect.flip(on(hurried(send(passkey, giving(7n)))));
    assert.strictEqual((lost as { readonly _tag: string })._tag, "TxLost");
    assert.isTrue(kept.has(place));
    routes["/api/gas"] = POST;
    // the person gives it up and pays something else: that one goes, and the first never can
    const old = kepts();
    forget(passkey, old);
    yield* on(send(passkey, giving(11n)));
    given += 11n;
    assert.strictEqual(yield* Token(USDC).balanceOf(bob), given);
    const late = yield* Effect.promise(() =>
      POST(new Request("http://localhost/api/gas", { method: "POST", body: first! })).then(
        (answer) => answer.json() as Promise<{ readonly error?: { readonly message: string } }>,
      ),
    );
    assert.include(late.error?.message, "AA25");
    // it is said once no reorganization can bring the first one back
    yield* Anvil.mine(100);
    const over = yield* Effect.flip(on(resume(passkey, old)));
    assert.strictEqual((over as { readonly _tag: string })._tag, "TxDropped");
    assert.strictEqual(yield* Token(USDC).balanceOf(bob), given);
  }).pipe(Effect.scoped, Effect.provide(World)),
);

/** Sends a text to the route, and gives the status of its answer. */
const statusOf = (origin: string, body: string, headers: Record<string, string> = {}) =>
  Effect.promise(() =>
    fetch(`${origin}/api/gas`, { method: "POST", headers, body }).then(({ status }) => status),
  );

/** One request, as its text. */
const asking = (method: unknown, ...params: ReadonlyArray<unknown>) =>
  JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });

it.live("the route: a thief gets nothing paid, signed in or not", () =>
  Effect.gen(function* () {
    yield* usdc;
    const { origin, asked, routes } = yield* served;
    const ada = accounts[1]!.address;
    // as a page writes them
    const [mine, theirs] = [ada, accounts[2]!.address].map(Address.checksum);
    vi.stubEnv("SERVICE_URL", `${origin}/service`);
    vi.stubGlobal("accountOfSession", async (request: Request) =>
      request.headers.get("authorization") === "ada" ? ada : undefined,
    );
    yield* cleared;
    const { POST } = yield* guide<Guide>(GUIDE, "gas.ts", "policy.ts");
    routes["/api/gas"] = POST;
    const signedIn = { authorization: "ada" };

    // a stranger, with a key, an account, calls and a policy of their own
    const route = base.pipe(Transport.http(`${origin}/api/gas`));
    const Stranger = SmartAccount.sponsored(SmartAccount.coinbase()).pipe(
      Layer.provide([
        Signer.privateKey(key(3)),
        Paymaster.layer(route, { context: { sponsorshipPolicyId: "sp_the_big_one" } }),
        Bundler.layer(route),
      ]),
    );
    yield* Effect.gen(function* () {
      const me = yield* Signer.address;
      const failed = yield* Effect.flip(Tx.send(Token(USDC).mint(me, 1n)));
      assert.strictEqual(failed._tag, "TransportError");
      assert.include(failed.message, "401");
      assert.strictEqual(yield* Token(USDC).balanceOf(me), 0n);
    }).pipe(Effect.provide(Stranger));

    const gas = "0x1c9c380"; // 30,000,000
    const operation = {
      nonce: "0x0",
      initCode: "0x",
      callData: "0x",
      callGasLimit: gas,
      verificationGasLimit: gas,
      preVerificationGas: gas,
      maxFeePerGas: "0xe8d4a51000",
      maxPriorityFeePerGas: "0xe8d4a51000",
    };
    const withOne = [
      "eth_estimateUserOperationGas",
      "eth_sendUserOperation",
      "pm_getPaymasterStubData",
      "pm_getPaymasterData",
    ] as const;
    // from the page of another site, which needs no permission to send a text
    assert.strictEqual(
      yield* statusOf(origin, asking("pm_getPaymasterData", { ...operation, sender: mine }), {
        "content-type": "text/plain",
        origin: "https://example.org",
      }),
      401,
    );
    // who is not signed in is told nothing else, whatever they send
    assert.strictEqual(yield* statusOf(origin, "{"), 401);

    // from here on, somebody who is signed in
    const status = (body: string) => statusOf(origin, body, signedIn);
    for (const body of [`[${asking("eth_chainId")}]`, "null", "{", "", "1", `"eth_chainId"`])
      assert.strictEqual(yield* status(body), 400, body);
    for (const body of [
      asking("eth_getBalance", ada, "latest"),
      `{"jsonrpc":"2.0","id":1,"method":"eth_chainId","method":"eth_getBalance"}`,
      asking(["pm_getPaymasterData"], { ...operation, sender: mine }),
      asking("constructor"),
      asking(undefined),
    ])
      assert.strictEqual(yield* status(body), 403, body);
    // the account of somebody else, or none that can be read
    for (const method of withOne) {
      for (const sender of [theirs, undefined, null, 1, [mine], { toString: mine }])
        assert.strictEqual(yield* status(asking(method, { ...operation, sender })), 403, method);
      assert.strictEqual(yield* status(asking(method)), 403, method);
      assert.strictEqual(
        yield* status(`{"id":1,"method":"${method}","params":{"0":{"sender":"${mine}"}}}`),
        403,
        method,
      );
    }
    // nothing of all this reached the service
    assert.deepStrictEqual(asked, []);

    // their own account, on another entry point, another chain and another policy
    const own = { ...operation, sender: mine };
    for (const method of withOne)
      yield* status(
        asking(method, own, EntryPoint.v08.address, "0x1", {
          sponsorshipPolicyId: "sp_the_big_one",
          token: USDC,
        }),
      );
    const [entryPoint, chain] = [EntryPoint.v06.address, "0x2105"];
    const policy = { sponsorshipPolicyId: "sp_example" };
    assert.deepStrictEqual(asked, [
      { method: withOne[0], params: [own, entryPoint] },
      { method: withOne[1], params: [own, entryPoint] },
      { method: withOne[2], params: [own, entryPoint, chain, policy] },
      { method: withOne[3], params: [own, entryPoint, chain, policy] },
    ]);
    assert.strictEqual(yield* status(asking("eth_chainId")), 200);
  }).pipe(Effect.scoped, Effect.provide(World)),
);

it.live("the server: the account of a key pays, and nobody there has ether", () =>
  Effect.gen(function* () {
    yield* usdc;
    const { origin } = yield* served;
    const { pay } = yield* guide<Guide>(GUIDE, "usdc.ts", "pay.ts");
    const { Treasury } = yield* guide<Guide>("reference/erc4337/index", "treasury.ts");
    const Environment = ConfigProvider.layer(
      ConfigProvider.fromEnv({
        env: { SERVICE_URL: `${origin}/service`, OWNER_KEY: Redacted.value(key(0)) },
      }),
    );
    const price = yield* typed(1.5);
    yield* Effect.gen(function* () {
      const me = yield* Signer.address;
      yield* paid(me, price);
      yield* pay(SHOP, "1.5");
      assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), price);
      assert.strictEqual(yield* Eth.getBalance(me), 0n);
    }).pipe(Effect.provide(Treasury.pipe(Layer.provide(Environment))));
  }).pipe(Effect.scoped, Effect.provide(World)),
);
