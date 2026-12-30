import { assert, describe, it } from "@effect/vitest";
import { Cause, Config, ConfigProvider, Effect, Logger, Result, Schema } from "effect";
import { Address, Hash, Hex, Quantity } from "../../src/index.ts";

// EIP-55 test vectors.
const checksummed = [
  "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
  "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
  "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
  "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
] as const;

// the first key of anvil, and the phrase it comes from
const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const PHRASE = "test test test test test test test test test test test junk";

describe("Address", () => {
  it.effect.each(checksummed)("normalizes %s to lowercase and checksums it back", (value) =>
    Effect.gen(function* () {
      const address = yield* Address.make(value);
      assert.strictEqual<string>(address, value.toLowerCase());
      assert.strictEqual<string>(Address.checksum(address), value);
      assert.strictEqual(yield* Schema.decodeUnknownEffect(Address.schema)(value), address);
      assert.strictEqual<string>(
        yield* Schema.decodeUnknownEffect(Address.checksumSchema)(address),
        value,
      );
    }),
  );

  it.effect("accepts all-lowercase and all-uppercase input", () =>
    Effect.gen(function* () {
      const upper = `0x${checksummed[0].slice(2).toUpperCase()}`;
      assert.strictEqual<string>(yield* Address.make(upper), checksummed[0].toLowerCase());
    }),
  );

  it.effect("fails with a typed error on a bad checksum or a bad shape", () =>
    Effect.gen(function* () {
      const badChecksum = yield* Effect.flip(
        Address.make("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD"),
      );
      assert.strictEqual(badChecksum._tag, "AddressError");
      assert.strictEqual(badChecksum.reason._tag, "Checksum");
      assert.strictEqual((yield* Effect.flip(Address.make("0x1234")))._tag, "AddressError");
      yield* Effect.flip(Schema.decodeUnknownEffect(Address.schema)("0xnope"));
    }),
  );

  it.effect("says what is wrong with an address, for the person who typed it", () =>
    Effect.gen(function* () {
      const right = checksummed[0];
      const hidden = String.fromCharCode(0x200b);
      // no-break space, the Cyrillic letters that look like a and x, and an accent for the letter before
      const [nbsp, a, x, accent] = [0xa0, 0x430, 0x445, 0x301].map((it) => String.fromCharCode(it));
      const letters = "An address has the digits 0 to 9 and the letters a to f after 0x, and";
      const start = "An address starts with 0x, and";
      const refused: ReadonlyArray<readonly [string, string, string]> = [
        ["", "Length", "An address is 0x and 40 characters, and this is empty"],
        ["0x", "Length", "An address has 40 characters after 0x, and 0x has 0"],
        ["0x1234", "Length", "An address has 40 characters after 0x, and 0x1234 has 4"],
        [`${right}0`, "Length", "An address has 40 characters after 0x, and this text has 41"],
        ["ada.eth", "Characters", `${start} ada.eth does not`],
        [right.slice(2), "Characters", `${start} ${right.slice(2)} does not`],
        [`0X${right.slice(2)}`, "Characters", `${start} 0X${right.slice(2)} does not`],
        [`eth:${right}`, "Characters", `${start} this text of 46 characters does not`],
        [` ${right}`, "Characters", `${start} this text of 43 characters does not`],
        // a letter O for a zero, and what a page or a file adds and does not show
        ["0x12O4", "Characters", `${letters} 0x12O4 has “O”`],
        [`${right} `, "Characters", `${letters} this text of 43 characters has a space`],
        // one that is not of ASCII is named by its number, beside itself when it can be seen
        [`${right}${hidden}`, "Characters", `${letters} this text of 43 characters has U+200B`],
        [`${right}${nbsp}`, "Characters", `${letters} this text of 43 characters has U+00A0`],
        [`0x12${a}4`, "Characters", `${letters} 0x12${a}4 has “${a}” (U+0430)`],
        [`0x12a${accent}4`, "Characters", `${letters} 0x12a${accent}4 has U+0301`],
        ["0x12😀4", "Characters", `${letters} 0x12😀4 has “😀” (U+1F600)`],
        [
          `0${x}${right.slice(2)}`,
          "Characters",
          `${start} 0${x}${right.slice(2)} does not: it has “${x}” (U+0445)`,
        ],
        [
          `${nbsp}${right}`,
          "Characters",
          `${start} this text of 43 characters does not: it has U+00A0`,
        ],
        // a name is no address in disguise
        [`${a}da.eth`, "Characters", `${start} ${a}da.eth does not`],
        [`0x${"g".repeat(40)}`, "Characters", `${letters} 0x${"g".repeat(40)} has “g”`],
        [`0x${"g".repeat(41)}`, "Characters", `${letters} this text of 43 characters has “g”`],
        // longer than an address, it can be a secret: none of it is quoted
        [KEY, "Length", "An address has 40 characters after 0x, and this text has 64"],
        [KEY.slice(2), "Characters", `${start} this text of 64 characters does not`],
        [` ${KEY}`, "Characters", `${start} this text of 67 characters does not`],
        [`${KEY} `, "Characters", `${letters} this text of 67 characters has a space`],
        [PHRASE, "Characters", `${start} this text of ${PHRASE.length} characters does not`],
        [
          right.replace("B", "b"),
          "Checksum",
          `A character of ${right.replace("B", "b")} is wrong: its capital letters are not those of its checksum. Copy it again`,
        ],
      ];
      for (const [value, reason, message] of refused) {
        const error = yield* Effect.flip(Address.make(value));
        assert.deepStrictEqual(
          [error.value, error.reason._tag, error.message],
          [value, reason, message],
        );
        const read = yield* Effect.flip(Schema.decodeUnknownEffect(Address.schema)(value));
        assert.include(read.message, message);
      }
    }),
  );

  it.effect("a secret where an address goes is in no failure, and in no log", () =>
    Effect.gen(function* () {
      for (const secret of [KEY, KEY.slice(2), PHRASE]) {
        const env = ConfigProvider.fromUnknown({ TREASURY: secret });
        const readings: ReadonlyArray<Effect.Effect<unknown, Error>> = [
          Address.make(secret),
          Schema.decodeUnknownEffect(Address.schema)(secret),
          Schema.decodeUnknownEffect(Address.checksumSchema)(secret),
          Schema.decodeUnknownEffect(Address.wireSchema)(secret),
          Config.schema(Address.schema, "TREASURY").parse(env),
          Config.schema(Schema.RedactedFromValue(Address.schema), "TREASURY").parse(env),
        ];
        for (const reading of readings) {
          const cause = yield* Effect.flip(Effect.sandbox(reading));
          const written: Array<string> = [Cause.pretty(cause), String(Cause.squash(cause))];
          const kept = Logger.make((entry) => {
            written.push(Logger.formatLogFmt.log(entry));
            written.push(JSON.stringify(Logger.formatStructured.log(entry)));
          });
          yield* Effect.logError("No address", cause).pipe(Effect.provide(Logger.layer([kept])));
          assert.lengthOf(written, 4);
          const all = written.join("\n");
          assert.include(all, "address");
          assert.notInclude(all, secret.slice(0, 9));
          assert.notInclude(all, secret.slice(-9));
        }
      }
    }),
  );

  it.effect("reads an address off the wire in any case, without taking it for a checksum", () =>
    Effect.gen(function* () {
      const decode = Schema.decodeUnknownEffect(Address.wireSchema);
      // EIP-1191: the same account, checksummed for Rootstock
      const rootstock = "0x5aaEB6053f3e94c9b9a09f33669435E7ef1bEAeD";
      assert.strictEqual<string>(yield* decode(rootstock), rootstock.toLowerCase());
      assert.strictEqual<string>(yield* decode(checksummed[0]), checksummed[0].toLowerCase());
      yield* Effect.flip(Schema.decodeUnknownEffect(Address.schema)(rootstock));
      yield* Effect.flip(decode("0x1234"));
      // what is written is an `Address`, which is lowercase: no other string is taken
      yield* Effect.flip(Schema.encodeUnknownEffect(Address.wireSchema)(rootstock));
    }),
  );

  it.effect("writes an address in EIP-55, whichever schema writes it", () =>
    Effect.gen(function* () {
      for (const value of checksummed) {
        const address = yield* Address.make(value);
        assert.strictEqual<string>(yield* Schema.encodeEffect(Address.wireSchema)(address), value);
        assert.strictEqual<string>(yield* Schema.encodeEffect(Address.schema)(address), value);
        const display = Address.checksum(address);
        assert.strictEqual<string>(
          yield* Schema.encodeEffect(Address.checksumSchema)(display),
          value,
        );
      }
      // an address with no letter has one form
      assert.strictEqual(
        yield* Schema.encodeEffect(Address.wireSchema)(Address.zero),
        Address.zero,
      );
    }),
  );

  it.effect.prop(
    "an address read in any case is written in EIP-55, and read back as itself",
    [Hex.sized(20)],
    ([hex]) =>
      Effect.gen(function* () {
        const address = yield* Schema.decodeUnknownEffect(Address.wireSchema)(hex);
        assert.strictEqual<string>(address, hex.toLowerCase());
        const written = yield* Schema.encodeEffect(Address.wireSchema)(address);
        assert.strictEqual(written, Address.checksum(address));
        assert.strictEqual(yield* Schema.decodeUnknownEffect(Address.wireSchema)(written), address);
        // the checksum is a valid one: an address a person wrote reads it too
        assert.strictEqual(yield* Schema.decodeUnknownEffect(Address.schema)(written), address);
      }),
  );

  it.effect("writes and reads addresses inside JSON, keys included", () =>
    Effect.gen(function* () {
      const Stored = Schema.fromJsonString(
        Schema.Struct({
          from: Address.wireSchema,
          to: Schema.Array(Address.wireSchema),
          balances: Schema.Record(Address.wireSchema, Schema.Number),
        }),
      );
      const [a, b] = yield* Effect.forEach(checksummed.slice(0, 2), Address.make);
      const value = { from: a!, to: [a!, b!], balances: { [a!]: 1, [b!]: 2 } };
      const text = yield* Schema.encodeEffect(Stored)(value);
      const [c, d] = checksummed;
      assert.strictEqual(
        text,
        `{"from":"${c}","to":["${c}","${d}"],"balances":{"${c}":1,"${d}":2}}`,
      );
      assert.deepStrictEqual(yield* Schema.decodeEffect(Stored)(text), value);
      // what was written lowercase before reads the same
      assert.deepStrictEqual(yield* Schema.decodeEffect(Stored)(text.toLowerCase()), value);
    }),
  );

  it("tells a valid address without calling it canonical", () => {
    assert.isTrue(Address.isAddress(checksummed[0]));
    assert.isFalse(Address.isAddress("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD"));
    const value: string = checksummed[0];
    // @ts-expect-error a checksummed address is valid and is not an `Address`, which is lowercase
    const address: Address.Address | undefined = Address.isAddress(value) ? value : undefined;
    assert.strictEqual(address, value);
  });

  it.effect("never throws, whatever it is given", () =>
    Effect.gen(function* () {
      const refusing = () => {
        throw new Error("not to be read");
      };
      const values: ReadonlyArray<unknown> = [
        // these cannot be turned into text
        { toString: 1 },
        Object.create(null),
        { toString: refusing },
        { [Symbol.toPrimitive]: refusing },
        new Proxy({}, { get: refusing, has: refusing, ownKeys: refusing }),
        Symbol("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed"),
        // an address in something that is no text
        [checksummed[0]],
        { toString: () => checksummed[0] },
        new String(checksummed[0]),
        null,
        undefined,
        0x5aae,
        5n,
        true,
        refusing,
      ];
      for (const value of values) {
        assert.isFalse(Address.isAddress(value));
        const failure = yield* Effect.flip(Address.make(value as never));
        assert.strictEqual(failure._tag, "AddressError");
        assert.include(failure.message, `this is of type ${typeof value}`);
      }
    }),
  );

  it.prop("says whether any value is an address", [Schema.Unknown], ([value]) => {
    assert.isBoolean(Address.isAddress(value));
  });

  it.effect.prop("any 20 bytes are an address, in any letter case", [Hex.sized(20)], ([hex]) =>
    Effect.gen(function* () {
      const address = yield* Address.make(hex.toLowerCase());
      assert.strictEqual(yield* Address.make(Address.checksum(address)), address);
      assert.strictEqual(yield* Address.make(hex.toUpperCase().replace("0X", "0x")), address);
    }),
  );
});

describe("Address.schema", () => {
  // what a tool for a language model, or the page of an API, is given
  it("says what an address is in a JSON Schema", () => {
    const { schema } = Schema.toJsonSchemaDocument(Address.schema);
    const { pattern } = schema as { readonly pattern: string };
    assert.match("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", new RegExp(pattern, "u"));
    assert.notMatch("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc", new RegExp(pattern, "u"));
    assert.notMatch("vitalik.eth", new RegExp(pattern, "u"));
  });
});

describe("Address.equals", () => {
  it("is of the address, however it was written, and of no other", () => {
    const written = Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");
    const lower = Address.makeUnsafe("0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2");
    assert.isTrue(Address.equals(written, lower));
    assert.isFalse(Address.equals(written, Address.zero));
  });
});

describe("Address.makeUnsafe", () => {
  /** What it throws, or `undefined` when it returns. */
  const thrownBy = (value: string): unknown => {
    try {
      Address.makeUnsafe(value);
      return undefined;
    } catch (error) {
      return error;
    }
  };

  it.each(checksummed)("gives %s in lowercase, as make does", (value) => {
    const address = Address.makeUnsafe(value);
    assert.strictEqual<string>(address, value.toLowerCase());
    assert.strictEqual<string>(Address.checksum(address), value);
    // lowercase and uppercase carry no checksum: both are the same address
    assert.strictEqual(Address.makeUnsafe(value.toLowerCase()), address);
    assert.strictEqual(Address.makeUnsafe(`0x${value.slice(2).toUpperCase()}`), address);
  });

  it("throws the tagged error of make, with its value and its message", () => {
    const refused = [
      // a wrong checksum: the last letter of the first vector, in the other case
      "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD",
      // a wrong length, a wrong prefix, no hex
      "0x1234",
      `${checksummed[0]}00`,
      checksummed[0].slice(2),
      "0xnope",
      "",
    ];
    for (const value of refused) {
      const error = thrownBy(value);
      assert.instanceOf(error, Address.Error);
      assert.instanceOf(error, Error);
      assert.strictEqual(error._tag, "AddressError");
      assert.strictEqual(error.value, value);
      // the very failure of `make`: one validation, said in one way
      const failure = Result.getOrThrow(Result.flip(Address.makeResult(value)));
      assert.strictEqual(error.message, failure.message);
      assert.isAbove(error.message.length, 0);
    }
    assert.strictEqual((thrownBy(refused[0]!) as Address.Error).reason._tag, "Checksum");
  });

  it("throws the same error for what is no text, forced through a cast", () => {
    const refusing = () => {
      throw new Error("not to be read");
    };
    const values: ReadonlyArray<unknown> = [
      null,
      undefined,
      0x5aae,
      5n,
      [checksummed[0]],
      { toString: () => checksummed[0] },
      { toString: refusing },
      new Proxy({}, { get: refusing, has: refusing, ownKeys: refusing }),
      Symbol("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed"),
    ];
    for (const value of values) {
      const error = thrownBy(value as never);
      assert.instanceOf(error, Address.Error);
      assert.include(error.message, `this is of type ${typeof value}`);
    }
  });

  it.prop("returns what make gives, or throws what make fails with", [Schema.String], ([text]) => {
    const result = Address.makeResult(text);
    const error = thrownBy(text);
    if (Result.isSuccess(result)) {
      assert.isUndefined(error);
      assert.strictEqual(Address.makeUnsafe(text), result.success);
    } else {
      assert.deepStrictEqual(error, result.failure);
    }
  });

  it.prop("takes any 20 bytes, in any letter case", [Hex.sized(20)], ([hex]) => {
    const address = Address.makeUnsafe(hex.toLowerCase());
    assert.strictEqual<string>(address, hex.toLowerCase());
    assert.strictEqual(Address.makeUnsafe(Address.checksum(address)), address);
  });

  it("is an Address, for a constant at the top of a file", () => {
    const USDC: Address.Address = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
    assert.strictEqual<string>(USDC, "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48");
    // the other constant of its page: a checksum that holds
    assert.strictEqual<string>(
      Address.makeUnsafe("0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB"),
      "0xbeef01735c132ada46aa9aa4c54623caa92a64cb",
    );
    // @ts-expect-error only text is an address: a number does not compile
    assert.throws(() => Address.makeUnsafe(0xa0b8));
  });
});

describe("Hex", () => {
  it.effect("turns hex into bytes and back", () =>
    Effect.gen(function* () {
      const bytes = yield* Hex.toBytes("0x00ff10Ab");
      assert.deepStrictEqual([...bytes], [0, 255, 16, 171]);
      assert.strictEqual(Hex.fromBytes(bytes), "0x00ff10ab");
      assert.strictEqual(Hex.size("0x00ff10ab"), 4);
      assert.strictEqual(Hex.concat(["0x00", "0xff"]), "0x00ff");
      assert.strictEqual(Hex.fromUtf8("hi"), "0x6869");
    }),
  );

  it.effect("reads an odd number of digits as a number is, with a zero in front", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual([...(yield* Hex.toBytes("0x123"))], [0x01, 0x23]);
      assert.strictEqual((yield* Hex.toBytes("0x123")).length, Hex.size("0x123"));
      assert.strictEqual(yield* Schema.decodeUnknownEffect(Hex.schema)("0x123"), "0x123");
    }),
  );

  it.effect("fails with a typed error on what is not hex", () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* Effect.flip(Hex.toBytes("0xzz")))._tag, "HexError");
      assert.strictEqual((yield* Effect.flip(Hex.toBytes("1234")))._tag, "HexError");
      // a digit that is none, wherever it is, short or long, odd or even
      const long = `0x${"ab".repeat(100)}`;
      for (const hex of [
        "0xg",
        "0x1g",
        "0x12g4",
        "0xab\u00e9",
        `${long}zz`,
        `${long.slice(0, 100)}z${long.slice(101)}`,
      ]) {
        const error = yield* Effect.flip(Hex.toBytes(hex));
        const shown = hex.length > 42 ? `a text of ${hex.length} characters` : hex;
        assert.strictEqual(error.message, `Expected a 0x-prefixed hex string, got ${shown}`);
      }
    }),
  );

  it.effect("writes what does not show as its code: it adds no line, and turns no text", () =>
    Effect.gen(function* () {
      // a mark that turns the text around it, and the end of a line
      const pasted = `12${String.fromCharCode(0x202e)}34\nX`;
      const codes = "12<U+202E>34<U+000A>X";
      const address = yield* Effect.flip(Address.make(pasted));
      const hex = yield* Effect.flip(Hex.toBytes(pasted));
      assert.strictEqual(address.message, `An address starts with 0x, and ${codes} does not`);
      assert.strictEqual(hex.message, `Expected a 0x-prefixed hex string, got ${codes}`);
      assert.strictEqual(address.value, pasted);
    }),
  );

  it.effect("a secret where hex goes is not quoted: its length is said", () =>
    Effect.gen(function* () {
      const [from, initCodeHash] = [Address.zero, Hash.keccak256(Uint8Array.of())];
      const digest = initCodeHash;
      for (const secret of [KEY.slice(2), `${KEY} `, PHRASE]) {
        const typed = secret as Hex.Hex;
        const failures = [
          yield* Effect.flip(Hash.make(secret)),
          yield* Effect.flip(Hex.toBytes(secret)),
          yield* Effect.flip(Hash.keccak256Hex(typed)),
          yield* Effect.flip(Address.fromCreate2({ from, salt: typed, initCodeHash })),
          yield* Effect.flip(Address.fromCreate2({ from, salt: digest, initCodeHash: typed })),
        ];
        for (const { message, value } of failures) {
          assert.include(message, `got a text of ${secret.length} characters`);
          assert.notInclude(message, secret.slice(0, 9));
          assert.strictEqual(value, secret);
        }
      }
      // the bytes of a key are no UTF-8
      const { message } = yield* Effect.flip(Hex.toUtf8(KEY));
      assert.strictEqual(message, "Expected UTF-8 bytes, got a text of 66 characters");
    }),
  );

  it.effect("says what it was given in a few words, whatever its size", () =>
    Effect.gen(function* () {
      const megabytes = `0x${"00".repeat(1_000_000)}zz` as const;
      const notText = `0x${"00".repeat(1_000_000)}ff` as const;
      const [from, word] = [Address.zero, Hash.keccak256(Uint8Array.of())];
      const failures = [
        [megabytes, yield* Effect.flip(Hex.toBytes(megabytes))],
        [notText, yield* Effect.flip(Hex.toUtf8(notText))],
        [megabytes, yield* Effect.flip(Address.make(megabytes))],
        [
          notText,
          yield* Effect.flip(Address.fromCreate({ from: notText as Address.Address, nonce: 0 })),
        ],
        [
          notText,
          yield* Effect.flip(Address.fromCreate2({ from, salt: notText, initCodeHash: word })),
        ],
      ] as const;
      for (const [given, { _tag, message, value }] of failures) {
        assert.isBelow(message.length, 200);
        assert.match(message, _tag === "HexError" ? / a text of \d+ char/ : / this text/);
        // the whole of it is on the failure, for a program that wants it
        assert.strictEqual(value, given);
      }
    }),
  );

  it.effect("reads short and long hex alike", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual([...(yield* Hex.toBytes("0x"))], []);
      assert.deepStrictEqual([...(yield* Hex.toBytes("0xA"))], [10]);
      const bytes = Uint8Array.from({ length: 200 }, (_, index) => (index * 37) % 256);
      const hex = Hex.fromBytes(bytes);
      assert.deepStrictEqual(yield* Hex.toBytes(hex), bytes);
      assert.deepStrictEqual(yield* Hex.toBytes(hex.toUpperCase().replace("0X", "0x")), bytes);
      assert.deepStrictEqual([...(yield* Hex.toBytes(`0x1${hex.slice(2)}`))], [1, ...bytes]);
    }),
  );

  it("joins any number of hex strings", () => {
    assert.strictEqual(Hex.concat([]), "0x");
    assert.strictEqual(Hex.concat(["0x"]), "0x");
    assert.strictEqual(Hex.concat(["0x01", "0x", "0xABcd", "0x2"]), "0x01ABcd2");
  });

  it.effect("decodes to lowercase, and writes what it is given", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Schema.decodeUnknownEffect(Hex.schema)("0xABcd"), "0xabcd");
      assert.strictEqual(yield* Schema.decodeUnknownEffect(Hex.sized(2))("0xABCD"), "0xabcd");
      assert.strictEqual(yield* Schema.encodeEffect(Hex.schema)("0xABcd"), "0xABcd");
      yield* Effect.flip(Schema.decodeUnknownEffect(Hex.schema)("0xzz"));
      yield* Effect.flip(Schema.decodeUnknownEffect(Hex.sized(2))("0xabc"));
    }),
  );

  it.effect.prop("bytes survive the trip through hex", [Schema.Uint8Array], ([bytes]) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Hex.toBytes(Hex.fromBytes(bytes)), bytes);
    }),
  );
});

describe("Hash", () => {
  it.effect("reads a hash that a person pasted, to lowercase", () =>
    Effect.gen(function* () {
      const hash = Hash.keccak256Utf8("");
      const upper = `0x${hash.slice(2).toUpperCase()}`;
      assert.strictEqual(yield* Hash.make(hash), hash);
      assert.strictEqual(yield* Hash.make(upper), hash);
      assert.isTrue(Hash.isHash(upper));
      const none = [
        hash.slice(2),
        hash.slice(0, -1),
        `${hash}0`,
        ` ${hash}`,
        `0x${"g".repeat(64)}`,
        "",
      ];
      for (const text of none) {
        assert.isFalse(Hash.isHash(text));
        const error = yield* Effect.flip(Hash.make(text));
        assert.strictEqual(error._tag, "HexError");
        assert.strictEqual(error.value, text);
        assert.include(error.message, "Expected a 0x-prefixed 32-byte hash, got");
        assert.deepStrictEqual(Hash.makeResult(text), Result.fail(error));
      }
      for (const other of [undefined, null, 1, {}]) assert.isFalse(Hash.isHash(other));
    }),
  );

  it("computes Keccak-256, not SHA3-256", () => {
    assert.strictEqual(
      Hash.keccak256Utf8(""),
      "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",
    );
    assert.strictEqual(Hash.keccak256Utf8("transfer(address,uint256)").slice(0, 10), "0xa9059cbb");
  });

  it.effect("decodes to lowercase, so two hashes from two sources compare with ===", () =>
    Effect.gen(function* () {
      const decode = Schema.decodeUnknownEffect(Hash.schema);
      const hash = Hash.keccak256Utf8("");
      assert.strictEqual(
        yield* decode(hash.toUpperCase().replace("0X", "0x")),
        yield* decode(hash),
      );
      yield* Effect.flip(decode("0x1234"));
    }),
  );
});

describe("Quantity", () => {
  const decode = Schema.decodeUnknownEffect(Quantity.schema);
  const encode = Schema.encodeEffect(Quantity.schema);

  it.effect("reads and writes hex quantities", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* decode("0x0"), 0n);
      assert.strictEqual(yield* decode("0x1b4"), 436n);
      // not canonical, but nodes send them
      assert.strictEqual(yield* decode("0x0001"), 1n);
      assert.strictEqual(yield* decode("0x"), 0n);
      assert.strictEqual(yield* Schema.decodeUnknownEffect(Quantity.numberSchema)("0x"), 0);
      assert.strictEqual(yield* encode(0n), "0x0");
      assert.strictEqual(yield* encode(2n ** 256n - 1n), `0x${"f".repeat(64)}`);
      assert.strictEqual(yield* Schema.decodeUnknownEffect(Quantity.numberSchema)("0x7a69"), 31337);
    }),
  );

  it.effect.each(["1", "0xg", 1, null, "-0x1"])("rejects %s", (value) =>
    Effect.flip(decode(value)),
  );

  it.effect("reads a short quantity and a long one to the same number", () =>
    Effect.gen(function* () {
      const number = Schema.decodeUnknownEffect(Quantity.numberSchema);
      // 13 digits are read one by one, 14 and more as a whole: both sides of that line
      for (const digits of [1, 2, 12, 13, 14, 15, 16, 32, 64]) {
        for (const digit of ["1", "9", "a", "F", "f"]) {
          const hex = `0x${digit.repeat(digits)}`;
          const value = BigInt(hex);
          assert.strictEqual(yield* decode(hex), value);
          assert.strictEqual(yield* decode(`0x00${hex.slice(2)}`), value);
          if (value <= BigInt(Number.MAX_SAFE_INTEGER)) {
            assert.strictEqual(yield* number(hex), Number(value));
          } else yield* Effect.flip(number(hex));
          // one character that is no digit, wherever it is
          for (const at of [2, hex.length - 1]) {
            const broken = `${hex.slice(0, at)}g${hex.slice(at + 1)}`;
            yield* Effect.flip(decode(broken));
            yield* Effect.flip(number(broken));
          }
        }
      }
      // an accented letter, and a digit one of full width: past the table of digits
      const beyondAscii = [0xe9, 0xff11].map((code) => `0x${String.fromCharCode(code)}`);
      assert.strictEqual(yield* number("0x1fffffffffffff"), Number.MAX_SAFE_INTEGER);
      assert.strictEqual(yield* decode("0x1fffffffffffff"), BigInt(Number.MAX_SAFE_INTEGER));
      for (const value of ["0x 1", "0x1 ", "0x+1", "0x1.5", "0x1e3g", ...beyondAscii]) {
        yield* Effect.flip(decode(value));
        yield* Effect.flip(number(value));
      }
    }),
  );

  it.effect("reads no other text with the checks turned off", () =>
    Effect.gen(function* () {
      const unchecked = (value: unknown) =>
        Schema.decodeUnknownEffect(Quantity.schema)(value, { disableChecks: true });
      assert.strictEqual(yield* unchecked("0x1b4"), 436n);
      // what fails is the transformation itself: not decimal text, nor a defect on what is no hex
      for (const value of ["12", "0X12", "0xzz", "-0x1"]) {
        const error = yield* Effect.flip(unchecked(value));
        assert.include(error.message, "Expected a hex quantity");
      }
    }),
  );

  it.effect("rejects what cannot be a quantity instead of writing it", () =>
    Effect.gen(function* () {
      yield* Effect.flip(encode(-1n));
      yield* Effect.flip(Schema.encodeEffect(Quantity.numberSchema)(1.5));
      yield* Effect.flip(Schema.encodeEffect(Quantity.numberSchema)(2 ** 53));
      yield* Effect.flip(Schema.encodeEffect(Quantity.numberSchema)(-1));
      const largest = yield* Schema.encodeEffect(Quantity.numberSchema)(Number.MAX_SAFE_INTEGER);
      assert.strictEqual(largest, "0x1fffffffffffff");
      // 2^53 is an integer: what is wrong with it is its size
      const tooLarge = yield* Effect.flip(
        Schema.decodeUnknownEffect(Quantity.numberSchema)("0x20000000000000"),
      );
      assert.notInclude(tooLarge.message, "an integer");
      assert.include(tooLarge.message, String(Number.MAX_SAFE_INTEGER));
    }),
  );

  it.effect.prop(
    "writes the shortest form",
    [Schema.BigInt.check(Schema.isGreaterThanOrEqualToBigInt(0n))],
    ([value]) =>
      Effect.gen(function* () {
        const hex = yield* encode(value);
        assert.match(hex, /^0x(0|[1-9a-f][0-9a-f]*)$/);
        assert.strictEqual(yield* decode(hex), value);
      }),
  );
});
