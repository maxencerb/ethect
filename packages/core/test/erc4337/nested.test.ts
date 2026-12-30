/** Nested signatures (ERC-7739) beside viem's, and what is refused before anybody signs. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import * as Theirs from "viem/experimental/erc7739";
import { SmartAccount } from "../../src/erc4337.ts";
import { Hash, Hex, Signature, Signer, type TypedData } from "../../src/index.ts";
import { accounts, Whole } from "../crypto/keys.ts";
import { key } from "./kit.ts";

const Alice = Signer.privateKey(key(0));
const mine = accounts[7]!.address;
const salt = `0x${"0a".repeat(32)}` as const;

/** Any domain an account can publish: each field but the address may be missing. */
const Domain = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.String),
  chainId: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 ** 40 }))),
  verifyingContract: Hex.sized(20),
  salt: Schema.optionalKey(Hex.sized(32)),
});

/** Values of a struct that uses two others, of which one sorts before it and one after. */
const Values = Schema.Struct({
  note: Schema.String,
  payload: Whole,
  legs: Schema.Array(Schema.Struct({ to: Hex.sized(20), open: Schema.Boolean })),
  zone: Schema.Struct({ root: Hex.sized(32) }),
});

/** The same struct under a name that comes first, between the two, or last. */
const dataOf = (
  primaryType: string,
  domain: Signer.TypedData["domain"],
  message: Signer.TypedData["message"],
): Signer.TypedData => ({
  domain,
  primaryType,
  message,
  types: {
    [primaryType]: [
      { name: "note", type: "string" },
      { name: "payload", type: "bytes" },
      { name: "legs", type: "Leg[]" },
      { name: "zone", type: "Zone" },
    ],
    Leg: [
      { name: "to", type: "address" },
      { name: "open", type: "bool" },
    ],
    Zone: [{ name: "root", type: "bytes32" }],
  },
});

/** The five fields of a domain, as viem is given them: what is missing is empty. */
const whole = (domain: TypedData.Domain) => ({
  name: "",
  version: "",
  chainId: 0,
  salt: `0x${"00".repeat(32)}` as Hex.Hex,
  ...domain,
  verifyingContract: domain.verifyingContract!,
});

describe("A nested signature", () => {
  it.effect.prop(
    "has the hashes and the bytes of viem",
    [Domain, Domain, Values, Whole, Schema.Literals(["Alpha", "Order", "Zulu"])],
    ([account, app, values, message, name]) =>
      Effect.gen(function* () {
        const domain = account as TypedData.Domain;
        const data = dataOf(name, app, values);
        const { signTypedData, signMessage } = SmartAccount.nested(yield* Signer.Signer, domain);

        const hash = yield* SmartAccount.hashNestedTypedData(domain, data);
        assert.strictEqual(
          hash,
          Theirs.hashTypedData({ ...data, verifierDomain: whole(domain) } as never),
        );
        const signature = yield* signTypedData(data);
        const own = Hex.slice(signature, 0, 65);
        assert.strictEqual(yield* Signature.recover(hash, own), accounts[0]!.address);
        assert.strictEqual(
          signature,
          Theirs.wrapTypedDataSignature({ ...data, signature: own } as never),
        );

        // viem leaves the salt out of the domain of a message, and the account has it in its own
        const { salt: _, ...unsalted } = domain;
        const digest = yield* SmartAccount.hashNestedMessage(unsalted, message);
        assert.strictEqual(
          digest,
          Theirs.hashMessage({ message: { raw: message }, verifierDomain: unsalted } as never),
        );
        assert.strictEqual(
          yield* Signature.recover(
            yield* SmartAccount.hashNestedMessage(domain, message),
            yield* signMessage(message),
          ),
          accounts[0]!.address,
        );
      }).pipe(Effect.provide(Alice)),
  );

  it.effect("has the salt of the account in the domain of a message, when it has one", () =>
    Effect.gen(function* () {
      const domain = { name: "Mine", verifyingContract: mine };
      const hashes = yield* Effect.forEach([domain, { ...domain, salt }], (one) =>
        SmartAccount.hashNestedMessage(one, "0x6869"),
      );
      assert.notStrictEqual(hashes[0], hashes[1]);
      const prefixed = Hex.fromUtf8("\x19Ethereum Signed Message:\n2hi");
      assert.strictEqual(
        hashes[1],
        yield* Signature.hashTypedData({
          domain: { ...domain, salt },
          types: { PersonalSign: [{ name: "prefixed", type: "bytes" }] },
          primaryType: "PersonalSign",
          message: { prefixed },
        }),
      );
    }),
  );

  it.effect("is of the owner it is told, among the accounts of the signer", () =>
    Effect.gen(function* () {
      const signer = yield* Signer.Signer;
      const domain = { verifyingContract: mine };
      const owner = accounts[1]!.address;
      const signature = yield* SmartAccount.nested(signer, domain, { owner }).signMessage("0x00");
      const hash = yield* SmartAccount.hashNestedMessage(domain, "0x00");
      assert.strictEqual(yield* Signature.recover(hash, signature), owner);
    }).pipe(Effect.provide(Signer.all([Alice, Signer.privateKey(key(1))]))),
  );

  it.effect("is refused before anybody signs, when no account would take it", () =>
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const signer = Signer.Signer.of({
        accounts: Effect.succeed([accounts[0]!.address]),
        signMessage: () => Effect.sync(() => (asked.push("message"), "0x" as const)),
        signTypedData: () => Effect.sync(() => (asked.push("typed data"), "0x" as const)),
      });
      const domain = { name: "Mine", verifyingContract: mine };
      const data = dataOf("Order", {}, { note: "", payload: "0x", legs: [], zone: { root: salt } });
      const { signTypedData, signMessage } = SmartAccount.nested(signer, domain);
      const long = { name: "n".repeat(0xffff), type: "bool" };
      const messageOf = (primaryType: string, more: Signer.TypedData["types"]) => ({
        ...data,
        primaryType,
        types: { ...data.types, ...more },
      });
      for (const [refused, said] of [
        [SmartAccount.nested(signer, { name: "Mine" }).signMessage("0x"), "no verifyingContract"],
        [SmartAccount.nested(signer, { name: "Mine" }).signTypedData(data), "no verifyingContract"],
        [signMessage("0x123"), "0x123"],
        [signTypedData({ ...data, message: {} }), "Order.note is missing"],
        [signTypedData({ ...data, domain: { app: "x" } }), "the field app"],
        [signTypedData({ ...data, primaryType: "Missing" }), "Missing is not declared"],
        [signTypedData({ ...data, primaryType: "EIP712Domain" }), "hold more than a domain"],
        [signTypedData(dataOf("order", {}, data.message)), "begin with a capital letter"],
        [signTypedData(messageOf("Order", { TypedDataSign: [] })), "declare TypedDataSign"],
        [
          signTypedData({
            domain: {},
            types: { Long: [long] },
            primaryType: "Long",
            message: { [long.name]: true },
          }),
          "has room for 65535",
        ],
      ] as const) {
        const error = yield* Effect.flip(refused);
        assert.strictEqual(error._tag, "SignerError");
        assert.include(error.message, said);
      }
      assert.deepStrictEqual(asked, []);
      const unbound = yield* Effect.flip(SmartAccount.hashNestedMessage({}, "0x"));
      assert.deepStrictEqual(
        [unbound._tag, unbound.reason._tag],
        ["TypedDataError", "InvalidDomain"],
      );
    }),
  );

  it.effect("keeps the domain an app declares, with its fields in its order", () =>
    Effect.gen(function* () {
      const domain = { verifyingContract: mine };
      const app = { name: "App", chainId: 5 };
      const own = [
        { name: "chainId", type: "uint256" },
        { name: "name", type: "string" },
      ];
      const plain = dataOf("Order", app, {
        note: "",
        payload: "0x",
        legs: [],
        zone: { root: salt },
      });
      const data = { ...plain, types: { ...plain.types, EIP712Domain: own } };
      const { signTypedData } = SmartAccount.nested(yield* Signer.Signer, domain);
      const parts = Hex.slice(yield* signTypedData(data), 65, 129);
      // the account finds the hash of the app in the two that follow the signature
      const hash = yield* Signature.hashTypedData(data);
      assert.strictEqual(yield* Hash.keccak256Hex(Hex.concat(["0x1901", parts])), hash);
      assert.notStrictEqual(hash, yield* Signature.hashTypedData(plain));
    }).pipe(Effect.provide(Alice)),
  );
});
