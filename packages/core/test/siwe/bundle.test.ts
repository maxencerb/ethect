import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: siwe", bundling, () => {
  it("a program ships the side of a sign-in it is on, and nothing of the other", async () => {
    // a message of each part, and the bytes ERC-6492 ends a wrapped signature with
    const [validator, nonces, prompt, recap] = [
      "6492649264926492",
      "The nonce was used already",
      "wallet_connect",
      "I further authorize the stated URI",
    ];
    const using = (names: string) =>
      bundled(`import { Siwe } from ${entry("siwe")}; console.log(${names});`);
    const browser = await using("Siwe.signIn");
    assert.include(browser, "wants you to sign in");
    for (const other of [validator, nonces, prompt, recap, "eth_call"]) {
      assert.notInclude(browser, other);
    }
    // nor, with the wallet that signs, what a node says of a transaction
    const page = await bundled(
      `import { Effect } from "effect";
       import { SignOnly } from ${entry("index")};
       import { Siwe } from ${entry("siwe")};
       globalThis.signIn = (wallet, fields) =>
         Siwe.signIn(fields).pipe(Effect.provide(SignOnly.wallet(wallet)));`,
    );
    assert.include(page, "personal_sign");
    for (const other of ["nonce too low", "blockTimestamp"]) assert.notInclude(page, other);
    // nor, when it connects by signing in, what a signer can do beyond that
    const connecting = await using("Siwe.connect");
    for (const its of [prompt, "personal_sign"]) assert.include(connecting, its);
    for (const other of ["eth_signTypedData_v4", "eth_sendTransaction"]) {
      assert.notInclude(connecting, other);
    }
    const server = await using("Siwe.nonce, Siwe.Nonces.memory, Siwe.verify");
    assert.include(server, validator);
    assert.include(server, nonces);
    for (const other of [prompt, recap, "siwe-nonce:"]) {
      assert.notInclude(server, other);
    }
    // giving a nonce is no more than that
    const giving = await using("Siwe.nonce, Siwe.Nonces.memory");
    assert.notInclude(giving, "wants you to sign in");
  });
});
