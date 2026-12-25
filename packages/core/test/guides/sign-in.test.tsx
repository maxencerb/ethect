import { assert, describe, it, vi } from "@effect/vitest";
import { Effect, Exit, Fiber, Redacted } from "effect";
import { TestClock } from "effect/testing";
import type { ComponentType } from "react";
import { Address, type Hex, Signer, SignOnly, Transport } from "../../src/index.ts";
import { Siwe } from "../../src/siwe.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import * as FakeNode from "../call/fakeNode.ts";
import { accounts } from "../crypto/keys.ts";
import { programs } from "../harness/page.ts";
import { browser } from "./browser.ts";

// The files of `guides/sign-in`, taken from the page: its server, and its component rendered by React
// beside the picker of `guides/wallet-selection`. `fetch` hands a request to `handle` as a browser
// does, with the origin of the page and the cookies that the server gave.

const SITE = "https://app.example.com";
const alice = Address.checksum(TestSigner.accounts[0]);
const bob = Address.checksum(TestSigner.accounts[1]);

interface Init {
  readonly method: string;
  readonly body?: string | undefined;
  readonly signal?: AbortSignal;
}

/** The server of the page, for `site`, and a browser's `fetch` to it. */
const serverOf = (site = SITE) =>
  Effect.gen(function* () {
    vi.stubEnv("SITE_URL", site);
    const { handle } = yield* programs<{
      readonly handle: (request: Request) => Promise<Response>;
    }>("guides/sign-in", ["server.ts", "session.ts", "cookies.ts", "site.ts"]);
    const kept = {
      jar: "theme=dark",
      cookies: [] as Array<string>,
      bodies: [] as Array<string>,
      away: false,
    };
    const send = async (path: string, init: Init, origin: string | null = SITE) => {
      const headers = new Headers({ cookie: kept.jar, ...(origin !== null && { origin }) });
      const { method, body = null } = init;
      const answer = await handle(new Request(new URL(path, SITE), { method, body, headers }));
      for (const line of answer.headers.getSetCookie()) {
        kept.cookies.push(line);
        kept.jar = `theme=dark; ${line.split(";")[0]}`;
      }
      return answer;
    };
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        vi.stubGlobal("fetch", (path: string, init: Init) => {
          if (kept.away) return Promise.reject(new TypeError("Failed to fetch"));
          if (init.body !== undefined) kept.bodies.push(init.body);
          return send(path, init, location.origin);
        }),
      ),
      () =>
        Effect.sync(() => {
          vi.unstubAllGlobals();
          vi.unstubAllEnvs();
        }),
    );
    const post = (path: string, body?: string, origin?: string | null) =>
      Effect.promise(() => send(path, { method: "POST", body }, origin));
    const who = Effect.promise(async () => {
      const answer = await send("/api/account", { method: "GET" }, null);
      return ((await answer.json()) as { readonly address: string | null }).address;
    });
    return { kept, post, who };
  });

const keyOf = (address: string) =>
  SignOnly.privateKey(
    Redacted.make(accounts.find((account) => account.address === address.toLowerCase())!.hex),
  );

/** A wallet with the two accounts, which signs with their keys. */
const walletOf = (approve: TestWallet.Options["approve"] = () => Effect.succeed(true)) => {
  const { transport } = FakeNode.make({ chainId: 1 });
  const signing: Transport.Transport["Service"] = {
    ...transport,
    request: (method, params) =>
      method === "personal_sign"
        ? Signer.signMessage({ raw: (params as [Hex.Hex])[0] }).pipe(
            Effect.provide(keyOf((params as [Hex.Hex, string])[1])),
            Effect.orDie,
          )
        : transport.request(method, params),
  };
  return TestWallet.make({ accounts: [TestSigner.accounts[0]], approve }).pipe(
    Effect.provideService(Transport.Transport, signing),
  );
};

/** A visit: the browser's files are loaded, and the picker and the button are rendered. */
const visit = Effect.gen(function* () {
  const { WalletPicker, SignIn, runtime } = yield* programs<{
    readonly WalletPicker: ComponentType;
    readonly SignIn: ComponentType;
    readonly runtime: { readonly disposeEffect: Effect.Effect<void> };
  }>("guides/sign-in", [
    "app.ts",
    "login.ts",
    "SignIn.tsx",
    "guides/wallet-selection/ethect.tsx",
    "guides/wallet-selection/wallet.ts",
    "guides/wallet-selection/Account.tsx",
    "guides/wallet-selection/WalletPicker.tsx",
  ]);
  yield* Effect.addFinalizer(() => runtime.disposeEffect);
  return (
    <>
      <WalletPicker />
      <SignIn />
    </>
  );
});

describe("guides/sign-in", () => {
  it.live("signs in, says who it is after a reload with no wallet, and signs out", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      yield* Effect.gen(function* () {
        const page = yield* browser({ wallets: [yield* walletOf()] });
        yield* page.render(yield* visit);
        yield* page.click("Test wallet");
        yield* page.shows("Disconnect");
        yield* page.click("Sign in");
        yield* page.shows(`Sign out ${alice}`);
      }).pipe(Effect.scoped);
      assert.match(
        server.kept.cookies[0]!,
        /^__Host-session=[\w-]{36}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=86400; Secure$/,
      );

      const page = yield* browser({});
      yield* page.render(yield* visit);
      yield* page.shows(`Sign out ${alice}`);
      const before = server.kept.jar;
      yield* page.click("Sign out");
      yield* page.shows("Sign in");
      assert.match(server.kept.cookies[1]!, /^__Host-session=; .*Max-Age=0; Secure$/);
      server.kept.jar = before;
      assert.isNull(yield* server.who);
    }),
  );

  it.live("says why nobody is signed in: no wallet, a refusal, a server that is away", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      let approves = false;
      const wallet = yield* walletOf(({ method }) =>
        Effect.sync(() => approves || method !== "personal_sign"),
      );
      const page = yield* browser({ wallets: [wallet] });
      yield* page.render(yield* visit);
      yield* page.click("Sign in");
      yield* page.shows("No wallet is connected");
      yield* page.click("Test wallet");
      yield* page.shows("Disconnect");
      yield* page.click("Sign in");
      yield* page.shows("refused");
      server.kept.away = true;
      yield* page.click("Sign in");
      yield* page.shows("The server did not answer");
      assert.isNull(yield* server.who);

      server.kept.away = false;
      approves = true;
      yield* page.click("Sign in");
      yield* page.shows(`Sign out ${alice}`);
      assert.notInclude(page.text(), "did not answer");
    }),
  );

  it.live("a page that is open at another address says what the server said", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      const prompts: Array<string> = [];
      const wallet = yield* walletOf(({ method }) =>
        Effect.sync(() => {
          prompts.push(method);
          return true;
        }),
      );
      const page = yield* browser({ url: "https://127.0.0.1:3000/", wallets: [wallet] });
      yield* page.render(yield* visit);
      yield* page.click("Test wallet");
      yield* page.shows("Disconnect");
      yield* page.click("Sign in");
      yield* page.shows("Another site asks");
      assert.notInclude(page.text(), "nonce");
      assert.notInclude(prompts, "personal_sign");
      assert.isNull(yield* server.who);
    }),
  );

  it.live("refuses what was used, what is not from the site, and what is no signed message", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      const { signIn } = yield* programs<{
        readonly signIn: Effect.Effect<unknown, unknown, Signer.Signer>;
      }>("guides/sign-in", ["login.ts"]);
      yield* browser({});
      const as = (address: string) => signIn.pipe(Effect.provide(keyOf(address)));

      assert.deepStrictEqual(yield* as(alice), { address: alice });
      const signed = server.kept.bodies.at(-1)!;
      const ofAlice = server.kept.jar;
      const again = yield* server.post("/api/session", signed);
      assert.strictEqual(again.status, 401);

      // Another account takes the place of the first, whose cookie is worth nothing then.
      assert.deepStrictEqual(yield* as(bob), { address: bob });
      const ofBob = server.kept.jar;
      server.kept.jar = ofAlice;
      assert.isNull(yield* server.who);
      server.kept.jar = ofBob;

      const origins = [
        "https://evil.example",
        "null",
        null,
        "http://app.example.com",
        "https://app.example.com.evil.example",
      ];
      for (const origin of origins) {
        for (const path of ["/api/nonce", "/api/session", "/api/sign-out"]) {
          const { status } = yield* server.post(path, signed, origin);
          assert.strictEqual(status, 403, `${path} from ${origin}`);
        }
      }
      const bodies = ["", "null", "{}", "[]", '{"message":1,"signature":"0x"}', '"x"'];
      for (const body of bodies) {
        assert.strictEqual((yield* server.post("/api/session", body)).status, 401, body);
      }
      assert.strictEqual((yield* server.post("/api/other")).status, 404);
      assert.strictEqual(yield* server.who, bob);
    }),
  );

  it.live("refuses a message for another site or another chain, and keeps its nonce", () =>
    Effect.gen(function* () {
      const server = yield* serverOf();
      const given = yield* server.post("/api/nonce");
      const { nonce, chainId } = yield* Effect.promise(
        () => given.json() as Promise<{ readonly nonce: string; readonly chainId: number }>,
      );
      assert.strictEqual(chainId, 1);
      const statusOf = (more: Partial<Siwe.Fields>) =>
        Effect.gen(function* () {
          const domain = "app.example.com";
          const signed = yield* Siwe.signIn({ domain, uri: SITE, chainId, nonce, ...more });
          return (yield* server.post("/api/session", JSON.stringify(signed))).status;
        }).pipe(Effect.provide(keyOf(alice)));
      assert.strictEqual(yield* statusOf({ domain: "evil.example" }), 401);
      assert.strictEqual(yield* statusOf({ chainId: 10 }), 401);
      assert.isNull(yield* server.who);
      assert.strictEqual(yield* statusOf({}), 200);
      assert.strictEqual(yield* server.who, alice);

      const now = Date.now();
      const clock = vi.spyOn(Date, "now");
      yield* Effect.addFinalizer(() => Effect.sync(() => clock.mockRestore()));
      clock.mockReturnValue(now + 86_000_000);
      assert.strictEqual(yield* server.who, alice);
      clock.mockReturnValue(now + 86_500_000);
      assert.isNull(yield* server.who);
    }),
  );

  it.live("on localhost, the cookie needs no https", () =>
    Effect.gen(function* () {
      const server = yield* serverOf("http://localhost:3000");
      yield* server.post("/api/sign-out", undefined, "http://localhost:3000");
      assert.strictEqual(
        server.kept.cookies[0],
        "session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
      );
    }),
  );

  it.effect("stops the request to a server that says nothing for 10 seconds", () =>
    Effect.gen(function* () {
      yield* serverOf();
      const { ask } = yield* programs<{
        readonly ask: (method: string, path: string) => Effect.Effect<unknown>;
      }>("guides/sign-in", ["login.ts"]);
      let signal: AbortSignal | undefined;
      vi.stubGlobal("fetch", (_: string, init: Init) => {
        signal = init.signal;
        return new Promise(() => {});
      });
      const asking = yield* Effect.forkChild(Effect.exit(ask("POST", "/api/nonce")));
      yield* Effect.yieldNow;
      yield* TestClock.adjust("9 seconds");
      assert.isFalse(signal!.aborted);
      yield* TestClock.adjust("1 seconds");
      assert.isTrue(Exit.isFailure(yield* Fiber.join(asking)));
      assert.isTrue(signal!.aborted);
    }),
  );
});
