import { assert, describe, it } from "@effect/vitest";
import { Cause, DateTime, Effect, Exit, Layer, Redacted, Ref } from "effect";
import { TestClock } from "effect/testing";
import { privateKeyToAccount } from "viem/accounts";
import { Address, Hex, SignOnly, Transport, TransportError } from "../../src/index.ts";
import { Recap, Siwe } from "../../src/siwe.ts";
import { accounts } from "../crypto/keys.ts";
import * as Vectors from "./vectors/index.ts";

const [alice, bob] = [accounts[0]!, accounts[1]!];
const NOW = "2026-01-31T12:00:00.000Z";
const at = (iso: string) => DateTime.makeUnsafe(iso);

/** A node that is asked nothing: each test here is of a key, whose signature is read offline. */
const silent = Layer.succeed(Transport.Transport)({
  request: (method) => Effect.die(new Error(`The node was asked ${method}`)),
});
/** A node on a chain, where no account is a contract that says yes. */
const on = (chainId: number, asked: Array<string> = []) =>
  Layer.succeed(Transport.Transport)({
    request: (method) => {
      asked.push(method);
      return Effect.succeed(method === "eth_chainId" ? `0x${chainId.toString(16)}` : "0x00");
    },
  });

const as = (account: typeof alice) =>
  Effect.provide(SignOnly.privateKey(Redacted.make(account.hex)));

/** A sign-in of alice, for the nonce the server gives. */
const signedBy = (account: typeof alice, fields: Partial<Siwe.Fields> = {}) =>
  Effect.gen(function* () {
    const nonce = yield* Siwe.nonce;
    return yield* Siwe.signIn({
      domain: "app.example.com",
      uri: "https://app.example.com",
      chainId: 1,
      nonce,
      ...fields,
    }).pipe(as(account));
  });

const expected: Siwe.Expected = { domain: "app.example.com" };

/** The rule a sign-in fails. */
const reasonOf = <R>(verified: Effect.Effect<Siwe.Message, unknown, R>) =>
  Effect.map(Effect.flip(verified), (error) =>
    error instanceof Siwe.Refused ? error.reason._tag : (error as { readonly _tag: string })._tag,
  );

const server = (node: Layer.Layer<Transport.Transport> = silent) =>
  Effect.provide(Layer.merge(Siwe.Nonces.memory(), node));

const now = TestClock.setTime(Date.parse(NOW));

describe("Siwe.signIn", () => {
  it.effect("signs the message with the account of the signer, as viem's account does", () =>
    Effect.gen(function* () {
      yield* now;
      const { message, signature } = yield* signedBy(alice, { statement: "Welcome." });
      const read = yield* Siwe.parse(message);
      assert.strictEqual(read.address, alice.address);
      assert.strictEqual(DateTime.formatIso(read.issuedAt), NOW);
      const viem = privateKeyToAccount(alice.hex);
      assert.strictEqual(signature, yield* Effect.promise(() => viem.signMessage({ message })));
    }).pipe(server()),
  );

  it.effect("signs with the account it is told to, when the signer holds it", () =>
    Effect.gen(function* () {
      const { message } = yield* signedBy(alice, { address: alice.address });
      assert.strictEqual((yield* Siwe.parse(message)).address, alice.address);
      // as a page shows it, and as another library gives it
      const shown = Address.checksum(alice.address) as string as Address.Address;
      const same = yield* signedBy(alice, { address: shown });
      assert.strictEqual((yield* Siwe.parse(same.message)).address, alice.address);
      const error = yield* Effect.flip(signedBy(alice, { address: bob.address }));
      assert.strictEqual(error._tag, "SignerError");
    }).pipe(server()),
  );

  it.effect("asks nobody to sign what is no sign-in message", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(signedBy(alice, { statement: "Two\nlines" }));
      assert.strictEqual(error._tag, "SiweMalformed");
      const missing = yield* Effect.flip(Siwe.signIn(null as never).pipe(as(alice)));
      assert.strictEqual(missing._tag, "SiweMalformed");
    }).pipe(server()),
  );
});

describe("Siwe.verify", () => {
  it.effect("gives the message of who signed in, and asks the node nothing for a key", () =>
    Effect.gen(function* () {
      const signed = yield* signedBy(alice);
      const message = yield* Siwe.verify(signed, expected);
      assert.strictEqual(message.address, alice.address);
      assert.strictEqual(message.text, signed.message);
    }).pipe(server()),
  );

  it.effect("refuses the same sign-in a second time, and all but one of ten at the same time", () =>
    Effect.gen(function* () {
      const signed = yield* signedBy(alice);
      const verified = yield* Ref.make(0);
      yield* Effect.all(
        Array.from({ length: 10 }, () =>
          Siwe.verify(signed, expected).pipe(
            Effect.andThen(Ref.update(verified, (count) => count + 1)),
            Effect.catchTag("SiweRefused", ({ reason }) =>
              Effect.sync(() => assert.strictEqual(reason._tag, "Nonce")),
            ),
          ),
        ),
        { concurrency: "unbounded" },
      );
      assert.strictEqual(yield* Ref.get(verified), 1);
    }).pipe(server()),
  );

  it.effect("refuses a nonce it never gave, and one it gave too long ago", () =>
    Effect.gen(function* () {
      const invented = yield* signedBy(alice, { nonce: "12345678" });
      assert.strictEqual(yield* reasonOf(Siwe.verify(invented, expected)), "Nonce");
      const late = yield* signedBy(alice);
      yield* TestClock.adjust("10 minutes");
      assert.strictEqual(yield* reasonOf(Siwe.verify(late, expected)), "Nonce");
    }).pipe(server()),
  );

  it.effect("checks each field it is told to expect", () =>
    Effect.gen(function* () {
      const cases: ReadonlyArray<
        readonly [Partial<Siwe.Fields>, Partial<Siwe.Expected>, string | undefined]
      > = [
        [{ domain: "evil.example" }, {}, "Domain"],
        [{ domain: "app.example.com:8080" }, {}, "Domain"],
        [{}, { domain: "app.example.com:8080" }, "Domain"],
        [{}, { scheme: "https" }, undefined],
        [{ scheme: "https" }, { scheme: "https" }, undefined],
        [{ scheme: "http" }, { scheme: "https" }, "Scheme"],
        [{}, { scheme: "http" }, "Scheme"],
        [{ scheme: "http" }, {}, "Scheme"],
        [{ scheme: "http" }, { scheme: "http" }, undefined],
        [{ scheme: "https" }, {}, undefined],
        [{}, { uri: "https://app.example.com" }, undefined],
        [{}, { uri: "https://app.example.com/login" }, "Uri"],
        [{}, { address: alice.address }, undefined],
        // as a session may keep it
        [{}, { address: Address.checksum(alice.address) as string as Address.Address }, undefined],
        [{}, { address: bob.address }, "Address"],
        [{ chainId: 10 }, { chainId: 10 }, undefined],
        [{ chainId: 10 }, { chainId: 1 }, "Chain"],
        [{ statement: "Welcome." }, { statement: "Welcome." }, undefined],
        [{ statement: "Welcome." }, { statement: "Delete the project X." }, "Statement"],
        [{}, { statement: "Delete the project X." }, "Statement"],
        [{ statement: "Welcome." }, {}, undefined],
        // the chain of a key's message is no matter of the node's
        [{ chainId: 10 }, {}, undefined],
      ];
      for (const [fields, rule, reason] of cases) {
        const verified = Siwe.verify(yield* signedBy(alice, fields), { ...expected, ...rule });
        const label = JSON.stringify([fields, rule]);
        if (reason === undefined)
          assert.strictEqual((yield* verified).address, alice.address, label);
        else assert.strictEqual(yield* reasonOf(verified), reason, label);
      }
    }).pipe(server()),
  );

  it.effect("lets nobody in on a server whose domain is not set", () =>
    Effect.gen(function* () {
      // The visitor of another site signs in there, with a nonce that site asked for here.
      const signed = yield* signedBy(alice, { domain: "evil.example" });
      const domain = process.env["SITE_DOMAIN_THAT_IS_NOT_SET"]!;
      const error = yield* Effect.flip(Siwe.verify(signed, { domain }));
      assert.strictEqual(error._tag === "SiweRefused" && error.reason._tag, "Domain");
      assert.strictEqual(error.message, "The domain to expect is undefined: no message has it");
      const nothing = {} as Siwe.Expected;
      assert.strictEqual(yield* reasonOf(Siwe.verify(signed, nothing)), "Domain");
      for (const settings of [null, undefined]) {
        assert.strictEqual(yield* reasonOf(Siwe.verify(signed, settings as never)), "Domain");
      }
    }).pipe(server()),
  );

  it.effect("lets nobody confirm for a session that is over", () =>
    Effect.gen(function* () {
      const sessions = new Map<string, Address.Address>();
      const accountOf = (cookie: string) => sessions.get(cookie)!;
      const signed = yield* signedBy(bob, { statement: "Delete the project X." });
      const confirmed = Siwe.verify(signed, {
        domain: "app.example.com",
        address: accountOf("session=expired"),
        statement: "Delete the project X.",
      });
      assert.strictEqual(yield* reasonOf(confirmed), "Address");
    }).pipe(server()),
  );

  it.effect("refuses a rule that is there and holds undefined, whichever it is", () =>
    Effect.gen(function* () {
      const signed = yield* signedBy(alice);
      const reasons = {
        scheme: "Scheme",
        uri: "Uri",
        address: "Address",
        chainId: "Chain",
        statement: "Statement", // the message has none either, and that is no match
      };
      for (const [field, reason] of Object.entries(reasons)) {
        const unset = { ...expected, [field]: undefined } as Siwe.Expected;
        assert.strictEqual(yield* reasonOf(Siwe.verify(signed, unset)), reason);
      }
      yield* Siwe.verify(signed, expected);
    }).pipe(server()),
  );

  it.effect("refuses a setting that cannot be written in the error message", () =>
    Effect.gen(function* () {
      const signed = yield* signedBy(alice);
      for (const uri of [Symbol(), Object.create(null) as unknown]) {
        assert.strictEqual(
          yield* reasonOf(Siwe.verify(signed, { ...expected, uri: uri as never })),
          "Uri",
        );
      }
      yield* Siwe.verify(signed, expected);
    }).pipe(server()),
  );

  it.effect("compares the statement with the words of a ReCap in it", () =>
    Effect.gen(function* () {
      const files = { att: { "https://api.example.com": { "files/read": [{}] } } };
      const asked = yield* Recap.fields(files, { statement: "Sign in to Example." });
      const signed = yield* signedBy(alice, asked);
      const own = { ...expected, statement: "Sign in to Example." };
      assert.strictEqual(yield* reasonOf(Siwe.verify(signed, own)), "Statement");
      yield* Siwe.verify(signed, { ...expected, statement: asked.statement });
    }).pipe(server()),
  );

  it.effect("ends in SiweMalformed whatever comes in, and asks the node nothing", () =>
    Effect.gen(function* () {
      const { message, signature } = yield* signedBy(alice);
      const bodies: ReadonlyArray<unknown> = [
        undefined,
        null,
        "",
        1,
        [],
        {},
        { message },
        { signature },
        { message: 1, signature },
        { message: [message], signature },
        { message, signature: null },
        { message, signature: { r: 1n, s: 1n, yParity: 0 } },
        { message, signature: signature.slice(2) },
        { message, signature: `${signature}0` },
        { message, signature: `0x${"0".repeat(65_538)}` },
        { message: message.padEnd(65_537, " "), signature },
        { message: `${"a".repeat(9_000_000)}${message}`, signature },
      ];
      for (const [index, body] of bodies.entries()) {
        const exit = yield* Effect.exit(Siwe.verify(body as any, expected));
        const error = Exit.isFailure(exit) && Cause.squash(exit.cause);
        assert.instanceOf(error, Siwe.Malformed, `body ${index}`);
      }
      yield* Siwe.verify({ message, signature }, expected);
    }).pipe(server()),
  );

  it.effect("sends the node a signature of the length a contract may want", () => {
    const asked: Array<string> = [];
    return Effect.gen(function* () {
      const { message } = yield* signedBy(alice);
      const long = { message, signature: `0x${"ab".repeat(32_768)}` as const };
      assert.strictEqual(yield* reasonOf(Siwe.verify(long, expected)), "Signature");
      assert.include(asked, "eth_call");
    }).pipe(server(on(1, asked)));
  });

  it.effect("holds the times of the message to the Clock", () =>
    Effect.gen(function* () {
      yield* now;
      const fields = {
        notBefore: at("2026-01-31T12:01:00Z"),
        expirationTime: at("2026-01-31T12:02:00Z"),
      };
      const signed = yield* signedBy(alice, fields);
      const reason = reasonOf(Siwe.verify(signed, expected));
      assert.strictEqual(yield* reason, "NotYetValid");
      yield* TestClock.setTime(Date.parse("2026-01-31T12:00:59.999Z"));
      assert.strictEqual(yield* reason, "NotYetValid");
      yield* TestClock.setTime(Date.parse("2026-01-31T12:02:00Z"));
      assert.strictEqual(yield* reason, "Expired");
      // a refusal takes no nonce: the same sign-in is good while its time lasts
      yield* TestClock.setTime(Date.parse("2026-01-31T12:01:00Z"));
      yield* Siwe.verify(signed, expected);
    }).pipe(server()),
  );

  it.effect("refuses another's signature, and keeps the nonce for who has the right one", () => {
    const asked: Array<string> = [];
    return Effect.gen(function* () {
      const signed = yield* signedBy(alice);
      const { signature } = yield* signedBy(bob);
      for (const wrong of [signature, "0x", "0x1234", Hex.fromBytes(new Uint8Array(65))] as const) {
        const claimed = { message: signed.message, signature: wrong };
        assert.strictEqual(yield* reasonOf(Siwe.verify(claimed, expected)), "Signature");
      }
      // a text that differs by one letter is another text
      const changed = { ...signed, message: signed.message.replace("Chain ID: 1", "Chain ID: 10") };
      assert.strictEqual(yield* reasonOf(Siwe.verify(changed, expected)), "Chain");
      assert.include(asked, "eth_call");
      yield* Siwe.verify(signed, expected);
    }).pipe(server(on(1, asked)));
  });

  it.effect("asks no other chain than the one of the message whether a contract signed", () => {
    const asked: Array<string> = [];
    return Effect.gen(function* () {
      const signed = yield* signedBy(alice, { chainId: 10 });
      const claimed = { ...signed, signature: "0x1234" as const };
      const error = yield* Effect.flip(Siwe.verify(claimed, expected));
      assert.strictEqual(
        error.message,
        `The signature is of no key: if ${alice.address} is a contract, it is one of chain 10, and the transport is on chain 1`,
      );
      assert.deepStrictEqual(asked, ["eth_chainId"]);
    }).pipe(server(on(1, asked)));
  });

  it.effect(
    "fails with the node's error, and keeps the nonce, when the node does not answer",
    () => {
      const down = Layer.succeed(Transport.Transport)({
        request: () =>
          Effect.fail(
            new TransportError.TransportError({ reason: { _tag: "Unreachable" }, message: "down" }),
          ),
      });
      return Effect.gen(function* () {
        const signed = yield* signedBy(alice);
        const claimed = { ...signed, signature: "0x1234" as const };
        assert.strictEqual(yield* reasonOf(Siwe.verify(claimed, expected)), "TransportError");
        yield* Siwe.verify(signed, expected);
      }).pipe(server(down));
    },
  );

  it.effect("fails as SiweMalformed on a text that is no sign-in message", () =>
    Effect.gen(function* () {
      const signed = { message: "Sign in to Example", signature: "0x" as const };
      assert.strictEqual(yield* reasonOf(Siwe.verify(signed, expected)), "SiweMalformed");
    }).pipe(server()),
  );
});

/** The text of a signed vector, as the reference writes it: its times as they are given. */
const textOf = (vector: Vectors.Verified) => {
  const line = (label: string, value: string | undefined) => (value ? [`${label}: ${value}`] : []);
  return [
    `${vector.domain} wants you to sign in with your Ethereum account:`,
    vector.address,
    "",
    vector.statement,
    "",
    `URI: ${vector.uri}`,
    `Version: ${vector.version}`,
    `Chain ID: ${vector.chainId}`,
    `Nonce: ${vector.nonce}`,
    `Issued At: ${vector.issuedAt}`,
    ...line("Expiration Time", vector.expirationTime),
    ...line("Not Before", vector.notBefore),
  ].join("\n");
};

/** Verifies a vector at its time, or now, on a server that gave its nonce, or another. */
const check = (vector: Vectors.Verified) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse(vector.time ?? NOW));
    const nonces = yield* Siwe.Nonces;
    yield* nonces.keep(vector.matchNonce ?? vector.nonce);
    return yield* Siwe.verify(
      { message: textOf(vector), signature: vector.signature },
      { domain: vector.domainBinding ?? vector.domain },
    );
  }).pipe(server(on(1)));

describe("Siwe.verify, on the vectors of the reference", () => {
  it.effect.each(Vectors.verified)("accepts: %s", ([, vector]) =>
    Effect.gen(function* () {
      const { address } = yield* check(vector);
      assert.strictEqual(address, vector.address.toLowerCase());
    }),
  );

  const reasons: Readonly<Record<string, string>> = {
    "expired message": "Expired",
    "domain binding": "Domain",
    "custom time": "Expired",
    "custom nonce": "Nonce",
    "malformed signature": "SiweMalformed",
    "wrong signature": "Signature",
    "not yet valid": "NotYetValid",
    "invalid issuedAt": "SiweMalformed",
    "invalid notBefore": "SiweMalformed",
    "invalid expirationTime": "SiweMalformed",
  };
  it.effect.each(Vectors.refused)("refuses: %s", ([name, vector]) =>
    Effect.gen(function* () {
      assert.strictEqual(yield* reasonOf(check(vector)), reasons[name]);
    }),
  );
});
