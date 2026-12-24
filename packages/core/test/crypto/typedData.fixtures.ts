import type { Signer } from "../../src/index.ts";

const token = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const owner = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const spender = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

/** The example of EIP-712 itself. */
export const mail: Signer.TypedData = {
  domain: {
    name: "Ether Mail",
    version: "1",
    chainId: 1,
    verifyingContract: "0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC",
  },
  types: {
    Person: [
      { name: "name", type: "string" },
      { name: "wallet", type: "address" },
    ],
    Mail: [
      { name: "from", type: "Person" },
      { name: "to", type: "Person" },
      { name: "contents", type: "string" },
    ],
  },
  primaryType: "Mail",
  message: {
    from: { name: "Cow", wallet: "0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826" },
    to: { name: "Bob", wallet: "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB" },
    contents: "Hello, Bob!",
  },
};

/** An ERC-2612 permit. */
export const permit: Signer.TypedData = {
  domain: { name: "USD Coin", version: "2", chainId: 1, verifyingContract: token },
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
  message: { owner, spender, value: 1_000_000n, nonce: 0n, deadline: 2n ** 256n - 1n },
};

/** A Permit2 batch: an array of structs in a struct. */
export const permit2Batch: Signer.TypedData = {
  domain: {
    name: "Permit2",
    chainId: 1,
    verifyingContract: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
  },
  types: {
    PermitBatch: [
      { name: "details", type: "PermitDetails[]" },
      { name: "spender", type: "address" },
      { name: "sigDeadline", type: "uint256" },
    ],
    PermitDetails: [
      { name: "token", type: "address" },
      { name: "amount", type: "uint160" },
      { name: "expiration", type: "uint48" },
      { name: "nonce", type: "uint48" },
    ],
  },
  primaryType: "PermitBatch",
  message: {
    details: [
      { token, amount: 2n ** 160n - 1n, expiration: 1_900_000_000, nonce: 0 },
      {
        token: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
        amount: 5_000_000n,
        expiration: 1_900_000_000,
        nonce: 7,
      },
    ],
    spender,
    sigDeadline: 1_900_000_000n,
  },
};

/** A Seaport order: two arrays of structs, fixed bytes, and types in an order that is not alphabetical. */
export const seaportOrder: Signer.TypedData = {
  domain: {
    name: "Seaport",
    version: "1.5",
    chainId: 1,
    verifyingContract: "0x00000000000000ADc04C56Bf30aC9d3c0aAF14dC",
  },
  types: {
    OrderComponents: [
      { name: "offerer", type: "address" },
      { name: "zone", type: "address" },
      { name: "offer", type: "OfferItem[]" },
      { name: "consideration", type: "ConsiderationItem[]" },
      { name: "orderType", type: "uint8" },
      { name: "startTime", type: "uint256" },
      { name: "endTime", type: "uint256" },
      { name: "zoneHash", type: "bytes32" },
      { name: "salt", type: "uint256" },
      { name: "conduitKey", type: "bytes32" },
      { name: "counter", type: "uint256" },
    ],
    OfferItem: [
      { name: "itemType", type: "uint8" },
      { name: "token", type: "address" },
      { name: "identifierOrCriteria", type: "uint256" },
      { name: "startAmount", type: "uint256" },
      { name: "endAmount", type: "uint256" },
    ],
    ConsiderationItem: [
      { name: "itemType", type: "uint8" },
      { name: "token", type: "address" },
      { name: "identifierOrCriteria", type: "uint256" },
      { name: "startAmount", type: "uint256" },
      { name: "endAmount", type: "uint256" },
      { name: "recipient", type: "address" },
    ],
  },
  primaryType: "OrderComponents",
  message: {
    offerer: owner,
    zone: "0x0000000000000000000000000000000000000000",
    offer: [
      {
        itemType: 2,
        token: "0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D",
        identifierOrCriteria: 1234n,
        startAmount: 1n,
        endAmount: 1n,
      },
    ],
    consideration: [
      {
        itemType: 0,
        token: "0x0000000000000000000000000000000000000000",
        identifierOrCriteria: 0n,
        startAmount: 97_500_000_000_000_000_000n,
        endAmount: 97_500_000_000_000_000_000n,
        recipient: owner,
      },
      {
        itemType: 0,
        token: "0x0000000000000000000000000000000000000000",
        identifierOrCriteria: 0n,
        startAmount: 2_500_000_000_000_000_000n,
        endAmount: 2_500_000_000_000_000_000n,
        recipient: "0x0000a26b00c1F0DF003000390027140000fAa719",
      },
    ],
    orderType: 0,
    startTime: 1_700_000_000n,
    endTime: 1_900_000_000n,
    zoneHash: `0x${"00".repeat(32)}`,
    salt: 0x360c6ebe0000000000000000000000000000000000000000a1b2c3d4e5f60718n,
    conduitKey: "0x0000007b02230091a7ed01230072f7006a004d60a8d4e71d599b8104250f0000",
    counter: 0n,
  },
};

/**
 * Every kind of value: integers of both signs at their bounds, fixed and
 * dynamic bytes, arrays of fixed and of any length, arrays of arrays, a struct
 * that holds itself, and the salt of a domain.
 */
export const everything: Signer.TypedData = {
  domain: { salt: `0x${"5a".repeat(32)}`, name: "Everything" },
  types: {
    Everything: [
      { name: "least", type: "int256" },
      { name: "greatest", type: "int256" },
      { name: "small", type: "int8" },
      { name: "byte", type: "uint8" },
      { name: "flag", type: "bool" },
      { name: "selector", type: "bytes4" },
      { name: "word", type: "bytes32" },
      { name: "blob", type: "bytes" },
      { name: "empty", type: "bytes" },
      { name: "text", type: "string" },
      { name: "pair", type: "uint256[2]" },
      { name: "grid", type: "int16[2][]" },
      { name: "none", type: "address[]" },
      { name: "texts", type: "string[]" },
      { name: "blobs", type: "bytes[]" },
      { name: "chain", type: "Link" },
      { name: "links", type: "Link[2]" },
    ],
    Link: [
      { name: "id", type: "uint64" },
      { name: "next", type: "Link[]" },
    ],
  },
  primaryType: "Everything",
  message: {
    least: -(2n ** 255n),
    greatest: 2n ** 255n - 1n,
    small: -128,
    byte: 255,
    flag: true,
    selector: "0xa9059cbb",
    word: `0x${"ab".repeat(32)}`,
    blob: "0xdeadbeef00",
    empty: "0x",
    text: "héllo, wörld 🦊",
    pair: [0n, 2n ** 256n - 1n],
    grid: [
      [-1, 1],
      [-32768, 32767],
    ],
    none: [],
    texts: ["", "a", "b"],
    blobs: ["0x", "0x00"],
    chain: { id: 1, next: [{ id: 2, next: [{ id: 3, next: [] }] }] },
    links: [
      { id: 2n ** 64n - 1n, next: [] },
      { id: 0, next: [] },
    ],
  },
};

/** The types name `EIP712Domain` themselves, as what goes to a wallet does. */
export const declaredDomain: Signer.TypedData = {
  ...mail,
  types: {
    ...mail.types,
    EIP712Domain: [
      { name: "name", type: "string" },
      { name: "version", type: "string" },
      { name: "chainId", type: "uint256" },
      { name: "verifyingContract", type: "address" },
    ],
  },
};

/**
 * {@link seaportOrder}, as an app that lies writes it. It declares one struct, and the names of its
 * fields hold the commas and the parentheses of the real type: EIP-712 writes the same text for
 * the two, and each word is the one of the real order. The hashes of the offer and of the
 * consideration are shown as `startTime` and `endTime`.
 */
export const forgedOrder: Signer.TypedData = {
  ...seaportOrder,
  types: {
    OrderComponents: [
      { type: "address", name: "offerer" },
      {
        type: "address",
        name: "zone,OfferItem[] offer,ConsiderationItem[] consideration,uint8 orderType",
      },
      { type: "uint256", name: "startTime" },
      { type: "uint256", name: "endTime" },
      { type: "bytes32", name: "zoneHash" },
      { type: "uint256", name: "salt" },
      { type: "bytes32", name: "conduitKey" },
      { type: "uint256", name: "counter)ConsiderationItem(uint8 itemType,address token" },
      { type: "uint256", name: "identifierOrCriteria" },
      { type: "uint256", name: "startAmount" },
      {
        type: "uint256",
        name: "endAmount,address recipient)OfferItem(uint8 itemType,address token,uint256 identifierOrCriteria,uint256 startAmount,uint256 endAmount",
      },
    ],
  },
  // each value is a word of the real order, under the name of another field
  message: {
    offerer: owner,
    "zone,OfferItem[] offer,ConsiderationItem[] consideration,uint8 orderType":
      "0x0000000000000000000000000000000000000000",
    startTime: "0xbadd588790c0dcd595f70dfd872107daf3e73bf9ad979f089845e5e384dac817", // the offer
    endTime: "0xe72d55e154474a0ef18030ed28bc28edfb9f99d5e2d05323e6b3da3301d36ebf", // the price
    zoneHash: `0x${"00".repeat(32)}`,
    salt: 1_700_000_000n,
    conduitKey: `0x${1_900_000_000n.toString(16).padStart(64, "0")}`,
    "counter)ConsiderationItem(uint8 itemType,address token": 0n,
    identifierOrCriteria: 0x360c6ebe0000000000000000000000000000000000000000a1b2c3d4e5f60718n,
    startAmount: "0x7b02230091a7ed01230072f7006a004d60a8d4e71d599b8104250f0000",
    "endAmount,address recipient)OfferItem(uint8 itemType,address token,uint256 identifierOrCriteria,uint256 startAmount,uint256 endAmount":
      0n,
  },
};

export const all = { mail, permit, permit2Batch, seaportOrder, everything, declaredDomain };
