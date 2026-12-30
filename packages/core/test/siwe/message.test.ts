import { SiweMessage } from "@signinwithethereum/siwe";
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Result, Schema } from "effect";
import { TestClock } from "effect/testing";
import { createSiweMessage, parseSiweMessage } from "viem/siwe";
import { Address } from "../../src/index.ts";
import { Siwe } from "../../src/siwe.ts";
import { cases } from "../harness/night.ts";
import * as Vectors from "./vectors/index.ts";

const alice = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2" as Address.Address;
const at = (iso: string) => DateTime.makeUnsafe(iso);

/** The least a message says, and when. */
const least: Siwe.Fields = {
  domain: "example.com",
  address: alice,
  uri: "https://example.com/login",
  chainId: 1,
  nonce: "32891756",
  issuedAt: at("2021-09-30T16:25:24Z"),
};
/** The most it says. */
const most: Siwe.Fields = {
  ...least,
  scheme: "https",
  statement: "I accept the ExampleOrg Terms of Service: https://example.com/tos",
  expirationTime: at("2021-09-30T16:35:24Z"),
  notBefore: at("2021-09-30T16:25:00Z"),
  requestId: "login-42",
  resources: [
    "ipfs://bafybeiemxf5abjwjbikoz4mc3a3dla6ual3jsgpdr4cjr3oz3evfyavhwq/",
    "https://example.com/my-web2-claim.json",
  ],
};

/** What a read message says, with its times as text: as the vectors of the reference write it. */
const written = (message: Siwe.Message) =>
  JSON.parse(
    JSON.stringify({ ...message, text: undefined, address: Address.checksum(message.address) }),
  ) as unknown;

/** The field a text is refused for, or that it is read. */
const refusal = (text: string) =>
  Result.match(Siwe.parseResult(text), {
    onFailure: ({ field }) => field,
    onSuccess: () => "read" as const,
  });

/** The reference warns on the console of an address with no checksum. */
const quietly = <A>(run: () => A): A => {
  const { warn } = console;
  console.warn = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
  }
};

/** What the reference reads a text as, when it does. */
const reference = (text: string): SiweMessage | undefined => {
  try {
    return quietly(() => new SiweMessage(text));
  } catch {
    return undefined;
  }
};

describe("Siwe.make", () => {
  it.effect("writes the examples of EIP-4361", () =>
    Effect.gen(function* () {
      const { statement, resources } = most;
      const example = { ...least, statement, resources };
      const rest = [
        "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
        "",
        "I accept the ExampleOrg Terms of Service: https://example.com/tos",
        "",
        "URI: https://example.com/login",
        "Version: 1",
        "Chain ID: 1",
        "Nonce: 32891756",
        "Issued At: 2021-09-30T16:25:24.000Z",
        "Resources:",
        "- ipfs://bafybeiemxf5abjwjbikoz4mc3a3dla6ual3jsgpdr4cjr3oz3evfyavhwq/",
        "- https://example.com/my-web2-claim.json",
      ].join("\n");
      const wants = "wants you to sign in with your Ethereum account:";
      const texts = yield* Effect.forEach(
        [example, { ...example, domain: "example.com:3388" }, { ...example, scheme: "https" }],
        (fields) => Effect.map(Siwe.make(fields), ({ text }) => text),
      );
      assert.deepStrictEqual(texts, [
        `example.com ${wants}\n${rest}`,
        `example.com:3388 ${wants}\n${rest}`,
        `https://example.com ${wants}\n${rest}`,
      ]);
    }),
  );

  it.effect("gives back the fields it was given, with the text and the version", () =>
    Effect.gen(function* () {
      for (const fields of [least, most]) {
        const { text, version, ...message } = yield* Siwe.make(fields);
        assert.strictEqual(version, "1");
        assert.deepStrictEqual(message, fields as typeof message);
        assert.deepStrictEqual(yield* Siwe.parse(text), { text, version, ...message });
      }
    }),
  );

  it.effect("is issued now, by the Clock, when it does not say when", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-01-31T12:00:00.123Z"));
      const { issuedAt: _, ...fields } = least;
      const { text } = yield* Siwe.make(fields);
      assert.include(text, "Issued At: 2026-01-31T12:00:00.123Z");
    }),
  );

  it.effect("writes a time in a zone as the moment it is", () =>
    Effect.gen(function* () {
      const paris = DateTime.makeZonedUnsafe("2026-01-31T12:00:00Z", { timeZone: "Europe/Paris" });
      const { text } = yield* Siwe.make({ ...least, issuedAt: paris });
      assert.include(text, "Issued At: 2026-01-31T12:00:00.000Z");
    }),
  );

  it.effect("writes a statement and a request id that are empty, as viem does", () =>
    Effect.gen(function* () {
      const empty = { ...least, statement: "", requestId: "" };
      const { text, version: _, ...message } = yield* Siwe.make(empty);
      assert.deepStrictEqual(message, empty as typeof message);
      assert.strictEqual(
        text,
        createSiweMessage({
          domain: least.domain,
          address: Address.checksum(alice),
          uri: least.uri,
          version: "1",
          chainId: least.chainId,
          nonce: least.nonce,
          statement: "",
          requestId: "",
          issuedAt: new Date("2021-09-30T16:25:24Z"),
        }),
      );
      assert.deepStrictEqual((yield* Siwe.make({ ...least, resources: [] })).resources, []);
    }),
  );

  it.effect("leaves out a field that is undefined, or null in an answer", () =>
    Effect.gen(function* () {
      const nothing = { statement: null, requestId: null, scheme: null } as never as {};
      const { text } = yield* Siwe.make(least);
      assert.strictEqual((yield* Siwe.make({ ...least, ...nothing })).text, text);
      const undefinedOnes = { statement: undefined, requestId: undefined, scheme: undefined };
      assert.strictEqual((yield* Siwe.make({ ...least, ...undefinedOnes })).text, text);
    }),
  );

  it.effect("fails on a field that EIP-4361 cannot write, and says which", () =>
    Effect.gen(function* () {
      const wrong: ReadonlyArray<readonly [Partial<Siwe.Fields>, Siwe.Malformed["field"]]> = [
        [{ domain: "" }, "domain"],
        [{ domain: "https://example.com" }, "domain"],
        [{ domain: "example.com/login" }, "domain"],
        [{ domain: "example.com\n" }, "domain"],
        [{ domain: "[::1:2:3:4:5:6:7:8]" }, "domain"],
        [{ domain: "[1:2:3:4::5:6:7:8]" }, "domain"],
        [{ scheme: "1http" }, "scheme"],
        [{ scheme: "https://" }, "scheme"],
        [{ address: "0x1234" as Address.Address }, "address"],
        [{ statement: "Two\nlines" }, "statement"],
        // a statement that would write the lines after it
        [{ statement: "Hi\n\nURI: https://evil.example" }, "statement"],
        [{ statement: "Déjà vu" }, "statement"],
        [{ statement: 'Say "yes"' }, "statement"],
        [{ uri: "example.com" }, "uri"],
        [{ uri: "https://example.com/a b" }, "uri"],
        [{ uri: "https://example.com\nVersion: 1" }, "uri"],
        [{ chainId: 1.5 }, "chainId"],
        [{ chainId: -1 }, "chainId"],
        [{ chainId: Number.NaN }, "chainId"],
        [{ nonce: "1234567" }, "nonce"],
        [{ nonce: "1234-5678" }, "nonce"],
        [{ requestId: "a/b" }, "requestId"],
        [{ requestId: "a b" }, "requestId"],
        [{ resources: ["https://example.com", "not a uri"] }, "resources"],
        [{ resources: ["https://a.example\n- https://b.example"] }, "resources"],
      ];
      for (const [fields, field] of wrong) {
        const error = yield* Effect.flip(Siwe.make({ ...least, ...fields }));
        assert.strictEqual(error._tag, "SiweMalformed");
        assert.strictEqual(error.field, field, JSON.stringify(fields));
      }
    }),
  );

  it.effect("fails on a field that never came, or came as another kind of value", () =>
    Effect.gen(function* () {
      for (const fields of [null, undefined]) {
        assert.instanceOf(yield* Effect.flip(Siwe.make(fields as never)), Siwe.Malformed);
      }
      // What a page reads of an answer that is an error: `const { nonce } = await answer.json()`.
      const answer = JSON.parse('{ "refused": "Too many requests", "at": "2026-01-31T12:00:00Z" }');
      const never = yield* Effect.flip(Siwe.make({ ...least, nonce: answer.nonce }));
      assert.strictEqual(
        never.message,
        "The nonce of a sign-in message is 8 letters and digits or more: got undefined",
      );
      const wrong: ReadonlyArray<readonly [Siwe.Malformed["field"], ReadonlyArray<unknown>]> = [
        ["domain", [undefined, null, 1]],
        ["address", [undefined, null, 1, ""]],
        ["uri", [undefined, null, new URL("https://example.com")]],
        [
          "chainId",
          [undefined, null, {}, "1", "01", 1n, [1], Symbol.iterator, 1.5, -1, Number.NaN],
        ],
        ["nonce", [undefined, null, 12_345_678, {}]],
        ["statement", [1, {}]],
        ["scheme", [1]],
        ["requestId", [42]],
        ["resources", ["https://example.com", [undefined], [1]]],
        ["issuedAt", [answer.at, new Date()]],
        ["expirationTime", [answer.at, new Date()]],
        ["notBefore", [answer.at]],
      ];
      for (const [field, values] of wrong) {
        for (const value of values) {
          const error = yield* Effect.flip(Siwe.make({ ...least, [field]: value }));
          assert.instanceOf(error, Siwe.Malformed);
          assert.strictEqual(error.field, field, `${field} ${String(value)}`);
        }
      }
    }),
  );

  it.effect("refuses an address whose checksum is wrong, and takes it in any other case", () =>
    Effect.gen(function* () {
      const checksummed = Address.checksum(alice);
      const typo = checksummed.replace("C02a", "c02A") as Address.Address;
      const error = yield* Effect.flip(Siwe.make({ ...least, address: typo }));
      assert.strictEqual(error.field, "address");
      const { text } = yield* Siwe.make(least);
      const same = yield* Siwe.make({
        ...least,
        address: checksummed as string as Address.Address,
      });
      assert.strictEqual(same.text, text);
    }),
  );

  it.effect("says what the field is made of, and what it got", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Siwe.make({ ...least, domain: "https://example.com" }));
      assert.strictEqual(
        error.message,
        'The domain of a sign-in message is a host with an optional port, such as app.example.com or localhost:3000: got "https://example.com"',
      );
      const long = yield* Effect.flip(Siwe.make({ ...least, nonce: "-".repeat(10_000) }));
      assert.isBelow(long.message.length, 250);
      // a mark that turns the text around it does not go in the message, nor the end of a line
      const nonce = `32891756${String.fromCharCode(0x202e)}\n`;
      const turned = yield* Effect.flip(Siwe.make({ ...least, nonce }));
      assert.include(turned.message, 'got "32891756<U+202E><U+000A>"');
    }),
  );
});

describe("Siwe.parse", () => {
  it.each(Vectors.positive)("reads the vector of the reference: %s", (_, { message, fields }) => {
    const read = Result.getOrThrow(Siwe.parseResult(message));
    const { scheme, issuedAt, ...rest } = fields;
    assert.strictEqual(read.text, message);
    assert.deepStrictEqual(written(read), {
      ...rest,
      ...(scheme ? { scheme } : {}),
      issuedAt: new Date(issuedAt).toISOString(),
    });
  });

  it.each(Vectors.negative)("refuses the vector of the reference: %s", (_, text) => {
    assert.notStrictEqual(refusal(text), "read");
  });

  it("refuses an address that is not in EIP-55, and says how it is written", () => {
    const { text } = Effect.runSync(Siwe.make(least));
    const own = Address.checksum(alice);
    for (const other of [alice, `0x${alice.slice(2).toUpperCase()}`]) {
      const refused = Result.getOrThrow(Result.flip(Siwe.parseResult(text.replace(own, other))));
      assert.strictEqual(refused.field, "address");
      assert.strictEqual(
        refused.message,
        `The address of a sign-in message is written with its EIP-55 checksum, ${own}: got "${other}"`,
      );
    }
    // one whose checksum is all digits has a single form
    const digits = `0x${"12".repeat(20)}` as Address.Address;
    assert.strictEqual(
      refusal(Effect.runSync(Siwe.make({ ...least, address: digits })).text),
      "read",
    );
  });

  it("reads what the usual libraries write, from an address of any case", () => {
    const fields = {
      domain: "example.com",
      uri: "https://example.com/login",
      version: "1",
      chainId: 1,
      nonce: "32891756",
    } as const;
    const issuedAt = new Date("2021-09-30T16:25:24Z");
    for (const address of [alice, Address.checksum(alice)]) {
      for (const said of [{}, { statement: "" }, { statement: "Sign in to Example." }]) {
        const own = { ...fields, ...said, address };
        const theirs = {
          viem: createSiweMessage({ ...own, issuedAt }),
          reference: quietly(() =>
            new SiweMessage({ ...own, issuedAt: issuedAt.toISOString() }).prepareMessage(),
          ),
        };
        for (const [library, text] of Object.entries(theirs)) {
          assert.strictEqual(refusal(text), "read", `${library}: ${JSON.stringify(said)}`);
        }
      }
    }
  });

  it("names the field, or the line", () => {
    const text = Result.getOrThrow(Siwe.parseResult(Vectors.positive[0]![1].message)).text;
    const change = (from: string | RegExp, to: string) => refusal(text.replace(from, to));
    assert.strictEqual(change("", ""), "read");
    assert.strictEqual(change("Version: 1", "Version: 2"), "version");
    assert.strictEqual(change("Chain ID: 1", "Chain ID: 0x1"), "chainId");
    assert.strictEqual(change("Chain ID: 1", "Chain ID: 9007199254740993"), "chainId");
    assert.strictEqual(change(/Nonce: .*/, "Nonce: short"), "nonce");
    assert.strictEqual(change(/Issued At: .*/, "Issued At: 2021-02-30T00:00:00Z"), "issuedAt");
    assert.strictEqual(change(/Issued At: .*/, "Issued At: 2016-12-31T23:59:60Z"), "issuedAt");
    assert.strictEqual(change("0xC02aaA", "0xC02aAA"), "address");
    assert.strictEqual(change(/URI: .*/, "URI: https://example.com/^"), "uri");
    assert.strictEqual(change("URI: ", "URL: "), "message");
    assert.strictEqual(change(/$/, "\n"), "message");
    assert.strictEqual(change(/\n/g, "\r\n"), "message");
    assert.strictEqual(refusal(""), "message");
  });

  it("says which line is not the one that is expected", () => {
    const message = (text: string) =>
      Result.match(Siwe.parseResult(text), {
        onFailure: (error) => error.message,
        onSuccess: () => "",
      });
    assert.strictEqual(
      message("Sign in to Example"),
      'Line 1 of a sign-in message is the domain, then " wants you to sign in with your Ethereum account:": got "Sign in to Example"',
    );
    assert.strictEqual(
      message(
        `example.com wants you to sign in with your Ethereum account:\n${Address.checksum(alice)}\n\n`,
      ),
      'Line 5 of a sign-in message is "URI: " and its value: got the end of the message',
    );
    // a line that a wallet shows as part of the heading is no statement
    assert.strictEqual(
      message(
        `example.com wants you to sign in with your Ethereum account:\n${Address.checksum(alice)}\nPay 1 ether\n\nURI: https://example.com`,
      ),
      'Line 3 of a sign-in message is empty: got "Pay 1 ether"',
    );
  });

  it("refuses a text of more than 65,536 characters before it reads it", () => {
    const { text } = Effect.runSync(Siwe.make({ ...most, requestId: "a" }));
    const long = (length: number) =>
      text.replace("Request ID: a", `Request ID: ${"a".repeat(length - text.length + 1)}`);
    assert.strictEqual(long(65_536).length, 65_536);
    assert.isTrue(Result.isSuccess(Siwe.parseResult(long(65_536))));
    assert.strictEqual(refusal(long(65_537)), "message");
    // a host this long overflows the stack of a regular expression
    const host = "a".repeat(9_000_000);
    assert.strictEqual(refusal(`${host}${text}`), "message");
    const made = Effect.runSync(Effect.flip(Siwe.make({ ...most, domain: host })));
    assert.strictEqual(made.field, "domain");
  });

  it("refuses what is no text", () => {
    for (const body of [undefined, null, 1, {}, ["a text"]]) {
      assert.strictEqual(refusal(body as never), "message");
    }
  });

  it("reads the longest text in one pass", () => {
    const long = "a%41".repeat(16_000);
    const { text } = Effect.runSync(Siwe.make({ ...most, domain: "service.org" }));
    const started = performance.now();
    assert.strictEqual(refusal(text.replace(/URI: .*/, `URI: a:${long}é`)), "uri");
    assert.strictEqual(refusal(text.replace("service.org", `${long}é`)), "domain");
    assert.strictEqual(
      refusal(text.replace(/Request ID: .*/, `Request ID: ${long}é`)),
      "requestId",
    );
    assert.isBelow(performance.now() - started, 5_000);
  });
});

// --- beside viem and the reference ------------------------------------------------------------

const matching = (pattern: RegExp) => Schema.String.check(Schema.isPattern(pattern));
const Uri = matching(/^https:\/\/[a-z]{1,8}\.[a-z]{2,4}(\/[a-zA-Z0-9._~-]{1,6}){0,3}$/);
const Millis = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4_102_444_800_000 }));
/** The fields as numbers and texts, which both libraries are given. */
const Given = Schema.Struct({
  scheme: Schema.optionalKey(matching(/^[a-z][a-z0-9+.-]{0,6}$/)),
  domain: matching(/^[a-z0-9]{1,8}\.[a-z]{2,4}(:[1-9][0-9]{1,3})?$/),
  address: Address.schema,
  statement: Schema.optionalKey(matching(/^[a-zA-Z0-9 ,.!?:/#@&'()*+;=~_-]{1,60}$/)),
  uri: Uri,
  chainId: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 ** 40 })),
  nonce: matching(/^[a-zA-Z0-9]{8,40}$/),
  issuedAt: Millis,
  expirationTime: Schema.optionalKey(Millis),
  notBefore: Schema.optionalKey(Millis),
  requestId: Schema.optionalKey(matching(/^[a-zA-Z0-9._~:@-]{1,12}$/)),
  resources: Schema.optionalKey(Schema.Array(Uri)),
});

/** The fields with their times made by `time`. */
const timed = <T>(given: typeof Given.Type, time: (millis: number) => T) => {
  const { issuedAt, expirationTime, notBefore, ...rest } = given;
  return {
    ...rest,
    issuedAt: time(issuedAt),
    ...(expirationTime === undefined ? {} : { expirationTime: time(expirationTime) }),
    ...(notBefore === undefined ? {} : { notBefore: time(notBefore) }),
  };
};

describe("Siwe, beside viem and the reference", () => {
  it.effect.prop("writes what viem writes, and reads it back", [Given], ([given]) =>
    Effect.gen(function* () {
      const message = yield* Siwe.make(timed(given, DateTime.makeUnsafe));
      const { resources, ...fields } = timed(given, (millis) => new Date(millis));
      const text = createSiweMessage({
        ...fields,
        version: "1",
        address: Address.checksum(given.address),
        ...(resources === undefined ? {} : { resources: [...resources] }),
      });
      assert.strictEqual(message.text, text);
      assert.deepStrictEqual(yield* Siwe.parse(text), message);

      const read = parseSiweMessage(text);
      assert.strictEqual(read.domain, message.domain);
      assert.strictEqual(read.nonce, message.nonce);
      assert.strictEqual(read.issuedAt?.getTime(), given.issuedAt);
      assert.strictEqual(reference(text)?.toMessage(), text);
    }),
  );

  const Place = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9_999 }));
  const Piece = Schema.Literals([
    ...'\n /:#[]%@é"<-09aZT+.?\t\\^{~!'.split(""),
    "",
    "%41",
    "::",
    "//",
    "\n\n",
    "60",
  ]);
  const Changes = Schema.NonEmptyArray(
    Schema.Struct({ at: Place, piece: Piece, over: Schema.Literals([0, 1, 2]) }),
  );

  it.prop(
    "reads a changed text when the reference does, and as it does",
    [Place, Changes],
    ([which, changes]) => {
      const start = Vectors.positive[which % Vectors.positive.length]![1].message;
      const text = changes.slice(0, 3).reduce((now, { at, piece, over }) => {
        const place = at % now.length;
        return now.slice(0, place) + piece + now.slice(place + over);
      }, start);
      const theirs = reference(text);
      const ours = Siwe.parseResult(text);
      if (Result.isFailure(ours)) {
        // the one difference: a domain with no host, which the reference reads
        if (theirs !== undefined) assert.match(theirs.domain, /@(:[0-9]*)?$/);
        return;
      }
      assert.isDefined(theirs, text);
      const { scheme, domain, statement, uri, nonce, chainId, requestId, resources } = ours.success;
      assert.deepStrictEqual(
        { scheme, domain, statement, uri, nonce, chainId, requestId, resources },
        {
          scheme: theirs!.scheme,
          domain: theirs!.domain,
          statement: theirs!.statement,
          uri: theirs!.uri,
          nonce: theirs!.nonce,
          chainId: theirs!.chainId,
          requestId: theirs!.requestId,
          resources: theirs!.resources,
        },
      );
    },
    { arbitrary: { runs: cases({ day: 100, night: 10_000 }) } },
  );
});
