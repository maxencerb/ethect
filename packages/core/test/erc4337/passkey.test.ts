import { assert, describe, it } from "@effect/vitest";
import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { Effect, Fiber, Schema } from "effect";
import * as Base64Url from "effect/encoding/Base64Url";
import { afterEach, vi } from "vite-plus/test";
import { low, publicKeyIn, publicKeyOf, scalarsOf } from "../../src/erc4337/passkey/webauthn.ts";
import { Passkey, type SmartAccount } from "../../src/erc4337.ts";
import { Hex } from "../../src/index.ts";
import { TestPasskey } from "../../src/testing.ts";
import { accounts } from "../crypto/keys.ts";

const secretKey = new Uint8Array(32).fill(7);
const point = p256.getPublicKey(secretKey, false);
const publicKey = Hex.fromBytes(point.subarray(1));
const SPKI = "3059301306072a8648ce3d020106082a8648ce3d03010703420004";
const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex.replace("0x", ""), "hex"));
const challenge = `0x${"5e".repeat(32)}` as const;

afterEach(() => vi.unstubAllGlobals());

/** A browser with one authenticator, that keeps what it was asked. */
const browser = (answers: {
  readonly create?: (options: PublicKeyCredentialCreationOptions) => unknown;
  readonly get?: (options: PublicKeyCredentialRequestOptions) => unknown;
}) => {
  vi.stubGlobal("location", { hostname: "app.example.com" });
  vi.stubGlobal("navigator", {
    credentials: {
      create: async ({ publicKey }: CredentialCreationOptions) => answers.create?.(publicKey!),
      get: async ({ publicKey }: CredentialRequestOptions) => answers.get?.(publicKey!),
    },
  });
};

const made = (response: object) => ({ id: "AQID", response });
/** What an authenticator signs, with the lower of the two values of `s`, or with the higher. */
const signed = (get: PublicKeyCredentialRequestOptions, lowS: boolean) => {
  const clientDataJSON = new TextEncoder().encode(
    JSON.stringify({
      type: "webauthn.get",
      challenge: Base64Url.encode(new Uint8Array(get.challenge as ArrayBuffer)),
      origin: "https://app.example.com",
    }),
  );
  const authenticatorData = new Uint8Array(37).fill(1);
  const message = Buffer.concat([authenticatorData, sha256(clientDataJSON)]);
  const { r, s } = p256.Signature.fromBytes(p256.sign(message, secretKey, { lowS: true }));
  const signature = new p256.Signature(r, lowS ? s : p256.Point.Fn.ORDER - s).toBytes("der");
  return { authenticatorData, clientDataJSON, signature, message };
};

/** The reason of a failure and its message, or the tag of a refusal. */
const failure = <A, E extends { readonly _tag: string; readonly message: string }, R>(
  effect: Effect.Effect<A, E, R>,
) => Effect.map(Effect.flip(effect), ({ _tag, message }) => [_tag, message]);

describe("Passkey.browser", () => {
  it.effect("makes a passkey of the P-256 curve, and keeps its public key", () =>
    Effect.gen(function* () {
      const asked: Array<PublicKeyCredentialCreationOptions> = [];
      browser({
        create: (options) => {
          asked.push(options);
          return made({ getPublicKey: () => bytes(SPKI + publicKey.slice(4 - 2)).buffer });
        },
      });
      const credential = yield* Passkey.create({
        name: "jane@example.com",
        app: "Vault",
        rpId: "example.com",
      });
      assert.deepStrictEqual(credential, { id: "AQID", publicKey, rpId: "example.com" });
      const [options] = asked;
      assert.deepStrictEqual(
        [
          options!.rp,
          options!.user.name,
          options!.pubKeyCredParams,
          options!.authenticatorSelection?.userVerification,
        ],
        [
          { name: "Vault", id: "example.com" },
          "jane@example.com",
          [{ type: "public-key", alg: -7 }],
          "required",
        ],
      );
      // another person each time: a passkey of the same id would take the place of the first
      yield* Passkey.create({ name: "jane@example.com" });
      assert.strictEqual(asked[1]!.rp.name, "app.example.com");
      assert.notDeepEqual(asked[0]!.user.id, asked[1]!.user.id);
    }).pipe(Effect.provide(Passkey.browser)),
  );

  it.effect("reads the public key of a browser that has no getPublicKey", () =>
    Effect.gen(function* () {
      const [x, y] = [publicKey.slice(2, 66), publicKey.slice(66)];
      const cose = `a5010203262001215820${x}225820${y}`;
      browser({ create: () => made({ attestationObject: bytes(`a363666d74${cose}`).buffer }) });
      assert.strictEqual((yield* Passkey.create({ name: "Jane" })).publicKey, publicKey);
      browser({ create: () => made({ attestationObject: bytes("a363666d74").buffer }) });
      assert.deepStrictEqual(yield* failure(Passkey.create({ name: "Jane" })), [
        "SignerError",
        "The browser made a passkey, and says no public key of the P-256 curve",
      ]);
    }).pipe(Effect.provide(Passkey.browser)),
  );

  it.effect("makes none on a device that has one of those it is told", () =>
    Effect.gen(function* () {
      const asked: Array<PublicKeyCredentialCreationOptions["excludeCredentials"]> = [];
      let isHere = true;
      browser({
        create: ({ excludeCredentials }) => {
          asked.push(excludeCredentials);
          if (isHere)
            throw new DOMException("The authenticator was registered", "InvalidStateError");
          return made({ getPublicKey: () => bytes(SPKI + publicKey.slice(2)).buffer });
        },
      });
      const phone = { id: "AQID", publicKey, rpId: "example.com" };
      const { address } = accounts[0]!;
      const owners: ReadonlyArray<SmartAccount.CoinbaseOwner> = [phone, address];
      const second = { name: "Jane", exclude: owners, rpId: "example.com" };
      const error = yield* Effect.flip(Passkey.create(second));
      assert.strictEqual(error._tag, "PasskeyExists");
      isHere = false;
      yield* Passkey.create({ name: "Jane", exclude: ["AQID", "-_-_"] });
      const described = (...ids: ReadonlyArray<ReadonlyArray<number>>) =>
        ids.map((id) => ({ type: "public-key" as const, id: Uint8Array.from(id) }));
      assert.deepStrictEqual(asked[0]?.[0], described([1, 2, 3])[0]);
      assert.deepStrictEqual(asked[1], described([1, 2, 3], [0xfb, 0xff, 0xbf]));
      // an id nobody can read would leave its device out of the list: nobody is asked
      const unread = yield* failure(Passkey.create({ name: "Jane", exclude: ["AQID", "a b"] }));
      assert.deepStrictEqual([unread[0], asked.length], ["SignerError", 2]);
      // a browser looks for the passkeys of one domain: it would not find the phone, and make another
      const other = yield* failure(Passkey.create({ name: "Jane", exclude: owners }));
      assert.deepStrictEqual(other, [
        "SignerError",
        'The passkey AQID to exclude is for example.com, and this one would be for app.example.com: the browser would not find it, and the device would have two. Give create rpId: "example.com"',
      ]);
      assert.strictEqual(asked.length, 2);
      // the domain of the page is one to choose, and a passkey of another site is not looked for
      yield* Passkey.create({ name: "Jane", exclude: owners, rpId: "app.example.com" });
      yield* Passkey.create({ name: "Jane", exclude: [{ ...phone, rpId: "ample.com" }] });
      assert.strictEqual(asked.length, 4);
    }).pipe(Effect.provide(Passkey.browser)),
  );

  it.effect("signs a challenge with the passkey it is told, and no other", () =>
    Effect.gen(function* () {
      const { sign } = yield* Passkey.Passkey;
      for (const lowS of [true, false]) {
        const asked: Array<PublicKeyCredentialRequestOptions> = [];
        let message: Uint8Array = Uint8Array.of();
        browser({
          get: (options) => {
            asked.push(options);
            const { message: over, ...response } = signed(options, lowS);
            message = over;
            return made(response);
          },
        });
        const { r, s, clientDataJson } = yield* sign(
          { id: "AQID", publicKey, rpId: "example.com" },
          challenge,
        );
        assert.deepStrictEqual(
          [
            asked[0]!.rpId,
            Hex.fromBytes(new Uint8Array(asked[0]!.challenge as ArrayBuffer)),
            asked[0]!.allowCredentials,
          ],
          ["example.com", challenge, [{ type: "public-key", id: Uint8Array.of(1, 2, 3) }]],
        );
        assert.include(clientDataJson, '"challenge":"');
        assert.strictEqual(low(s) === s, lowS);
        const signature = new p256.Signature(r, low(s));
        assert.isTrue(p256.verify(signature.toBytes(), message, point, { lowS: true }));
      }
    }).pipe(Effect.provide(Passkey.browser)),
  );

  it.effect("asks which one of them all a person who comes back has", () =>
    Effect.gen(function* () {
      const asked: Array<PublicKeyCredentialRequestOptions> = [];
      browser({
        get: (options) => {
          asked.push(options);
          return made(signed(options, true));
        },
      });
      assert.deepStrictEqual(yield* Passkey.pick(), { id: "AQID" });
      const rpId = "example.com";
      assert.deepStrictEqual(yield* Passkey.pick({ rpId }), { id: "AQID", rpId });
      assert.deepStrictEqual(
        asked.map(({ rpId, allowCredentials, userVerification }) => [
          rpId,
          allowCredentials,
          userVerification,
        ]),
        [
          [undefined, undefined, "required"],
          [rpId, undefined, "required"],
        ],
      );
      // nobody can have it sign something they chose
      assert.notDeepEqual(asked[0]!.challenge, asked[1]!.challenge);
    }).pipe(Effect.provide(Passkey.browser)),
  );

  it.effect("tells a person who said no from a browser that cannot", () =>
    Effect.gen(function* () {
      const no = Object.assign(new Error("The operation either timed out or was not allowed."), {
        name: "NotAllowedError",
      });
      const { sign } = yield* Passkey.Passkey;
      const one = { id: "AQID", publicKey };
      const throwing = (error: Error) => () => {
        throw error;
      };
      browser({ create: throwing(no), get: throwing(no) });
      const said = [
        yield* failure(Passkey.create({ name: "Jane" })),
        yield* failure(sign(one, challenge)),
        yield* failure(Passkey.pick()),
      ];
      browser({ get: throwing(new TypeError("The rpId is not of this domain")) });
      said.push(yield* failure(sign(one, challenge)));
      browser({
        get: () => made({ ...signed({ challenge: bytes("00") }, true), signature: bytes("30") }),
      });
      said.push(yield* failure(sign(one, challenge)));
      // an id that was not kept as the browser wrote it: nobody is asked for a passkey
      said.push(yield* failure(sign({ ...one, id: "not an id" }, challenge)));
      vi.stubGlobal("navigator", {});
      said.push(yield* failure(Passkey.create({ name: "Jane" })));
      assert.deepStrictEqual(said, [
        ["SignerRejected", "No passkey was made: the person canceled, or took too long"],
        ["SignerRejected", "No passkey was used: the person canceled, or took too long"],
        ["SignerRejected", "No passkey was picked: the person canceled, or took too long"],
        ["SignerError", "No passkey was used: The rpId is not of this domain"],
        ["SignerError", "The passkey answered with bytes that are no signature"],
        [
          "SignerError",
          "The id of a passkey is in base64 for URLs, and this one is not: not an id",
        ],
        ["SignerError", "There are no passkeys here: they need a browser, and a page over HTTPS"],
      ]);
    }).pipe(Effect.provide(Passkey.browser)),
  );
});

describe("The dialog of the browser", () => {
  it.effect("is closed when the program gives up", () =>
    Effect.gen(function* () {
      const closed: Array<string> = [];
      /** A dialog nobody answers. */
      const waiting =
        (name: string) =>
        ({ signal }: CredentialRequestOptions | CredentialCreationOptions) =>
          new Promise<never>((_, reject) => {
            signal?.addEventListener("abort", () => {
              closed.push(name);
              reject(signal.reason);
            });
          });
      vi.stubGlobal("location", { hostname: "app.example.com" });
      vi.stubGlobal("navigator", {
        credentials: { create: waiting("create"), get: waiting("get") },
      });
      const { create, sign } = yield* Passkey.Passkey;
      for (const dialog of [create({ name: "Jane" }), sign({ id: "AQID", publicKey }, challenge)]) {
        const fiber = yield* Effect.forkChild(dialog, { startImmediately: true });
        yield* Fiber.interrupt(fiber);
      }
      assert.deepStrictEqual(closed, ["create", "get"]);
    }).pipe(Effect.provide(Passkey.browser)),
  );
});

describe("Passkey", () => {
  it.effect("a credential is stored as JSON, and read back", () =>
    Effect.gen(function* () {
      const codec = Schema.fromJsonString(Passkey.Credential);
      for (const credential of [
        { id: "AQID", publicKey },
        { id: "AQID", publicKey, rpId: "example.com" },
      ]) {
        const text = yield* Schema.encodeEffect(codec)(credential);
        assert.deepStrictEqual(yield* Schema.decodeEffect(codec)(text), credential);
      }
      const short = JSON.stringify({ id: "AQID", publicKey: "0x04" });
      yield* Effect.flip(Schema.decodeEffect(codec)(short));
    }),
  );

  it("reads what authenticators write, and nothing else", () => {
    assert.strictEqual(publicKeyOf(bytes(SPKI + publicKey.slice(2))), publicKey);
    assert.strictEqual(publicKeyOf(bytes(publicKey)), undefined);
    // a key of another curve can be as long
    assert.strictEqual(publicKeyOf(bytes(`3058${SPKI.slice(4)}${publicKey.slice(2)}`)), undefined);
    assert.strictEqual(publicKeyIn(bytes(publicKey)), undefined);
    // a scalar whose first bit is set has a zero before it, and a short one is short
    assert.deepStrictEqual(scalarsOf(bytes("0x30080203008000020105")), { r: 0x8000n, s: 5n });
    const wrongTags = ["3006030101020105", "3006020101030105", "3106020101020105"];
    for (const wrong of ["", "30", "3006020101", "300602010503", ...wrongTags]) {
      assert.strictEqual(scalarsOf(bytes(wrong)), undefined);
    }
  });

  it.effect("of a test: the last one made for the domain is picked, unless they say no", () =>
    Effect.gen(function* () {
      const asked: Array<string | undefined> = [];
      let isWilling = true;
      const Person = TestPasskey.layer({
        origin: "https://app.other.org",
        approve: ({ kind, credential }) => {
          if (kind !== "pick") return true;
          asked.push(credential?.id);
          return isWilling;
        },
      });
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* failure(Passkey.pick()), [
          "SignerRejected",
          "There is no passkey to pick",
        ]);
        yield* Passkey.create({ name: "Jane" });
        const mine = yield* Passkey.create({ name: "Jane" });
        const { publicKey: _, ...above } = yield* Passkey.create({
          name: "Jane",
          rpId: "other.org",
        });
        assert.deepStrictEqual(yield* Passkey.pick(), { id: mine.id });
        assert.deepStrictEqual(yield* Passkey.pick({ rpId: "other.org" }), above);
        isWilling = false;
        assert.strictEqual((yield* failure(Passkey.pick()))[0], "SignerRejected");
        assert.deepStrictEqual(asked, [mine.id, above.id, mine.id]);
      }).pipe(Effect.provide(Person));
    }),
  );

  it.effect("of a test: none is made beside one that is excluded, on its domain", () =>
    Effect.gen(function* () {
      const mine = yield* Passkey.create({ name: "Jane" });
      const create = (exclude: Passkey.CreateOptions["exclude"], rpId?: string) =>
        Passkey.create({ name: "Jane", ...(exclude && { exclude }), ...(rpId && { rpId }) });
      assert.strictEqual((yield* failure(create([mine])))[0], "PasskeyExists");
      assert.strictEqual(
        (yield* failure(create([accounts[0]!.address, mine.id])))[0],
        "PasskeyExists",
      );
      // the person takes the one that is there
      const taken = yield* create([mine]).pipe(
        Effect.catchTag("PasskeyExists", () => Passkey.pick()),
      );
      assert.strictEqual(taken.id, mine.id);
      yield* create(["AQID"]);
      const above = yield* create([mine], "above.org");
      // the page forgot which domain the passkeys of the account are for
      const forgot = yield* failure(create([above]));
      assert.strictEqual(forgot[0], "SignerError");
      assert.include(forgot[1], 'Give create rpId: "above.org"');
      assert.strictEqual((yield* failure(create([above], "above.org")))[0], "PasskeyExists");
    }).pipe(Effect.provide(TestPasskey.layer({ origin: "https://app.above.org" }))),
  );

  it.effect("of a test: refused when the person of the test says so", () =>
    Effect.gen(function* () {
      const credential = yield* Passkey.create({ name: "Jane" });
      const { sign } = yield* Passkey.Passkey;
      assert.deepStrictEqual(yield* failure(sign(credential, challenge)), [
        "SignerRejected",
        "The person of the test said no",
      ]);
      const other = { ...credential, id: "AQID" };
      assert.deepStrictEqual(yield* failure(sign(other, challenge)), [
        "SignerRejected",
        "This TestPasskey never made the passkey AQID",
      ]);
    }).pipe(Effect.provide(TestPasskey.layer({ approve: ({ kind }) => kind === "create" }))),
  );

  it.effect("refuses the domain of another page, as a browser does", () =>
    Effect.gen(function* () {
      const passkeys = yield* Passkey.Passkey;
      const create = (rpId: string) => passkeys.create({ name: "Ada", rpId });
      // the page is on app.example.com: its own domain and the one above are its own
      const above = yield* create("example.com");
      yield* create("app.example.com");
      yield* passkeys.sign(above, `0x${"11".repeat(32)}`);
      for (const rpId of [
        "example.org",
        "ample.com",
        "other.example.com",
        "a.app.example.com",
        "com",
      ]) {
        const refused = yield* Effect.all([
          Effect.flip(create(rpId)),
          Effect.flip(passkeys.pick({ rpId })),
          Effect.flip(passkeys.sign({ ...above, rpId }, `0x${"11".repeat(32)}`)),
        ]);
        for (const { _tag, message } of refused) {
          assert.strictEqual(_tag, "SignerError");
          assert.include(message, `The page at app.example.com has no passkeys of ${rpId}`);
        }
      }
      // an app that stores the id and the key, and forgets the domain
      const { rpId: _, ...stored } = above;
      for (const asked of [stored, { ...stored, rpId: "app.example.com" }]) {
        const refused = yield* Effect.flip(passkeys.sign(asked, `0x${"11".repeat(32)}`));
        assert.strictEqual(refused._tag, "SignerRejected");
        assert.include(
          refused.message,
          "No passkey was used: the person canceled, or took too long",
        );
        assert.include(refused.message, "This one is of example.com");
      }
    }).pipe(Effect.provide(TestPasskey.layer({ origin: "https://app.example.com" }))),
  );
});
