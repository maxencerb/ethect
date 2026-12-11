/**
 * RLP, transactions, signatures, EIP-191 and EIP-712: ethect next to viem and
 * ox. ethect's serialisation, digests and RLP are internal modules (the local
 * signer and `Signature` use them): they are imported from `dist` here.
 *
 *   cd packages/bench && vpx src/speed/crypto.bench.ts
 *
 * Groups whose name says `×N` time N operations per sample.
 */
import { Hex, Signature } from "@ethect/core";
import { Effect, Redacted, Result } from "effect";
import {
  Hex as OxHex,
  PersonalMessage as OxPersonalMessage,
  Rlp as OxRlp,
  Secp256k1 as OxSecp256k1,
  Signature as OxSignature,
  TxEnvelopeEip1559 as OxTxEip1559,
  TxEnvelopeEip7702 as OxTxEip7702,
  TxEnvelopeLegacy as OxTxLegacy,
  TypedData as OxTypedData,
} from "ox";
import {
  hashMessage,
  hashTypedData,
  recoverAddress,
  recoverMessageAddress,
  serializeTransaction,
  toRlp,
  verifyMessage,
} from "viem";
import {
  privateKeyToAddress,
  signMessage,
  signTransaction,
  signAuthorization,
} from "viem/accounts";
import * as Message from "../../../core/dist/crypto/Message.mjs";
import * as Rlp from "../../../core/dist/crypto/Rlp.mjs";
import * as Secp256k1 from "../../../core/dist/crypto/Secp256k1.mjs";
import * as Transaction from "../../../core/dist/crypto/Transaction.mjs";
import * as TypedData from "../../../core/dist/crypto/TypedData.mjs";
import { recoverable } from "../../../core/dist/crypto/signature/recoverable.mjs";
import { toHex as signatureToHex } from "../../../core/dist/crypto/signature/hex.mjs";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { compare } from "../harness.ts";
import { address, amount, bytes, plain, text, times, word } from "./fixtures/data.ts";
import * as PC from "./fixtures/proposedCrypto.ts";
import * as PT from "./fixtures/proposedTypedData.ts";

const FILE = "crypto";
const run = Effect.runSync;
const hexOf = (b: Uint8Array) => Hex.fromBytes(b);

const PRIVATE_KEY = word(12345, 50);
const ACCOUNT = privateKeyToAddress(PRIVATE_KEY).toLowerCase() as `0x${string}`;

// ---------------------------------------------------------------- RLP

{
  // a transaction's list: small integers, an address, 32-byte words, a calldata
  const list = [
    Uint8Array.of(1),
    Uint8Array.of(0x2a),
    bytes(4, 60),
    bytes(5, 61),
    bytes(3, 62),
    bytes(20, 63),
    bytes(9, 64),
    bytes(68, 65),
    [],
  ];
  await compare(
    FILE,
    "RLP encode a transaction-sized list ×1000",
    {
      ethect: times(1000, () => Rlp.encode(list)),
      "ethect (proposed)": times(1000, () => PC.rlpEncode(list)),
      viem: times(1000, () => toRlp(list as never, "bytes")),
      ox: times(1000, () => OxRlp.fromBytes(list as never)),
    },
    { same: plain },
  );
  const big = Array.from({ length: 1000 }, (_, index) => [
    bytes(20, index),
    [bytes(32, index + 1), bytes(32, index + 2)],
  ]);
  await compare(
    FILE,
    "RLP encode 1,000 [address, [key, key]] (an access list)",
    {
      ethect: () => Rlp.encode(big),
      "ethect (proposed)": () => PC.rlpEncode(big),
      viem: () => toRlp(big as never, "bytes"),
      ox: () => OxRlp.fromBytes(big as never),
    },
    { same: plain },
  );
}

// ---------------------------------------------------------------- transactions

const calldata = hexOf(bytes(68, 70));
const to = address(70);
const eip1559 = {
  chainId: 1,
  nonce: 42,
  maxPriorityFeePerGas: 1_500_000_000n,
  maxFeePerGas: 30_000_000_000n,
  gas: 120_000n,
  to,
  value: 10n ** 16n,
  data: calldata,
} as const;
const legacy = {
  chainId: 1,
  nonce: 42,
  gasPrice: 20_000_000_000n,
  gas: 21_000n,
  to,
  value: 10n ** 16n,
  data: calldata,
} as const;
const accessList = [{ address: address(71), storageKeys: [word(1, 72), word(2, 72)] }];

{
  await compare(
    FILE,
    "serialize EIP-1559 unsigned ×100",
    {
      ethect: times(100, () => Result.getOrThrow(Transaction.serialize(eip1559 as never))),
      "ethect (proposed)": times(100, () => Result.getOrThrow(PC.serialize(eip1559))),
      viem: times(100, () => serializeTransaction({ ...eip1559, type: "eip1559" })),
      ox: times(100, () =>
        OxTxEip1559.serialize(
          OxTxEip1559.from({ ...eip1559, input: calldata, data: undefined } as never),
        ),
      ),
    },
    { same: plain },
  );
  await compare(
    FILE,
    "serialize EIP-1559 + access list unsigned ×100",
    {
      ethect: times(100, () =>
        Result.getOrThrow(Transaction.serialize({ ...eip1559, accessList } as never)),
      ),
      "ethect (proposed)": times(100, () =>
        Result.getOrThrow(PC.serialize({ ...eip1559, accessList })),
      ),
      viem: times(100, () => serializeTransaction({ ...eip1559, accessList, type: "eip1559" })),
      ox: times(100, () =>
        OxTxEip1559.serialize(
          OxTxEip1559.from({ ...eip1559, accessList, input: calldata, data: undefined } as never),
        ),
      ),
    },
    { same: plain },
  );
  await compare(
    FILE,
    "serialize legacy (EIP-155) unsigned ×100",
    {
      ethect: times(100, () => Result.getOrThrow(Transaction.serialize(legacy as never))),
      "ethect (proposed)": times(100, () => Result.getOrThrow(PC.serialize(legacy))),
      viem: times(100, () => serializeTransaction({ ...legacy, type: "legacy" })),
      ox: times(100, () =>
        OxTxLegacy.serialize(
          OxTxLegacy.from({ ...legacy, input: calldata, data: undefined } as never),
        ),
      ),
    },
    { same: plain },
  );
  // ethect does not serialise EIP-7702: viem and ox alone, for reference
  const authorization = await signAuthorization({
    privateKey: PRIVATE_KEY,
    chainId: 1,
    address: address(73),
    nonce: 43,
  });
  await compare(
    FILE,
    "serialize EIP-7702 unsigned, 1 authorization ×100 (no ethect)",
    {
      viem: times(100, () =>
        serializeTransaction({ ...eip1559, authorizationList: [authorization], type: "eip7702" }),
      ),
      ox: times(100, () =>
        OxTxEip7702.serialize(
          OxTxEip7702.from({
            ...eip1559,
            input: calldata,
            data: undefined,
            authorizationList: [
              {
                address: authorization.address,
                chainId: authorization.chainId,
                nonce: BigInt(authorization.nonce),
                r: BigInt(authorization.r),
                s: BigInt(authorization.s),
                yParity: authorization.yParity!,
              },
            ],
          } as never),
        ),
      ),
    },
    { same: plain },
  );
}

{
  const key = Redacted.make(PRIVATE_KEY);
  /** The local signer's key handling (`signer/local/privateKey.ts`): read from its `Redacted`, used, wiped. */
  const withKey = <A>(use: (bytes: Uint8Array) => Result.Result<A, unknown>) => {
    const bytes = Result.getOrThrow(Secp256k1.privateKey(Redacted.value(key)));
    const used = use(bytes);
    bytes.fill(0);
    return Result.getOrThrow(used);
  };
  /** What `signer/local/local.ts` `sign` runs for a local key, without the Effect around it. */
  const localSignerPath = (transaction: typeof eip1559) => {
    const digest = Result.getOrThrow(Transaction.digest(transaction as never));
    // `account.signTransaction` hashes the transaction again (`fromSign.ts`)
    const again = Result.getOrThrow(Transaction.digest(transaction as never));
    const signed = withKey((bytes) => Result.map(Secp256k1.sign(again, bytes), signatureToHex));
    // `ours`: the signature has to recover the account
    const signature = Result.getOrThrow(recoverable(signed, digest, ACCOUNT as never));
    const raw = Result.getOrThrow(Transaction.serialize(transaction as never, signature));
    return { raw, hash: Result.getOrThrow(Transaction.hash(raw)) };
  };
  /** The same, hashing once and trusting the signature of a key it holds. */
  const oneDigestPath = (transaction: typeof eip1559) => {
    const digest = Result.getOrThrow(Transaction.digest(transaction as never));
    const signature = withKey((bytes) => Secp256k1.sign(digest, bytes));
    const raw = Result.getOrThrow(Transaction.serialize(transaction as never, signature));
    return { raw, hash: Result.getOrThrow(Transaction.hash(raw)) };
  };
  /** And with the proposed serialisation, hashing the bytes it has instead of reading them back from hex. */
  const proposedPath = (transaction: typeof eip1559) => {
    const digest = Hex.fromBytes(keccak_256(Result.getOrThrow(PC.encode(transaction))));
    const signature = withKey((bytes) => Secp256k1.sign(digest, bytes));
    const bytes = Result.getOrThrow(PC.encode(transaction, signature));
    return { raw: Hex.fromBytes(bytes), hash: Hex.fromBytes(keccak_256(bytes)) };
  };
  await compare(
    FILE,
    "sign EIP-1559 with a private key (serialize, hash, sign, serialize)",
    {
      "ethect (local signer path)": () => localSignerPath(eip1559).raw,
      "ethect (one digest, no recover)": () => oneDigestPath(eip1559).raw,
      "ethect (proposed)": () => proposedPath(eip1559).raw,
      viem: () =>
        signTransaction({ privateKey: PRIVATE_KEY, transaction: { ...eip1559, type: "eip1559" } }),
      ox: () => {
        const envelope = OxTxEip1559.from({
          ...eip1559,
          input: calldata,
          data: undefined,
        } as never);
        const signature = OxSecp256k1.sign({
          payload: OxTxEip1559.getSignPayload(envelope),
          privateKey: PRIVATE_KEY,
        });
        return OxTxEip1559.serialize(envelope, { signature });
      },
    },
    { same: plain },
  );
}

// ---------------------------------------------------------------- EIP-191

const message = text(60);
const digest = Result.getOrThrow(Message.digest(message));

{
  await compare(
    FILE,
    "hashMessage 60 chars ×1000",
    {
      ethect: times(1000, () => Result.getOrThrow(Message.digest(message))),
      viem: times(1000, () => hashMessage(message)),
      ox: times(1000, () => OxPersonalMessage.getSignPayload(OxHex.fromString(message))),
    },
    { same: plain },
  );
}

const messageSignature = await signMessage({ message, privateKey: PRIVATE_KEY });

{
  const key = Redacted.make(PRIVATE_KEY);
  await compare(
    FILE,
    "signMessage with a private key",
    {
      // `Signer.signMessage` of a local key: the message as hex, its digest, the key read, signed
      ethect: () => {
        const digest = Result.getOrThrow(Message.digest({ raw: Hex.fromUtf8(message) }));
        const bytes = Result.getOrThrow(Secp256k1.privateKey(Redacted.value(key)));
        const signed = Result.map(Secp256k1.sign(digest, bytes), signatureToHex);
        bytes.fill(0);
        return Result.getOrThrow(signed);
      },
      viem: () => signMessage({ message, privateKey: PRIVATE_KEY }),
      ox: () =>
        OxSignature.toHex(
          OxSecp256k1.sign({
            payload: OxPersonalMessage.getSignPayload(OxHex.fromString(message)),
            privateKey: PRIVATE_KEY,
          }),
        ),
    },
    { same: plain },
  );

  await compare(
    FILE,
    "recoverAddress (digest + 65-byte signature)",
    {
      "ethect recover (runSync)": () => run(Signature.recover(digest, messageSignature)),
      "ethect recoverResult": () =>
        Result.getOrThrow(Signature.recoverResult(digest, messageSignature)),
      viem: () => recoverAddress({ hash: digest, signature: messageSignature }),
      ox: () =>
        OxSecp256k1.recoverAddress({
          payload: digest,
          signature: OxSignature.fromHex(messageSignature),
        }),
    },
    { same: plain },
  );

  await compare(
    FILE,
    "recoverMessageAddress 60 chars",
    {
      "ethect recoverMessage (runSync)": () =>
        run(Signature.recoverMessage(message, messageSignature)),
      viem: () => recoverMessageAddress({ message, signature: messageSignature }),
      ox: () =>
        OxSecp256k1.recoverAddress({
          payload: OxPersonalMessage.getSignPayload(OxHex.fromString(message)),
          signature: OxSignature.fromHex(messageSignature),
        }),
    },
    { same: plain },
  );

  await compare(
    FILE,
    "verifyMessage, an EOA's signature (no node asked)",
    {
      // a signature that recovers the address is answered without the transport
      "ethect verifyMessage (runSync)": () =>
        run(
          Signature.verifyMessage({
            address: ACCOUNT as never,
            message,
            signature: messageSignature,
          }) as never,
        ),
      viem: () => verifyMessage({ address: ACCOUNT, message, signature: messageSignature }),
      ox: () =>
        OxSecp256k1.verify({
          address: ACCOUNT,
          payload: OxPersonalMessage.getSignPayload(OxHex.fromString(message)),
          signature: OxSignature.fromHex(messageSignature),
        }),
    },
    { same: (value) => value },
  );
}

// ---------------------------------------------------------------- EIP-712

const permit = {
  domain: { name: "USD Coin", version: "2", chainId: 1, verifyingContract: address(80) },
  types: {
    Permit: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
      { name: "value", type: "uint256" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
  },
  primaryType: "Permit",
  message: {
    owner: ACCOUNT,
    spender: address(81),
    value: amount(82),
    nonce: 3n,
    deadline: 1_900_000_000n,
  },
} as const;

const mail = {
  domain: { name: "Ether Mail", version: "1", chainId: 1, verifyingContract: address(83) },
  types: {
    Person: [
      { name: "name", type: "string" },
      { name: "wallets", type: "address[]" },
    ],
    Mail: [
      { name: "from", type: "Person" },
      { name: "to", type: "Person[]" },
      { name: "contents", type: "string" },
      { name: "attachment", type: "bytes" },
    ],
  },
  primaryType: "Mail",
  message: {
    from: { name: "Cow", wallets: [address(84), address(85)] },
    to: Array.from({ length: 4 }, (_, index) => ({
      name: `Bob ${index}`,
      wallets: [address(86 + index), address(90 + index), address(94 + index)],
    })),
    contents: text(80),
    attachment: hexOf(bytes(100, 98)),
  },
} as const;

for (const [name, data] of [
  ["Permit", permit],
  ["nested Mail (Person[4], address[3] each)", mail],
] as const) {
  await compare(
    FILE,
    `hashTypedData ${name}`,
    {
      ethect: () => Result.getOrThrow(TypedData.digest(data as never)),
      "ethect (proposed)": () => Result.getOrThrow(PT.digest(data)),
      viem: () => hashTypedData(data as never),
      ox: () => OxTypedData.getSignPayload(data as never),
    },
    { same: plain },
  );
}
