import { Effect, Option } from "effect";
import type { Address } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";

/** A lookup as a recording names it: which function, and with what. */
export type Lookup =
  | { readonly lookup: "address"; readonly args: readonly [string, { coinType: number }?] }
  | { readonly lookup: "name"; readonly args: readonly [string, { coinType: number }?] }
  | { readonly lookup: "text"; readonly args: readonly [string, string] }
  | { readonly lookup: "avatar"; readonly args: readonly [string] };

/** What a lookup gave: the answer, `null` for none, or the failure it ended with. */
export type Answer = string | null | { readonly failed: string; readonly reason?: string };

/** The coin type of an EVM chain (ENSIP-11). */
export const coinTypeOf = (chainId: number): number => 0x80000000 + chainId;

/**
 * The lookups recorded on mainnet, each under the name of its file in
 * `test/fixtures/ens/lookups/`. `record.ts` asks them of a node, and
 * `recorded.test.ts` replays what it wrote.
 */
export const lookups: { readonly [file: string]: Lookup } = {
  // a name to its address
  address: { lookup: "address", args: ["vitalik.eth"] },
  "address-normalised": { lookup: "address", args: ["Nick.ETH"] },
  // a cyclist, a joiner, the male sign and the selector that asks for an emoji
  "address-emoji": {
    lookup: "address",
    args: ["RaFFY\ud83d\udeb4\u200d\u2642\ufe0f.eTh"],
  },
  "address-subname": { lookup: "address", args: ["ricmoo.firefly.eth"] },
  "address-no-resolver": { lookup: "address", args: ["thisnamedoesnotexist-xyz12345.eth"] },
  "address-no-record": { lookup: "address", args: ["dao.eth"] },
  "address-coin-type-eth": { lookup: "address", args: ["vitalik.eth", { coinType: 60 }] },
  "address-coin-type-base": {
    lookup: "address",
    args: ["jesse.base.eth", { coinType: coinTypeOf(8453) }],
  },
  "address-coin-type-none": {
    lookup: "address",
    args: ["vitalik.eth", { coinType: coinTypeOf(10) }],
  },
  // offchain names: the resolver names a gateway
  "address-offchain": { lookup: "address", args: ["jesse.base.eth"] },
  "address-offchain-example": { lookup: "address", args: ["1.offchainexample.eth"] },
  "address-offchain-unknown": { lookup: "address", args: ["nonexistent-zzz-12345.cb.id"] },
  "address-dns": { lookup: "address", args: ["ensfairy.xyz"] },
  "address-dns-unknown": { lookup: "address", args: ["nonexistent-zzz-12345.xyz"] },
  // an address to its primary name
  name: { lookup: "name", args: ["0xd8da6bf26964af9d7eed9e03e53415d37aa96045"] },
  "name-other": { lookup: "name", args: ["0xb8c2c29ee19d8307cb7255e1cd9cbde883a267d5"] },
  "name-none": { lookup: "name", args: ["0x000000000000000000000000000000000000dead"] },
  "name-not-pointing-back": {
    lookup: "name",
    args: ["0xb137c04be1e8fc36bfbf7d3ae9254e90c9d21d0f"],
  },
  "name-without-resolver": {
    lookup: "name",
    args: ["0x68bacf3eb8272a7e21c6b458efa5490ff0b7f8b2"],
  },
  "name-on-base": {
    lookup: "name",
    args: ["0x2211d1d0020daea8039e46cf1367962070d77da9", { coinType: coinTypeOf(8453) }],
  },
  // text records
  text: { lookup: "text", args: ["vitalik.eth", "url"] },
  "text-twitter": { lookup: "text", args: ["nick.eth", "com.twitter"] },
  "text-empty": { lookup: "text", args: ["vitalik.eth", "a-key-nobody-set"] },
  "text-no-resolver": { lookup: "text", args: ["thisnamedoesnotexist-xyz12345.eth", "url"] },
  "text-offchain": { lookup: "text", args: ["jesse.base.eth", "url"] },
  // avatars, of each kind
  "avatar-https": { lookup: "avatar", args: ["ens.eth"] },
  "avatar-ipfs": { lookup: "avatar", args: ["luc.eth"] },
  "avatar-ipfs-v0": { lookup: "avatar", args: ["cdixon.eth"] },
  "avatar-erc721-onchain": { lookup: "avatar", args: ["premm.eth"] },
  "avatar-erc1155": { lookup: "avatar", args: ["sassal.eth"] },
  "avatar-erc721-unreadable": { lookup: "avatar", args: ["matoken.eth"] },
  "avatar-none": { lookup: "avatar", args: ["uniswap.eth"] },
  "avatar-offchain": { lookup: "avatar", args: ["jesse.base.eth"] },
};

const ask = ({ lookup, args }: Lookup) => {
  switch (lookup) {
    case "address":
      return Ens.address(...args);
    case "name":
      return Ens.name(args[0] as Address.Address, args[1]);
    case "text":
      return Ens.text(...args);
    case "avatar":
      return Ens.avatar(...args);
  }
};

/** Makes a lookup, and gives how it ended as a recording writes it. */
export const answerOf = (lookup: Lookup): Effect.Effect<Answer, never, Ens.Ens> =>
  Effect.match(ask(lookup), {
    onSuccess: (found): Answer => Option.getOrNull(found),
    onFailure: (failure): Answer =>
      failure._tag === "EnsError"
        ? { failed: failure._tag, reason: failure.reason }
        : { failed: failure._tag },
  });
