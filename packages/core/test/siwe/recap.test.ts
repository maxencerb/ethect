import { assert, describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import type { Address } from "../../src/index.ts";
import { Recap, Siwe } from "../../src/siwe.ts";

/** The first example of ERC-5573: what it grants, with its URI and its sentences as written there. */
const example: Recap.Recap = {
  att: {
    "https://example.com": { "example/append": [], "example/read": [], "other/action": [] },
    "my:resource:uri.1": { "example/append": [], "example/delete": [] },
    "my:resource:uri.2": { "example/append": [] },
    "my:resource:uri.3": { "example/append": [] },
  },
};
const exampleMessage = `example.com wants you to sign in with your Ethereum account:
0x0000000000000000000000000000000000000000

I further authorize the stated URI to perform the following actions on my behalf: (1) 'example': 'append', 'read' for 'https://example.com'. (2) 'other': 'action' for 'https://example.com'. (3) 'example': 'append', 'delete' for 'my:resource:uri.1'. (4) 'example': 'append' for 'my:resource:uri.2'. (5) 'example': 'append' for 'my:resource:uri.3'.

URI: did:key:example
Version: 1
Chain ID: 1
Nonce: mynonce1
Issued At: 2022-06-21T12:00:00.000Z
Resources:
- urn:recap:eyJhdHQiOnsiaHR0cHM6Ly9leGFtcGxlLmNvbSI6eyJleGFtcGxlL2FwcGVuZCI6W10sImV4YW1wbGUvcmVhZCI6W10sIm90aGVyL2FjdGlvbiI6W119LCJteTpyZXNvdXJjZTp1cmkuMSI6eyJleGFtcGxlL2FwcGVuZCI6W10sImV4YW1wbGUvZGVsZXRlIjpbXX0sIm15OnJlc291cmNlOnVyaS4yIjp7ImV4YW1wbGUvYXBwZW5kIjpbXX0sIm15OnJlc291cmNlOnVyaS4zIjp7ImV4YW1wbGUvYXBwZW5kIjpbXX19LCJwcmYiOltdfQ`;

/** Its second example. The URI there names another proof than its JSON does: this is the URI's. */
const pictures: Recap.Recap = {
  att: {
    "https://example.com/pictures/": {
      "crud/delete": [{}],
      "crud/update": [{}],
      "other/action": [{}],
    },
    "mailto:username@example.com": {
      "msg/receive": [{ max_count: 5, templates: ["newsletter", "marketing"] }],
      "msg/send": [{ to: "someone@email.com" }, { to: "joe@email.com" }],
    },
  },
  prf: ["zdj7Wj6FNS4rUUbsiJvjjxcsNqZdDCSiYR8sKQXfoPfpSZuAw"],
};
const picturesUri =
  "urn:recap:eyJhdHQiOnsiaHR0cHM6Ly9leGFtcGxlLmNvbS9waWN0dXJlcy8iOnsiY3J1ZC9kZWxldGUiOlt7fV0sImNydWQvdXBkYXRlIjpbe31dLCJvdGhlci9hY3Rpb24iOlt7fV19LCJtYWlsdG86dXNlcm5hbWVAZXhhbXBsZS5jb20iOnsibXNnL3JlY2VpdmUiOlt7Im1heF9jb3VudCI6NSwidGVtcGxhdGVzIjpbIm5ld3NsZXR0ZXIiLCJtYXJrZXRpbmciXX1dLCJtc2cvc2VuZCI6W3sidG8iOiJzb21lb25lQGVtYWlsLmNvbSJ9LHsidG8iOiJqb2VAZW1haWwuY29tIn1dfX0sInByZiI6WyJ6ZGo3V2o2Rk5TNHJVVWJzaUp2amp4Y3NOcVpkRENTaVlSOHNLUVhmb1BmcFNadUF3Il19";

const PREAMBLE =
  "I further authorize the stated URI to perform the following actions on my behalf:";

/** A ReCap of any JSON, as someone else could write it. */
const uriOf = (json: unknown, encoding: "base64" | "base64url" = "base64url") =>
  `urn:recap:${Buffer.from(typeof json === "string" ? json : JSON.stringify(json)).toString(encoding)}`;

const files: Recap.Recap = { att: { "https://api.example.com": { "files/read": [{}] } } };

/** A sign-in, but for what a ReCap adds to it. */
const least = {
  domain: "example.com",
  address: `0x${"00".repeat(20)}` as Address.Address,
  uri: "https://example.com",
  chainId: 1,
  nonce: "mynonce1",
};

describe("Recap.encode and Recap.decode", () => {
  it.effect("write and read the example of ERC-5573", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Recap.encode(pictures), picturesUri);
      assert.deepStrictEqual(yield* Recap.decode(picturesUri), pictures);
    }),
  );

  it.effect("write the keys of every object in order, whatever order they are given in", () =>
    Effect.gen(function* () {
      const shuffled: Recap.Recap = {
        prf: pictures.prf!,
        att: {
          "mailto:username@example.com": {
            "msg/send": [{ to: "someone@email.com" }, { to: "joe@email.com" }],
            "msg/receive": [{ templates: ["newsletter", "marketing"], max_count: 5 }],
          },
          "https://example.com/pictures/": {
            "other/action": [{}],
            "crud/update": [{}],
            "crud/delete": [{}],
          },
        },
      };
      assert.strictEqual(yield* Recap.encode(shuffled), picturesUri);
      // by byte, and not as the numbers a JavaScript object puts first
      const numbered = yield* Recap.encode({ att: { "a:b": { "a/b": [{ 2: 1, 10: 1, a: 1 }] } } });
      assert.strictEqual(numbered, uriOf('{"att":{"a:b":{"a/b":[{"10":1,"2":1,"a":1}]}}}'));
    }),
  );

  it.effect("leave out an empty list of proofs", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Recap.encode({ ...files, prf: [] }), yield* Recap.encode(files));
      assert.deepStrictEqual(yield* Recap.decode(uriOf({ ...files, prf: [] })), files);
    }),
  );

  it.effect("read what a wallet over WalletConnect is asked to sign", () =>
    Effect.gen(function* () {
      // Its resource is no URI, and its base64 is the other alphabet, with no padding.
      const eip155 = {
        att: {
          eip155: { "request/eth_sendTransaction": [{ chains: ["eip155:1"], note: "~~~???" }] },
        },
      };
      const uri = uriOf(eip155, "base64");
      assert.match(uri, /[+/]/);
      assert.deepStrictEqual(yield* Recap.decode(uri), eip155);
      assert.deepStrictEqual(yield* Recap.decode(uri.replace(/=+$/, "")), eip155);
      assert.strictEqual(
        Recap.statement(eip155),
        `${PREAMBLE} (1) 'request': 'eth_sendTransaction' for 'eip155'.`,
      );
    }),
  );

  it.effect("fail on what grants nothing, or is not written as an action", () =>
    Effect.gen(function* () {
      const wrong: ReadonlyArray<Recap.Recap> = [
        { att: {} },
        { att: { "https://example.com": {} } },
        { att: { "": { "files/read": [{}] } } },
        { att: { "https://example.com": { read: [{}] } } },
        { att: { "https://example.com": { "files/read/all": [{}] } } },
        { att: { "https://example.com": { "files/re'ad": [{}] } } },
      ];
      for (const recap of wrong) {
        const written = yield* Effect.flip(Recap.encode(recap));
        assert.strictEqual(written._tag, "RecapError");
        const read = yield* Effect.flip(Recap.decode(uriOf(recap)));
        assert.strictEqual(read.message, written.message);
      }
    }),
  );

  it.effect("hold a restriction of 100 levels, and no more", () =>
    Effect.gen(function* () {
      const levels = (count: number): Recap.Recap => {
        let restriction = {};
        for (let level = 1; level < count; level++) restriction = { inner: restriction };
        return { att: { "https://example.com": { "files/read": [restriction] } } };
      };
      const uri = yield* Recap.encode(levels(100));
      assert.deepStrictEqual(yield* Recap.decode(uri), levels(100));
      assert.match((yield* Effect.flip(Recap.encode(levels(101)))).message, /100 levels/);
      assert.match((yield* Effect.flip(Recap.decode(uriOf(levels(101))))).message, /100 levels/);
    }),
  );

  it.effect("fail on a URI that holds no ReCap", () =>
    Effect.gen(function* () {
      const wrong = [
        "https://example.com",
        "urn:recap:",
        "urn:recap:!!!",
        uriOf("not json"),
        uriOf({}),
        uriOf({ att: { "https://example.com": { "files/read": {} } } }),
        uriOf({ att: { "https://example.com": { "files/read": ["now"] } } }),
        uriOf({ ...files, prf: [1] }),
        uriOf(`{"att":{"a:b":{"c/d":[{"e":${"[".repeat(20_000)}${"]".repeat(20_000)}}]}}}`),
      ];
      for (const uri of wrong) {
        assert.strictEqual((yield* Effect.flip(Recap.decode(uri)))._tag, "RecapError", uri);
      }
    }),
  );
});

describe("Recap.statement", () => {
  it("is written in one pass, however many actions there are", () => {
    const actions = Object.fromEntries(
      Array.from({ length: 100_000 }, (_, index) => [`files/a${index}`, []]),
    );
    const started = performance.now();
    assert.include(Recap.statement({ att: { "https://example.com": actions } }), "'a99999'");
    assert.isBelow(performance.now() - started, 5_000);
  });

  it("is the sentences of ERC-5573, after your own", () => {
    const sentences = `${PREAMBLE} (1) 'crud': 'delete', 'update' for 'https://example.com/pictures/'. (2) 'other': 'action' for 'https://example.com/pictures/'. (3) 'msg': 'receive', 'send' for 'mailto:username@example.com'.`;
    assert.strictEqual(Recap.statement(pictures), sentences);
    assert.strictEqual(Recap.statement(pictures, "Sign in."), `Sign in. ${sentences}`);
    assert.strictEqual(Recap.statement(pictures, ""), sentences);
  });
});

describe("Recap.fields and Recap.of", () => {
  it.effect("read the message of ERC-5573", () =>
    Effect.gen(function* () {
      const message = yield* Siwe.parse(exampleMessage);
      assert.deepStrictEqual(yield* Recap.of(message), Option.some(example));
    }),
  );

  it.effect("grant in a message, and read it back", () =>
    Effect.gen(function* () {
      const own = { statement: "Sign in to Example.", resources: ["https://example.com/tos"] };
      const granting = yield* Recap.fields(pictures, own);
      const message = yield* Siwe.make({ ...least, ...granting });
      const read = yield* Siwe.parse(message.text);
      assert.deepStrictEqual(read.resources, ["https://example.com/tos", picturesUri]);
      assert.isTrue(read.statement!.startsWith("Sign in to Example. I further authorize"));
      assert.deepStrictEqual(yield* Recap.of(read), Option.some(pictures));
    }),
  );

  it.effect("say the grants in the order the URI has them", () =>
    Effect.gen(function* () {
      const granting = yield* Recap.fields({
        att: { "z:z": { "b/b": [{}], "a/a": [{}] }, "a:a": { "a/a": [{}] } },
      });
      assert.strictEqual(
        granting.statement,
        `${PREAMBLE} (1) 'a': 'a' for 'a:a'. (2) 'a': 'a' for 'z:z'. (3) 'b': 'b' for 'z:z'.`,
      );
      assert.isTrue(Option.isSome(yield* Recap.of(granting)));
    }),
  );

  it.effect("find none in a message that grants nothing", () =>
    Effect.gen(function* () {
      assert.isTrue(Option.isNone(yield* Recap.of({})));
      assert.isTrue(Option.isNone(yield* Recap.of({ resources: ["https://example.com"] })));
    }),
  );

  it.effect("fail when the user was not told what is granted", () =>
    Effect.gen(function* () {
      const { statement, resources } = yield* Recap.fields(files);
      const wrong = [
        { resources },
        { statement: "Sign in to Example.", resources },
        { statement: statement.replace("'read'", "'list'"), resources },
        { statement: `${statement} Or not.`, resources },
        { statement, resources: [...resources, "https://example.com"] },
        { statement, resources: ["urn:recap:!!!"] },
      ];
      for (const message of wrong) {
        assert.strictEqual((yield* Effect.flip(Recap.of(message)))._tag, "RecapError");
      }
      const twice = yield* Effect.flip(Recap.fields(files, { resources }));
      assert.strictEqual(
        twice.message,
        "A message holds one ReCap: use Recap.merge to make one of two",
      );
    }),
  );
});

describe("Recap.merge", () => {
  it("grants what both grant, as the example of ERC-5573", () => {
    const merged = Recap.merge(
      { att: { "https://example1.com": { "crud/read": [{}] } }, prf: ["bafyexample1"] },
      {
        att: {
          "https://example1.com": { "crud/update": [{ max_times: 1 }] },
          "https://example2.com": { "crud/delete": [{}] },
        },
        prf: ["bafyexample2"],
      },
    );
    assert.deepStrictEqual(merged, {
      att: {
        "https://example1.com": { "crud/read": [{}], "crud/update": [{ max_times: 1 }] },
        "https://example2.com": { "crud/delete": [{}] },
      },
      prf: ["bafyexample1", "bafyexample2"],
    });
  });

  it("keeps once what both say, and every restriction that differs", () => {
    assert.deepStrictEqual(Recap.merge(pictures, pictures), pictures);
    const upTo = (max: number): Recap.Recap => ({ att: { "a:b": { "a/b": [{ max }] } } });
    assert.deepStrictEqual(Recap.merge(upTo(1), upTo(2)), {
      att: { "a:b": { "a/b": [{ max: 1 }, { max: 2 }] } },
    });
  });

  it.effect("takes a resource by any name, and touches nothing else", () =>
    Effect.gen(function* () {
      const uri = uriOf('{"att":{"__proto__":{"files/read":[{}]},"a:b":{"files/read":[{}]}}}');
      const hostile = yield* Recap.decode(uri);
      const merged = Recap.merge(files, hostile);
      assert.isUndefined(({} as Record<string, unknown>)["files/read"]);
      // what is granted is said, whatever its name
      assert.include(Recap.statement(merged), "'files': 'read' for '__proto__'");
      assert.deepStrictEqual(yield* Recap.decode(yield* Recap.encode(merged)), merged);
    }),
  );
});
