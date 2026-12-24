/**
 * Nothing in `src/crypto` throws. Garbage is anything a function's types let
 * through: any text where hex is expected, any number, any integer, bytes of
 * any length, and for typed data, which comes from outside, anything at all.
 */
import { assert, describe, it } from "@effect/vitest";
import { Result, Schema } from "effect";
import * as Message from "../../src/crypto/Message.ts";
import * as Rlp from "../../src/crypto/Rlp.ts";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import * as Signature from "../../src/crypto/Signature.ts";
import { recoverable } from "../../src/crypto/signature/recoverable.ts";
import * as Transaction from "../../src/crypto/Transaction.ts";
import * as TypedData from "../../src/crypto/TypedData.ts";
import { Hex } from "../../src/index.ts";
import { accounts, Digest } from "./keys.ts";
import { mail } from "./typedData.fixtures.ts";

/** Any text, hex or not, where hex is expected. */
const Text = Schema.Union([Schema.String, Hex.schema]) as never as Schema.Codec<Hex.Hex>;
const Parity = Schema.Literals([0, 1]);

const { address, key } = accounts[0]!;
const digest = `0x${"5c".repeat(32)}` as const;

/** Whether every one of them is a result, which a throw would have kept from being made. */
const areResults = (results: ReadonlyArray<unknown>) =>
  assert.isTrue(results.every((result) => Result.isResult(result)));

const valid: Transaction.Unsigned = {
  chainId: 1,
  nonce: 0,
  gas: 21_000n,
  to: address,
  data: "0x",
  value: 1n,
  maxFeePerGas: 2n,
  maxPriorityFeePerGas: 1n,
};

/** A transaction whose every field is of its type, and nothing more. */
const Garbage = Schema.Struct({
  chainId: Schema.Number,
  nonce: Schema.Number,
  gas: Schema.BigInt,
  value: Schema.BigInt,
  to: Schema.UndefinedOr(Text),
  data: Text,
  gasPrice: Schema.UndefinedOr(Schema.BigInt),
  maxFeePerGas: Schema.UndefinedOr(Schema.BigInt),
  maxPriorityFeePerGas: Schema.UndefinedOr(Schema.BigInt),
  accessList: Schema.UndefinedOr(
    Schema.Array(Schema.Struct({ address: Text, storageKeys: Schema.Array(Text) })),
  ),
  maxFeePerBlobGas: Schema.UndefinedOr(Schema.BigInt),
  blobVersionedHashes: Schema.UndefinedOr(Schema.Array(Text)),
  authorizationList: Schema.UndefinedOr(
    Schema.Array(
      Schema.Struct({
        chainId: Schema.Number,
        address: Text,
        nonce: Schema.Number,
        yParity: Schema.Number,
        r: Text,
        s: Text,
      }),
    ),
  ),
  type: Schema.UndefinedOr(Schema.String),
});

describe("nothing throws", () => {
  it.prop(
    "Secp256k1",
    [Text, Schema.Uint8Array, Schema.BigInt, Schema.BigInt, Parity],
    ([text, bytes, r, s, yParity]) => {
      areResults([
        Secp256k1.privateKey(text),
        Secp256k1.publicKey(bytes),
        Secp256k1.address(text),
        Secp256k1.sign(text, bytes),
        Secp256k1.sign(text, key),
        Secp256k1.sign(digest, bytes),
        Secp256k1.recover(text, { r, s, yParity }),
        Secp256k1.recover(digest, { r, s, yParity }),
      ]);
    },
  );

  it.prop(
    "Signature",
    [Text, Text, Hex.sized(64), Hex.sized(65), Digest, Schema.BigInt, Schema.BigInt, Parity],
    ([text, other, short, long, generated, r, s, yParity]) => {
      areResults([
        Signature.fromHexResult(text),
        Signature.fromHexResult(short),
        Signature.fromHexResult(long),
        recoverable(text, other, address),
        recoverable(short, generated, address),
        recoverable(long, generated, address),
        recoverable(short, other, text as never),
      ]);
      assert.isString(Signature.toHex({ r, s, yParity }));
    },
  );

  it.prop(
    "Transaction",
    [Garbage, Schema.BigInt, Schema.BigInt, Parity, Text],
    ([garbage, r, s, yParity, text]) => {
      const fields = garbage as Transaction.Unsigned;
      // every field wrong at once, then one at a time in a transaction that is otherwise right
      const transactions = [
        fields,
        ...Object.entries(fields).map(([name, value]) => ({ ...valid, [name]: value })),
      ];
      areResults(
        transactions.flatMap((transaction) => [
          Transaction.serializeResult(transaction),
          Transaction.serializeResult(transaction, { r, s, yParity }),
          Transaction.digestResult(transaction),
        ]),
      );
      areResults([
        Transaction.serializeResult(valid, { r, s, yParity }),
        Transaction.hashResult(fields, { r, s, yParity }),
        Transaction.parseResult(text),
        Transaction.senderResult(text),
      ]);
    },
  );

  it.prop("Transaction, from any bytes after the byte of a type", [Schema.Uint8Array], ([rest]) => {
    const digits = Hex.fromBytes(rest).slice(2);
    areResults([Rlp.decode(rest), Transaction.parseResult(`0x${digits}`)]);
    for (const type of ["01", "02", "03", "04", "c0", "f8", "ff"]) {
      areResults([
        Transaction.parseResult(`0x${type}${digits}`),
        Transaction.senderResult(`0x${type}${digits}`),
      ]);
    }
  });

  it.prop("Message", [Schema.String, Text], ([text, raw]) => {
    areResults([Message.digest(text), Message.digest({ raw })]);
  });

  it.prop(
    "TypedData",
    [Schema.Unknown, Schema.Unknown, Schema.Unknown, Schema.Unknown, Schema.Json],
    ([domain, types, primaryType, message, json]) => {
      const elementary = ["address", "bool", "bytes", "bytes8", "string", "uint64", "int256"];
      const values = [domain, types, primaryType, message, json];
      areResults([
        ...values.map((value) => TypedData.digest(value as never)),
        TypedData.digest({ domain, types, primaryType, message } as never),
        // one part wrong at a time, in typed data that is otherwise right
        ...values.flatMap((value) => [
          TypedData.digest({ ...mail, domain: value as never }),
          TypedData.digest({ ...mail, types: value as never }),
          TypedData.digest({ ...mail, types: { ...mail.types, Person: value as never } }),
          TypedData.digest({ ...mail, types: { ...mail.types, Mail: [value as never] } }),
          TypedData.digest({ ...mail, primaryType: value as never }),
          TypedData.digest({ ...mail, message: value as never }),
          TypedData.digest({ ...mail, message: { ...mail.message, from: value } }),
          TypedData.digest({ ...mail, message: { ...mail.message, contents: value } }),
        ]),
        // any value against every kind of type
        ...elementary
          .flatMap((type) => [type, `${type}[]`, `${type}[2][]`])
          .flatMap((type) =>
            values.map((value) =>
              TypedData.digest({
                domain: {},
                types: { Box: [{ name: "value", type }] },
                primaryType: "Box",
                message: { value },
              }),
            ),
          ),
      ]);
    },
  );
});
