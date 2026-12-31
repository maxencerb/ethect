import { assert, describe, it } from "@effect/vitest";
import { Duration, Effect, Schema } from "effect";
import { type Address, Connection } from "../../src/index.ts";

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;

const disconnected: Connection.State = { _tag: "Disconnected" };
const reconnecting: Connection.Reconnecting = {
  _tag: "Reconnecting",
  wallet: "io.metamask",
  accounts: [alice, bob],
  chainId: 8453,
};
const connected: Connection.Connected = {
  ...reconnecting,
  _tag: "Connected",
  accounts: [alice, bob],
};

/** What a browser gives back in `document.cookie`, and sends as `Cookie`: the name and the value. */
const kept = (cookie: string) => cookie.split("; ")[0]!;

/** The attributes of a cookie, after its name and value. */
const attributes = (cookie: string) => cookie.split("; ").slice(1);

/** The value of a stored connection, percent-encoded as `toCookie` writes it. */
const value = encodeURIComponent(Connection.toJson(connected));

/** Puts the `location` of a page of that protocol on `globalThis`, for as long as the scope. */
const at = (protocol: string | undefined) =>
  Effect.acquireRelease(
    Effect.sync(() => Object.assign(globalThis, { location: { protocol } })),
    () => Effect.sync(() => void Reflect.deleteProperty(globalThis, "location")),
  );

describe("Connection.toCookie", () => {
  it("is toJson, percent-encoded, under `connection`, kept a year by the whole site", () => {
    assert.strictEqual(
      Connection.toCookie(connected),
      `connection=${value}; Path=/; Max-Age=31536000; SameSite=Lax`,
    );
    assert.strictEqual(
      Connection.toCookie(disconnected),
      "connection=%7B%22v%22%3A1%7D; Path=/; Max-Age=31536000; SameSite=Lax",
    );
  });

  it("is for the site around the page with `partitioned`, whatever the other options say", () => {
    const partitioned = `connection=${value}; Path=/; Max-Age=31536000; SameSite=None; Secure; Partitioned`;
    assert.strictEqual(Connection.toCookie(connected, { partitioned: true }), partitioned);
    assert.strictEqual(
      Connection.toCookie(connected, { partitioned: true, sameSite: "lax", secure: false }),
      partitioned,
    );
    assert.strictEqual(
      Connection.toCookie(connected, { partitioned: false }),
      Connection.toCookie(connected),
    );
  });

  it("takes defaults for options that a caller without types cannot write", () => {
    const cookie = Connection.toCookie(connected);
    for (const options of [
      { path: Symbol() },
      { domain: Symbol() },
      { sameSite: "constructor" },
      null,
    ]) {
      assert.strictEqual(Connection.toCookie(connected, options as never), cookie);
    }
  });

  it("writes a state that cannot be stored as disconnected", () => {
    const options = { name: "wallet", secure: true };
    for (const state of [null, { ...connected, accounts: null }, { ...connected, chainId: 1n }]) {
      assert.strictEqual(
        Connection.toCookie(state as never, options),
        Connection.toCookie(disconnected, options),
      );
    }
  });

  it("writes each option as its attribute", () => {
    const cookie = Connection.toCookie(connected, {
      name: "wallet",
      maxAge: "30 days",
      path: "/app",
      domain: "example.com",
      secure: true,
      sameSite: "strict",
    });
    assert.strictEqual(
      cookie,
      `wallet=${value}; Path=/app; Domain=example.com; Max-Age=2592000; SameSite=Strict; Secure`,
    );
    // no script could read an HttpOnly cookie: it is never one
    assert.notInclude(cookie.toLowerCase(), "httponly");
  });

  it("takes as maxAge what a Duration takes, in whole seconds", () => {
    const maxAge = (input: Duration.Input) =>
      attributes(Connection.toCookie(connected, { maxAge: input }))[1];
    assert.strictEqual(maxAge("1 hour"), "Max-Age=3600");
    assert.strictEqual(maxAge(Duration.days(7)), "Max-Age=604800");
    assert.strictEqual(maxAge(90_500), "Max-Age=90");
    assert.strictEqual(maxAge([2, 0]), "Max-Age=2");
    // nothing: the browser forgets the cookie at once
    assert.strictEqual(maxAge(0), "Max-Age=0");
    // what is no finite duration is the default, a year
    assert.strictEqual(maxAge(Duration.infinity), "Max-Age=31536000");
    assert.strictEqual(maxAge("soon" as never), "Max-Age=31536000");
    assert.strictEqual(maxAge(Number.NaN), "Max-Age=31536000");
    assert.strictEqual(maxAge(Symbol("a year") as never), "Max-Age=31536000");
  });

  it("is Secure with SameSite=None, which a browser refuses otherwise", () => {
    assert.deepStrictEqual(attributes(Connection.toCookie(connected, { sameSite: "none" })), [
      "Path=/",
      "Max-Age=31536000",
      "SameSite=None",
      "Secure",
    ]);
    assert.deepStrictEqual(attributes(Connection.toCookie(connected, { sameSite: "lax" })), [
      "Path=/",
      "Max-Age=31536000",
      "SameSite=Lax",
    ]);
    // what is none of the three is the default
    assert.include(Connection.toCookie(connected, { sameSite: "None" as never }), "SameSite=Lax");
  });

  it.effect("is Secure on a page of https, unless the app says otherwise", () =>
    Effect.gen(function* () {
      const isSecure = (options?: Connection.CookieOptions) =>
        attributes(Connection.toCookie(connected, options)).includes("Secure");
      // a server has no page: it says so itself
      assert.isFalse(isSecure());
      yield* at("https:");
      assert.isTrue(isSecure());
      assert.isTrue(isSecure({ secure: undefined as never }));
      // a site that is served on http too: a browser gives that page no Secure cookie
      assert.isFalse(isSecure({ secure: false }));
      assert.isTrue(isSecure({ secure: false, sameSite: "none" }));
      for (const protocol of ["http:", "file:", "about:", undefined]) {
        yield* at(protocol);
        assert.isFalse(isSecure(), protocol);
        assert.isTrue(isSecure({ secure: true }), protocol);
      }
    }).pipe(Effect.scoped),
  );

  it("leaves out a path or a domain that would break the cookie", () => {
    const broken = ["/app; HttpOnly", "/a b", "/app\r\nSet-Cookie: admin=1", "/caf\u00e9", ""];
    for (const text of broken) {
      assert.deepStrictEqual(
        attributes(Connection.toCookie(connected, { path: text, domain: text })),
        ["Path=/", "Max-Age=31536000", "SameSite=Lax"],
      );
    }
  });

  it("encodes a name as it encodes the value, so that no name breaks the cookie", () => {
    const name = "my wallet; Domain=evil.example";
    const cookie = Connection.toCookie(connected, { name });
    assert.strictEqual(kept(cookie), `my%20wallet%3B%20Domain%3Devil.example=${value}`);
    assert.lengthOf(attributes(cookie), 3);
    assert.deepStrictEqual(Connection.fromCookie(kept(cookie), { name }), reconnecting);
    // a name that cannot be written is the default one
    for (const unwritable of ["", String.fromCharCode(0xd83d)]) {
      assert.strictEqual(
        Connection.toCookie(connected, { name: unwritable }),
        Connection.toCookie(connected),
      );
    }
  });

  // A browser drops a cookie whose name and value are longer than 4,096 bytes, and says nothing.
  it("has the first accounts of a wallet that gives too many for a browser to keep", () => {
    const accounts = (count: number) =>
      Array.from(
        { length: count },
        (_, index) => `0x${index.toString(16).padStart(40, "a")}` as Address.Address,
      ) as unknown as Connection.Connected["accounts"];
    const stored = (count: number, name?: string) => {
      const state = { ...connected, accounts: accounts(count) };
      const cookie = Connection.toCookie(state, name === undefined ? {} : { name });
      const read = Connection.fromCookie(cookie, name === undefined ? {} : { name });
      return { length: kept(cookie).length, read };
    };
    // all of them, for as long as they fit
    assert.deepInclude(stored(70).read, { accounts: accounts(70) });
    for (const [count, name] of [
      [79, undefined],
      [500, undefined],
      [80, "a-longer-name-than-that-of-the-default"],
    ] as const) {
      const { length, read } = stored(count, name);
      assert.isAtMost(length, 4096);
      // not one less than what fits: an account takes 51 bytes
      assert.isAbove(length, 4096 - 51);
      const some = "accounts" in read ? read.accounts : [];
      assert.deepStrictEqual(some, accounts(count).slice(0, some.length));
      assert.strictEqual(read._tag, "Reconnecting");
    }
    // the longest that a browser keeps is written whole, and one more character is not
    const rest = 4096 - stored(70, "n").length;
    for (const [longer, held] of [
      [0, 70],
      [1, 69],
    ] as const) {
      const { read } = stored(70, "n".repeat(1 + rest + longer));
      assert.lengthOf("accounts" in read ? read.accounts : [], held);
    }
  });

  it("forgets a wallet whose id alone is too long to keep, and never the text before it", () => {
    const wallet = "a".repeat(4096);
    const states: ReadonlyArray<Connection.State> = [
      { ...connected, wallet },
      { ...reconnecting, asked: wallet },
      { _tag: "Disconnected", left: wallet },
    ];
    for (const state of states) {
      assert.strictEqual(Connection.toCookie(state), Connection.toCookie(disconnected));
    }
  });

  it("holds whatever a wallet calls itself, and nothing that ends the value", () => {
    const names = [
      "io.metamask",
      "a wallet; Max-Age=0",
      'quotes " and \\ and =',
      "100%",
      "%7B",
      "caf\u00e9 \u{1f98a}",
      // half of a pair: what `encodeURIComponent` alone throws on
      `lone ${String.fromCharCode(0xd83d)}`,
      "",
    ];
    for (const wallet of names) {
      const state: Connection.State = { ...connected, wallet };
      const cookie = Connection.toCookie(state);
      assert.lengthOf(attributes(cookie), 3, wallet);
      assert.match(kept(cookie), /^connection=[\w\-.!~*'()%]+$/);
      assert.deepStrictEqual(Connection.fromCookie(kept(cookie)), { ...reconnecting, wallet });
    }
  });
});

describe("Connection.fromCookie", () => {
  it("reads every state back: a connection as reconnecting, anything else as disconnected", () => {
    const back = (state: Connection.State) =>
      Connection.fromCookie(kept(Connection.toCookie(state)));
    assert.deepStrictEqual(back(connected), reconnecting);
    assert.deepStrictEqual(back(reconnecting), reconnecting);
    assert.deepStrictEqual(back(disconnected), disconnected);
    assert.deepStrictEqual(back({ _tag: "Connecting", wallet: "io.metamask" }), {
      ...disconnected,
      asked: "io.metamask",
    });
    // and what was read is written as it was
    assert.strictEqual(Connection.toCookie(back(connected)), Connection.toCookie(connected));
  });

  it("finds its cookie among the others, wherever it is", () => {
    const mine = `connection=${value}`;
    const texts = [
      mine,
      `theme=dark; ${mine}`,
      `${mine}; theme=dark`,
      `theme=dark; ${mine}; session=abc=def==; flag`,
      // as some servers and proxies write the header: no space, or more than one
      `theme=dark;${mine};session=abc`,
      `  theme=dark ;   ${mine}  ;session=abc`,
      // a cookie with no name, one with no value
      `=nameless; empty=; ${mine}`,
    ];
    for (const text of texts) assert.deepStrictEqual(Connection.fromCookie(text), reconnecting);
  });

  it("is not fooled by a name that holds its own", () => {
    const mine = `connection=${value}`;
    const other = encodeURIComponent(Connection.toJson({ ...connected, wallet: "another.wallet" }));
    for (const name of [
      "connection2",
      "xconnection",
      "Connection",
      "connection.sig",
      "__Host-connection",
    ]) {
      // alone, it is not the cookie
      assert.deepStrictEqual(Connection.fromCookie(`${name}=${other}`), disconnected);
      // before or after the real one, it changes nothing
      assert.deepStrictEqual(Connection.fromCookie(`${name}=${other}; ${mine}`), reconnecting);
      assert.deepStrictEqual(Connection.fromCookie(`${mine}; ${name}=${other}`), reconnecting);
      // and it is the cookie when it is the name asked for
      assert.strictEqual(
        Connection.fromCookie(`${name}=${other}; ${mine}`, { name })._tag,
        "Reconnecting",
      );
    }
  });

  it("reads the first of two cookies with its name: the one of the closest path", () => {
    const first = Connection.toCookie({ ...connected, chainId: 1 });
    const second = Connection.toCookie({ ...connected, chainId: 10 });
    assert.deepStrictEqual(Connection.fromCookie(`${kept(first)}; ${kept(second)}`), {
      ...reconnecting,
      chainId: 1,
    });
    // also when the first is not a connection: the next one is not looked for
    assert.deepStrictEqual(
      Connection.fromCookie(`connection=garbage; ${kept(second)}`),
      disconnected,
    );
  });

  it("reads a cookie written before the accounts were checksummed: they were lowercase", () => {
    const stored = `{"v":1,"wallet":"io.metamask","accounts":["${alice}","${bob}"],"chainId":8453}`;
    assert.deepStrictEqual(
      Connection.fromCookie(`theme=dark; connection=${encodeURIComponent(stored)}`),
      reconnecting,
    );
  });

  it("reads a cookie the guide's own line wrote before these functions were", () => {
    // document.cookie = `connection=${encodeURIComponent(Connection.toJson(state))}; path=/; \u2026`
    assert.deepStrictEqual(
      Connection.fromCookie(`connection=${encodeURIComponent(Connection.toJson(connected))}`),
      reconnecting,
    );
  });

  it("takes the name it is given", () => {
    const cookie = Connection.toCookie(connected, { name: "wallet" });
    assert.deepStrictEqual(Connection.fromCookie(kept(cookie), { name: "wallet" }), reconnecting);
    assert.deepStrictEqual(Connection.fromCookie(kept(cookie)), disconnected);
    assert.deepStrictEqual(
      Connection.fromCookie(`connection=${value}`, { name: "wallet" }),
      disconnected,
    );
    assert.deepStrictEqual(
      Connection.fromCookie(`connection=${value}`, null as never),
      reconnecting,
    );
    // options that say nothing are the defaults
    assert.deepStrictEqual(Connection.fromCookie(`connection=${value}`, {}), reconnecting);
  });

  it("reads no cookie at all as disconnected", () => {
    for (const nothing of [
      null,
      undefined,
      "",
      " ",
      ";",
      "; ;",
      "theme=dark",
      "connection",
      "connection=",
    ]) {
      assert.deepStrictEqual(Connection.fromCookie(nothing), disconnected, String(nothing));
    }
    // not text at all, from a caller without types
    for (const odd of [
      1,
      {},
      [],
      Symbol("cookie"),
      () => `connection=${value}`,
      [`connection=${value}`],
    ]) {
      assert.deepStrictEqual(Connection.fromCookie(odd as never), disconnected);
    }
  });

  it("reads a cookie that was cut as disconnected, and never throws", () => {
    // every prefix of the value: a browser or a proxy that cut the header anywhere
    for (let length = 0; length < value.length; length++) {
      const state = Connection.fromCookie(`theme=dark; connection=${value.slice(0, length)}`);
      assert.deepStrictEqual(state, disconnected, `cut at ${length}`);
    }
    const cut = [
      // in the middle of an escape, which `decodeURIComponent` alone throws on
      "%",
      "%7",
      "%7B%22v%2",
      `${value.slice(0, value.lastIndexOf("%"))}%`,
      // escapes that are no text: a lone continuation byte, an overlong form, half a character
      "%80",
      "%C0%AF",
      "%E0%A4%A",
      "%FF%FE",
      "%ZZ",
    ];
    for (const text of cut) {
      assert.deepStrictEqual(Connection.fromCookie(`connection=${text}`), disconnected, text);
    }
  });

  it("reads a value that is not percent-encoded as disconnected", () => {
    const json = Connection.toJson(connected);
    const raw = [
      // the JSON itself, as a cookie cannot hold it
      json,
      `"${json}"`,
      // quoted, as some servers write a value they did not encode
      `"${value}"`,
      // encoded in another way
      Buffer.from(json).toString("base64"),
      json.replaceAll('"', "%22"),
      `${value} `.replace("%7B", "{"),
    ];
    for (const text of raw) {
      assert.deepStrictEqual(Connection.fromCookie(`connection=${text}`), disconnected, text);
    }
  });

  it("reads a forged value as what it is worth: a hint, or nothing", () => {
    const forged = (stored: unknown) =>
      Connection.fromCookie(`connection=${encodeURIComponent(JSON.stringify(stored))}`);
    const stored = JSON.parse(Connection.toJson(connected)) as Record<string, unknown>;
    // anyone can write any address: it reads as `Reconnecting`, never as `Connected`
    assert.deepStrictEqual(forged({ ...stored, accounts: [bob] }), {
      ...reconnecting,
      accounts: [bob],
    });
    assert.deepStrictEqual(forged({ ...stored, _tag: "Connected" }), reconnecting);
    // and what is not a stored connection is nothing
    const nothing = [
      { ...stored, v: 2 },
      { ...stored, accounts: [alice, "0x1234"] },
      { ...stored, accounts: alice },
      { ...stored, chainId: "1" },
      { ...stored, wallet: 1 },
      connected,
      [stored],
      null,
      "Connected",
    ];
    for (const value of nothing) assert.deepStrictEqual(forged(value), disconnected);
    const text = (json: string) => Connection.fromCookie(`connection=${encodeURIComponent(json)}`);
    assert.deepStrictEqual(
      text('{"v":1,"__proto__":{"wallet":"x","accounts":[],"chainId":1}}'),
      disconnected,
    );
    assert.deepStrictEqual(text(`${"[".repeat(10_000)}${"]".repeat(10_000)}`), disconnected);
    assert.deepStrictEqual(text("{"), disconnected);
  });

  it.prop(
    "gives a state for any text, and never throws",
    [Schema.String, Schema.String],
    ([text, name]) => {
      for (const cookies of [text, `connection=${text}`, `${text}; connection=${value}`]) {
        const state = Connection.fromCookie(cookies, { name });
        assert.include(["Disconnected", "Reconnecting"], state._tag);
      }
      assert.isString(Connection.toCookie(connected, { name, path: text, domain: text }));
    },
  );

  it.prop(
    "reads back any connection it wrote, under any name",
    [
      Schema.String,
      Schema.String,
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 ** 32 })),
    ],
    ([wallet, name, chainId]) => {
      const state: Connection.State = { _tag: "Connected", wallet, accounts: [bob], chainId };
      const cookie = Connection.toCookie(state, { name });
      assert.lengthOf(attributes(cookie), 3);
      // between two cookies whose names no name is written as: a `/` is always encoded
      assert.deepStrictEqual(Connection.fromCookie(`/a=1; ${kept(cookie)}; /b=2`, { name }), {
        ...state,
        _tag: "Reconnecting",
      });
    },
  );
});
