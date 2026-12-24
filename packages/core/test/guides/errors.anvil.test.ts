import { assert } from "@effect/vitest";
import { Cause, Effect, Option, Schedule } from "effect";
import { encodeErrorResult } from "viem";
import {
  Abi,
  type Address,
  Call,
  Contract,
  Erc20,
  Erc721,
  Err,
  type Hex,
  Signer,
  Tx,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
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

// "Skip a contract that refuses"
const holding = (token: Address.Address, owner: Address.Address) =>
  Call.all({
    symbol: Erc20(token).symbol(),
    units: Erc20(token).balanceOf(owner),
  }).pipe(Effect.catchTag(Call.contractTags, () => Effect.succeed(undefined)));

// "Find the read that failed"
const symbolOf = Effect.fn("symbolOf")(function* (token: Address.Address) {
  return yield* Erc20(token).symbol();
});

// "An error inside an error"
const Router = Abi.parse([
  "function execute(bytes commands, bytes[] inputs) payable",
  "error ExecutionFailed(uint256 commandIndex, bytes message)",
]);
class TooLittleReceived extends Err.make("V3TooLittleReceived", {}) {}

const swap = (router: Address.Address, commands: Hex.Hex, inputs: ReadonlyArray<Hex.Hex>) =>
  Router(router)
    .execute(commands, inputs)
    .pipe(
      Tx.send,
      Effect.catchReason("TxReverted", "ExecutionFailed", (outer) => {
        const inner = Err.decode([TooLittleReceived], outer.message_);
        return Effect.succeed(
          inner._tag === "V3TooLittleReceived" ? "The price moved: try again" : inner.message,
        );
      }),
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

/** Puts at an address a contract that reverts with `data`, at most 255 bytes, whatever it is asked. */
const reverting = (at: Address.Address, data: Hex.Hex) => {
  const size = ((data.length - 2) / 2).toString(16).padStart(2, "0");
  // PUSH1 size PUSH1 10 PUSH0 CODECOPY PUSH1 size PUSH0 REVERT, then the data
  return Anvil.setCode(at, `0x60${size}600a5f3960${size}5ffd${data.slice(2)}`);
};

anvil("guides/errors", (it) => {
  it.effect("a contract that refuses is left out, and the read that failed is named", () =>
    Effect.gen(function* () {
      const { alice, nft } = yield* minted;
      const broken = "0x00000000000000000000000000000000000000b0" as Address.Address;
      yield* reverting(broken, "0x");
      assert.isUndefined(yield* holding(broken, alice));
      // no contract there: the answer is no symbol
      assert.isUndefined(yield* holding(alice, alice));
      assert.strictEqual((yield* holding(nft, alice))?.units, 1n);
      const cause = yield* Effect.flip(Effect.sandbox(symbolOf(broken)));
      const [title, read, mine] = Cause.pretty(cause).split("\n");
      assert.strictEqual(title, `RevertUnknown: symbol() at ${broken} reverted without data`);
      assert.strictEqual(read?.trim(), `at symbol() (${broken})`);
      assert.match(mine ?? "", /at symbolOf \(.*errors\.anvil\.test\.ts/);
      const error = yield* Effect.flip(symbolOf(broken));
      assert.deepStrictEqual(Option.getOrUndefined(Call.callOf(error)), {
        to: broken,
        function: "symbol",
        args: [],
      });
    }),
  );

  it.effect("an error inside an error is read from the bytes of the outer one", () =>
    Effect.gen(function* () {
      const router = "0x00000000000000000000000000000000000000b1" as Address.Address;
      const failed = (message: Hex.Hex) =>
        encodeErrorResult({
          abi: [
            {
              type: "error",
              name: "ExecutionFailed",
              inputs: [
                { name: "commandIndex", type: "uint256" },
                { name: "message", type: "bytes" },
              ],
            },
          ],
          args: [0n, message],
        });
      yield* reverting(router, failed(TooLittleReceived.selector));
      assert.strictEqual(yield* swap(router, "0x00", ["0x"]), "The price moved: try again");
      yield* reverting(router, failed("0xdeadbeef"));
      assert.strictEqual(
        yield* swap(router, "0x00", ["0x"]),
        "Reverted with data no declared error matches: 0xdeadbeef",
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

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
        /^TxReverted: The call at index 0, transferFrom\(.+, 2\) at 0x\w+, reverted with data no declared/,
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a user who refuses is `SignerRejected`, caught by its tag", () =>
    Effect.gen(function* () {
      const { alice, bob, nft } = yield* minted;
      const wallet = yield* TestWallet.make({ accounts: [alice], approve: () => false });
      const text = yield* giveMessage(nft, bob, 1n).pipe(
        Effect.provide(Signer.wallet(wallet.provider)),
      );
      assert.strictEqual(text, "You refused to sign");
    }).pipe(quickly),
  );
});
