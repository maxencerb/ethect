import { assert, describe, it } from "@effect/vitest";
import type { Address, Hash } from "../../src/index.ts";
import { type Carried, contentOf } from "../../src/internal/content.ts";

const to = `0x${"b0".repeat(20)}` as Address.Address;
const call: Carried = { to, data: "0xabcd", value: 5n };
const blob = `0x01${"0b".repeat(31)}` as Hash.Hash;
const authorization = {
  chainId: 1n,
  address: to,
  nonce: 7n,
  yParity: 1,
  r: "0x0a",
  s: "0x0b",
} as const;

describe("what a transaction does, as one hash", () => {
  // Stored in a pending, and compared by a later version: these never change.
  it.each([
    ["a call", call, "0xda2b2a3c1445e92f5df4da1f114be8db7cccba8b9f19f1d0ab44630a29109e84"],
    [
      "a deployment",
      { data: "0x6080", value: 0n },
      "0x74b59a513808d04154abb7742c53e7547f9ef175c48f9ed89b46c866aae87a8e",
    ],
    [
      "blobs",
      { ...call, blobVersionedHashes: [blob] },
      "0x7eadbfd0adca9271b96f3f4bd4d97707678bfede0e30a63a005eb57e33db9c70",
    ],
    [
      "delegations",
      { ...call, authorizationList: [authorization] },
      "0x2acdbf1f445eb510cabf0b5965e3c8f76ba7db68ebe801c399315318f7b1f376",
    ],
  ] as const)("of %s is what it always was", (_, carried, hash) => {
    assert.strictEqual<string>(contentOf(carried), hash);
  });

  it("each part of it counts", () => {
    const all = [
      call,
      { ...call, to: undefined },
      { ...call, data: "0xabce" as const },
      { ...call, value: 6n },
      { ...call, blobVersionedHashes: [blob] },
      { ...call, authorizationList: [authorization] },
      { ...call, blobVersionedHashes: [blob], authorizationList: [authorization] },
      { ...call, authorizationList: [authorization, authorization] },
      // more than a number holds
      { ...call, authorizationList: [{ ...authorization, chainId: 2n ** 60n }] },
      { ...call, authorizationList: [{ ...authorization, chainId: 2n ** 60n + 1n }] },
    ].map(contentOf);
    assert.strictEqual(new Set(all).size, all.length);
  });

  it("an authorization whose signature has no digit has a hash of its own", () => {
    const zero = { ...authorization, r: "0x0" } as const;
    const none = { ...authorization, r: "0x" } as const;
    const of = (one: typeof zero | typeof none) => contentOf({ ...call, authorizationList: [one] });
    assert.notStrictEqual(of(none), of(zero));
    assert.strictEqual(of({ ...authorization, r: "0x00" } as never), of(zero));
  });

  it("hex is read in either case, and with its leading zeros or without", () => {
    assert.strictEqual(contentOf({ ...call, data: "0xABCD" }), contentOf(call));
    const short = { ...authorization, r: "0xA", s: "0xB" } as const;
    assert.strictEqual(
      contentOf({ ...call, authorizationList: [short] }),
      contentOf({ ...call, authorizationList: [authorization] }),
    );
  });

  it("empty lists are none", () => {
    assert.strictEqual(
      contentOf({ ...call, blobVersionedHashes: [], authorizationList: [] }),
      contentOf(call),
    );
  });
});
