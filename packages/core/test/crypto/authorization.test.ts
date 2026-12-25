import { assert, describe, it } from "@effect/vitest";
import { Effect, Redacted, Result, Schema } from "effect";
import { hashAuthorization, recoverAuthorizationAddress } from "viem/utils";
import { signAuthorization } from "viem/accounts";
import { Address, Delegation, type Hex, Signature, Signer, SignOnly } from "../../src/index.ts";
import { Authorization } from "../../src/rpc.ts";
import { onChain } from "../tx/kit.ts";
import { Account, accounts, Digest, mirrored, ok } from "./keys.ts";

const [alice, bob] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];

/** What is signed of an authorization: any chain, zero included, any contract, any nonce. */
const Unsigned = Schema.Struct({
  chainId: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
  address: Digest,
  nonce: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
});
const unsigned = ({ chainId, address, nonce }: typeof Unsigned.Type) => ({
  chainId,
  address: address.slice(0, 42) as Address.Address,
  nonce,
});

const delegate = `0x${"de".repeat(20)}` as Address.Address;

/** An authorization of bob's, as this library signs one. */
const signed = (authorization: Partial<Signer.UnsignedAuthorization> = {}) =>
  Signer.Authorizer.use((authorizer) =>
    authorizer.signAuthorization(bob.address, {
      chainId: 1,
      address: delegate,
      nonce: 7,
      ...authorization,
    }),
  ).pipe(Effect.provide(SignOnly.privateKey(Redacted.make(bob.hex))));

describe("an authorization", () => {
  it.effect.prop(
    "is hashed, signed and recovered as viem does it",
    { given: Unsigned, index: Account },
    ({ given, index }) =>
      Effect.gen(function* () {
        const authorization = unsigned(given);
        const account = accounts[index]!;
        assert.strictEqual(
          yield* Delegation.digest(authorization),
          hashAuthorization(authorization),
        );

        const ours = yield* Signer.Authorizer.use((authorizer) =>
          authorizer.signAuthorization(account.address, authorization),
        ).pipe(Effect.provide(SignOnly.privateKey(Redacted.make(account.hex))));
        const theirs = yield* Effect.promise(() =>
          signAuthorization({ ...authorization, privateKey: account.hex }),
        );
        // the same signature: viem writes its numbers on 32 bytes, a node without zeros in front
        const { chainId, address, nonce } = authorization;
        const held = { chainId: BigInt(chainId), address, nonce: BigInt(nonce) };
        assert.deepStrictEqual(
          { ...ours, r: BigInt(ours.r), s: BigInt(ours.s) },
          {
            ...held,
            yParity: theirs.yParity!,
            r: BigInt(theirs.r),
            s: BigInt(theirs.s),
          },
        );
        assert.deepStrictEqual(
          [ours.r, ours.s],
          [BigInt(theirs.r), BigInt(theirs.s)].map((value) => `0x${value.toString(16)}`),
        );
        assert.strictEqual(yield* Signature.recoverAuthorization(ours), account.address);
        const read = yield* Effect.promise(() =>
          recoverAuthorizationAddress({ authorization: { ...ours, chainId, nonce } }),
        );
        assert.strictEqual(read.toLowerCase(), account.address);
        // one that is signed has the hash it was signed by
        assert.strictEqual(yield* Delegation.digest(ours), hashAuthorization(authorization));
        // and one viem signed is read here, zeros and all
        const { r, s, yParity } = theirs;
        const padded = { ...held, r, s, yParity: yParity! };
        assert.strictEqual(ok(Signature.recoverAuthorizationResult(padded)), account.address);
      }),
  );

  it.effect("cannot be taken for a transaction: its hash starts with a byte of its own", () =>
    Effect.gen(function* () {
      const authorization = { chainId: 1, address: delegate, nonce: 7 };
      const digest = yield* Delegation.digest(authorization);
      assert.strictEqual(digest, ok(Delegation.digestResult(authorization)));
      assert.strictEqual(digest, hashAuthorization(authorization));
    }),
  );

  it.effect("is signed by nobody when the chain would not read its signature", () =>
    Effect.gen(function* () {
      const authorization = yield* signed();
      const refused = (changed: Partial<Authorization.Authorization>) =>
        Effect.map(
          Effect.flip(Signature.recoverAuthorization({ ...authorization, ...changed })),
          ({ message }) => message,
        );
      const { s, yParity } = mirrored({
        s: BigInt(authorization.s),
        yParity: authorization.yParity as 0 | 1,
      });
      assert.deepStrictEqual(
        yield* Effect.all([
          // the same signature, mirrored: valid for the curve, and not for the chain
          refused({ s: `0x${s.toString(16)}`, yParity }),
          refused({ yParity: 27 }),
          refused({ r: "0x" }),
          refused({ s: "0x0" }),
          refused({ r: "no hex" as Hex.Hex }),
          refused({ nonce: -1n }),
          refused({ nonce: 2n ** 64n }),
        ]),
        [
          "The s of the signature is in the upper half of the order of the curve: a chain takes the lower one",
          "yParity is neither 0 nor 1: 27",
          "No key gave this signature for this digest",
          "No key gave this signature for this digest",
          "No key gave this signature for this digest",
          "nonce is not an unsigned integer its field can hold: -1",
          "nonce is not an unsigned integer its field can hold: 18446744073709551616",
        ],
      );
      // another nonce is another digest: it gives an account, and not the one that signed
      const other = yield* Signature.recoverAuthorization({ ...authorization, nonce: 8n });
      assert.notStrictEqual(other, bob.address);
    }),
  );

  it.effect("that cannot be hashed fails, and names the field", () =>
    Effect.gen(function* () {
      const short = yield* Effect.flip(
        Delegation.digest({ chainId: 1, address: "0x01" as Address.Address, nonce: 0 }),
      );
      assert.strictEqual(short.reason._tag, "InvalidField");
      assert.match(short.message, /^address is not 20 bytes/);
      const negative = yield* Effect.flip(signed({ chainId: -1 }));
      assert.strictEqual(negative._tag === "SignerError" && negative.reason._tag, "Unknown");
      assert.match(negative.message, /^chainId is not an unsigned integer/);
    }),
  );

  it("is sent with the numbers a node takes, and read as the node wrote them", () => {
    const padded = {
      chainId: 1n,
      nonce: 0n,
      address: delegate,
      yParity: 0,
      r: `0x${"00".repeat(2)}${"ab".repeat(30)}`,
      s: `0x0${"c".repeat(63)}`,
    } as const;
    const wire = Schema.encodeSync(Authorization.schema)(padded);
    assert.strictEqual(wire.r, `0x${"ab".repeat(30)}`);
    assert.strictEqual(wire.s, `0x${"c".repeat(63)}`);
    assert.deepStrictEqual(Schema.decodeUnknownSync(Authorization.schema)(wire), {
      ...padded,
      r: `0x${"ab".repeat(30)}`,
      s: `0x${"c".repeat(63)}`,
    });
    const zero = Schema.encodeSync(Authorization.schema)({ ...padded, r: "0x0000" });
    assert.strictEqual(zero.r, "0x0");
    // a node that writes them on 32 bytes is read as one that does not
    const read = Schema.decodeUnknownSync(Authorization.schema)({ ...wire, r: padded.r });
    assert.strictEqual(read.r, wire.r);
  });
});

describe("Signer.signAuthorization", () => {
  const key = Redacted.make(bob.hex);

  it.effect("signs for the chain of the transport, at the nonce that is given", () =>
    Effect.gen(function* () {
      const authorization = yield* Signer.signAuthorization(delegate, { nonce: 3 });
      const { chainId, address, nonce } = authorization;
      assert.deepStrictEqual(
        { chainId, address, nonce },
        { chainId: 10n, address: delegate, nonce: 3n },
      );
      assert.strictEqual(yield* Signature.recoverAuthorization(authorization), bob.address);
      // it goes to whoever sends it as text, written as a node writes it, and comes back the same
      const Text = Schema.fromJsonString(Authorization.schema);
      const text = yield* Schema.encodeEffect(Text)(authorization);
      assert.include(text, '"chainId":"0xa","nonce":"0x3"');
      assert.deepStrictEqual(yield* Schema.decodeUnknownEffect(Text)(text), authorization);
    }).pipe(Effect.provide(SignOnly.privateKey(key)), onChain(10)),
  );

  it.effect("for every chain when it is asked, and only then", () =>
    Effect.gen(function* () {
      const options = { nonce: 0, everyChain: true };
      const authorization = yield* Signer.signAuthorization(delegate, options);
      assert.strictEqual(authorization.chainId, 0n);
      const here = yield* Signer.signAuthorization(delegate, { nonce: 0, everyChain: false });
      assert.strictEqual(here.chainId, 10n);
    }).pipe(Effect.provide(SignOnly.privateKey(key)), onChain(10)),
  );

  it.effect("and never for an account its signer does not hold", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Signer.signAuthorization(delegate, { from: alice.address, nonce: 0 }),
      );
      assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "Unauthorized");
    }).pipe(Effect.provide(SignOnly.privateKey(key)), onChain(10)),
  );

  /** What a device or a KMS answers: 64 bytes, without the parity. */
  const signs = (account: typeof bob) => (digest: Hex.Hex) =>
    Effect.promise(async () => {
      const signature = await account.viem.sign({ hash: digest });
      return signature.slice(0, 130) as Hex.Hex;
    });
  const never = () => Effect.die("never asked");

  it.effect(
    "an account of one's own is given what it signs, and has to be the one that signed",
    () =>
      Effect.gen(function* () {
        const seen: Array<Signer.UnsignedAuthorization> = [];
        const device = (signer: typeof bob): Signer.AuthorizingAccount => ({
          address: bob.address,
          signTransaction: never,
          signMessage: never,
          signTypedData: never,
          signAuthorization: (authorization) => {
            seen.push(authorization);
            return Effect.flatMap(Effect.orDie(Delegation.digest(authorization)), signs(signer));
          },
        });
        const sign = Signer.signAuthorization(delegate, { nonce: 5 });
        for (const layer of [
          Signer.make(device(bob)),
          SignOnly.make(device(bob)),
          Signer.fromSign({ address: bob.address, sign: signs(bob) }),
          SignOnly.fromSign({ address: bob.address, sign: signs(bob) }),
        ]) {
          const authorization = yield* sign.pipe(Effect.provide(layer));
          assert.strictEqual(yield* Signature.recoverAuthorization(authorization), bob.address);
        }
        const asked = { chainId: 10, address: delegate, nonce: 5 };
        assert.deepStrictEqual(seen, [asked, asked]);
        const wrong = yield* Effect.flip(sign.pipe(Effect.provide(Signer.make(device(alice)))));
        assert.strictEqual(wrong._tag === "SignerError" && wrong.reason._tag, "InvalidKey");
      }).pipe(onChain(10)),
  );

  it.effect("several signers as one: each signs for its own account", () =>
    Effect.gen(function* () {
      const authorizer = yield* Signer.Authorizer;
      assert.deepStrictEqual(yield* authorizer.accounts, [alice.address, bob.address]);
      for (const { address } of [alice, bob]) {
        const authorization = yield* Signer.signAuthorization(delegate, {
          from: address,
          nonce: 0,
        });
        assert.strictEqual(yield* Signature.recoverAuthorization(authorization), address);
      }
    }).pipe(
      Effect.provide(
        Signer.all([Signer.privateKey(Redacted.make(alice.hex)), Signer.privateKey(key)]),
      ),
      onChain(10),
    ),
  );
});

describe("the chain an authorization is signed for", () => {
  it.effect("is one a node names: a node that says 0 gets no signature good on every chain", () =>
    Effect.gen(function* () {
      const signing = Signer.signAuthorization(delegate, { nonce: 0 });
      const error = yield* Effect.flip(signing);
      assert.strictEqual(error._tag === "TransportError" && error.reason._tag, "MalformedResponse");
      // on every chain, when the program says so
      const everywhere = yield* Signer.signAuthorization(delegate, { nonce: 0, everyChain: true });
      assert.strictEqual(everywhere.chainId, 0n);
    }).pipe(Effect.provide(SignOnly.privateKey(Redacted.make(bob.hex))), onChain(0)),
  );
});

describe("the code of an account that delegates", () => {
  it("names the contract, and nothing else does", () => {
    const code = Delegation.toCode(delegate);
    assert.strictEqual(code, `0xef0100${delegate.slice(2)}`);
    const read = (code: Hex.Hex) => Delegation.fromCode(code).pipe(Result.fromOption(() => "none"));
    assert.deepStrictEqual(read(code), Result.succeed(delegate));
    assert.deepStrictEqual(
      read(code.toUpperCase().replace("0X", "0x") as Hex.Hex),
      Result.succeed(delegate),
    );
    // an address as people write it, capitals and all, is the same contract
    const written = `0x${delegate.slice(2).toUpperCase()}` as Address.Address;
    assert.strictEqual(Delegation.toCode(written), code);
    // the zero address is how an account delegates to nothing: it has no code then
    assert.strictEqual(Delegation.toCode(Address.zero), "0x");
    for (const other of ["0x", "0xef0100", `${code}00`, `0xef0101${delegate.slice(2)}`, "0x6001"]) {
      assert.deepStrictEqual(read(other as Hex.Hex), Result.fail("none"));
    }
  });
});
