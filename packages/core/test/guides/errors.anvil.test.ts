import { assert } from "@effect/vitest";
import { Effect, Schedule } from "effect";
import { Abi, type Address, Contract, Erc721, Signer, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { Nft as NftFixture } from "../contract/definitions.ts";
import * as NftCode from "../fixtures/contracts/Nft.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly, sendNow } from "../tx/kit.ts";

// The program of `guides/errors`, run as the page has it. Only what surrounds it differs: the
// node is the one of the harness, the key is anvil's first, and the NFT is the fixture.

// --- the page ---------------------------------------------------------------------------------

// ERC-721 declares no error. This adds the one the collection reverts with.
const Nft = Contract.extend(Erc721, Abi.parse(["error ERC721NonexistentToken(uint256 tokenId)"]));

// In a read, the error of the contract is the failure itself.
const ownerOf = (nft: Address.Address, tokenId: bigint) =>
  Nft(nft)
    .ownerOf(tokenId)
    .pipe(Effect.catchTag("ERC721NonexistentToken", () => Effect.succeed(undefined)));

// In a send, the failure is `TxReverted`, and the error of the contract is its `reason`.
const give = (nft: Address.Address, to: Address.Address, tokenId: bigint) =>
  Effect.gen(function* () {
    const me = yield* Signer.address;
    const receipt = yield* Nft(nft).transferFrom(me, to, tokenId).pipe(Tx.send);
    return `Sent in block ${receipt.blockNumber}`;
  }).pipe(
    Effect.catchReason("TxReverted", "ERC721NonexistentToken", (reason) =>
      Effect.succeed(`Token ${reason.tokenId} does not exist`),
    ),
  );

// Every failure has a `_tag` and a `message`: one line turns what is left into text.
const giveMessage = (nft: Address.Address, to: Address.Address, tokenId: bigint) =>
  give(nft, to, tokenId).pipe(
    Effect.catchTag("SignerRejected", () => Effect.succeed("You refused to sign")),
    Effect.catch((error) => Effect.succeed(`${error._tag}: ${error.message}`)),
  );

// "The node, not the contract"
const patient = (nft: Address.Address, tokenId: bigint) =>
  ownerOf(nft, tokenId).pipe(
    // A read can be repeated: it changes nothing.
    Effect.retry({
      while: (error) => error._tag === "TransportError",
      schedule: Schedule.exponential("250 millis"),
      times: 4,
    }),
    // No transport gives up by itself: the limit is yours.
    Effect.timeout("10 seconds"),
  );

// --- what surrounds it ------------------------------------------------------------------------

/** An NFT of which the first account holds token 1, and nobody token 42. */
const minted = Effect.gen(function* () {
  const [alice, bob] = (yield* Eth.accounts()) as [Address.Address, Address.Address];
  const nft = yield* deploy(NftCode);
  yield* sendNow(alice, NftFixture(nft).mint(alice, 1n));
  yield* sendNow(alice, NftFixture(nft).mint(bob, 2n));
  return { alice, bob, nft };
});

anvil("guides/errors", (it) => {
  it.effect("in a read, the error of the contract is caught by its tag", () =>
    Effect.gen(function* () {
      const { alice, nft } = yield* minted;
      assert.strictEqual(yield* ownerOf(nft, 1n), alice);
      assert.isUndefined(yield* ownerOf(nft, 42n));
      // a contract that reverts is not retried: only a node that does not answer is
      assert.strictEqual(yield* patient(nft, 1n), alice);
      assert.isUndefined(yield* patient(nft, 42n));
    }),
  );

  it.effect("in a send, it is the reason of TxReverted, and nothing was sent", () =>
    Effect.gen(function* () {
      const { alice, bob, nft } = yield* minted;
      const before = yield* Eth.getTransactionCount(alice, "pending");
      assert.strictEqual(yield* give(nft, bob, 42n), "Token 42 does not exist");
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before);
      assert.match(yield* give(nft, bob, 1n), /^Sent in block \d+$/);
      assert.strictEqual(yield* ownerOf(nft, 1n), bob);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a revert the signatures do not declare keeps its tag and has a message", () =>
    Effect.gen(function* () {
      const { alice, nft } = yield* minted;
      // Token 2 is not the sender's: the NFT reverts with ERC721IncorrectOwner, which the
      // three signatures of the page do not declare.
      const text = yield* giveMessage(nft, alice, 2n);
      assert.match(
        text,
        /^TxReverted: The call at index 0 reverted: Reverted with data no declared/,
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a user who refuses is `SignerRejected`, caught by its tag", () =>
    Effect.gen(function* () {
      const { alice, bob, nft } = yield* minted;
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        approve: () => Effect.succeed(false),
      });
      const text = yield* giveMessage(nft, bob, 1n).pipe(
        Effect.provide(Signer.wallet(wallet.provider)),
      );
      assert.strictEqual(text, "You refused to sign");
    }).pipe(quickly),
  );
});
