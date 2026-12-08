import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { anvil as local } from "../../src/chains.ts";
import { Address, Call, Transport, Tx } from "../../src/index.ts";
import { anvil } from "../harness/anvil.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";

// The programs of `getting-started/quick-start`, run as the page has them, on an anvil started
// with no option, as the page starts one. Only what surrounds them differs: the URL is the one
// of the harness, and the key is anvil's first, which the page reads from the environment.

// --- the page ---------------------------------------------------------------------------------

// `read.ts`
// anvil's first account
const ACCOUNT = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

// Three values, read together at one block.
const read = Call.all({
  chainId: Call.chainId,
  block: Call.blockNumber,
  balance: Call.balance(ACCOUNT),
});

// `send.ts`
// anvil's second account
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const send = Effect.gen(function* () {
  // One ether: signed with the key, sent, and waited for until it is in a block.
  const receipt = yield* Tx.send(Call.make({ to: TO, value: 10n ** 18n }));
  return { block: receipt.blockNumber, balance: yield* Call.balance(TO) };
});

// "When it fails"
const careful = read.pipe(
  Effect.map(({ block }) => `block ${block}`),
  // the node is not running, or the URL is wrong
  Effect.catchReason("TransportError", "Unreachable", () => Effect.succeed("no node at this URL")),
);

// --- what surrounds it ------------------------------------------------------------------------

anvil("getting-started/quick-start", (it) => {
  it.effect("read.ts: the chain id, the block and a balance, as the page prints them", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* read, { chainId: 31337, block: 0n, balance: 10n ** 22n });
    }),
  );

  it.effect("send.ts: one ether to the second account, in the first block", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* send, { block: 1n, balance: 10n ** 22n + 10n ** 18n });
      assert.strictEqual(yield* careful, "block 1");
    }).pipe(Effect.provide(Alice), quickly),
  );
});

it.live("when it fails: no node at the URL is a value, not a rejected promise", () =>
  careful.pipe(
    // port 9 is the discard service: nothing listens there
    Effect.provide(Transport.layer(local.pipe(Transport.http("http://127.0.0.1:9")))),
    Effect.provide(FetchHttpClient.layer),
    Effect.tap((text) => Effect.sync(() => assert.strictEqual(text, "no node at this URL"))),
  ),
);
