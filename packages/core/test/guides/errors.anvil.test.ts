import { assert } from "@effect/vitest";
import { Cause, Effect, Option } from "effect";
import { encodeErrorResult } from "viem";
import {
  Abi,
  type Address,
  Call,
  Erc20,
  Err,
  type Hex,
  Signer,
  type Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { Nft as NftFixture } from "../contract/definitions.ts";
import * as NftCode from "../fixtures/contracts/Nft.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { programs } from "../harness/page.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly, sendNow } from "../tx/kit.ts";

// The files of `guides/errors`, taken from the page, over the NFT of the fixtures, whose errors have
// other names. And three programs of the reference, that the guide links to.

const REFUSED = "ERC721NonexistentToken";

interface Guide {
  readonly ownerOf: (tokenId: bigint) => Effect.Effect<Address.Address | undefined, Call.Error>;
  readonly give: (
    to: Address.Address,
    tokenId: bigint,
  ) => Effect.Effect<string, never, Signer.Signer | Signer.Sender | Transport.Transport>;
  readonly moonbirds: {
    readonly ownerOf: (tokenId: bigint) => Effect.Effect<Address.Address, { _tag: string }>;
  };
  readonly write: (failure: unknown) => Effect.Effect<unknown>;
  readonly read: (data: unknown) => Effect.Effect<{ readonly _tag: string; message: string }>;
}

const guide = (nft: Address.Address) =>
  programs<Guide>(
    "guides/errors",
    ["nft.ts", "owner-of.ts", "give.ts", "wire.ts"],
    undefined,
    {},
    (code) =>
      code
        .replace(/0x2358\w{36}/, nft)
        .replace("OwnerQueryForNonexistentToken()", `${REFUSED}(uint256 tokenId)`)
        .replace(
          "TransferFromIncorrectOwner()",
          "ERC721IncorrectOwner(address a, uint256 b, address c)",
        )
        .replace("OwnerQueryForNonexistentToken", REFUSED)
        .replace("TransferFromIncorrectOwner", "ERC721IncorrectOwner"),
  );

// `Call.contractTags`, of `reference/call`
const holding = (token: Address.Address, owner: Address.Address) =>
  Call.all({
    symbol: Erc20(token).symbol(),
    units: Erc20(token).balanceOf(owner),
  }).pipe(Effect.catchTag(Call.contractTags, () => Effect.succeed(undefined)));

// "Find the read that failed", of `reference/call`
const symbolOf = Effect.fn("symbolOf")(function* (token: Address.Address) {
  return yield* Erc20(token).symbol();
});

// "An error inside an error", of `reference/err/decode`
const Router = Abi.parse([
  "function execute(bytes commands, bytes[] inputs) payable",
  "error ExecutionFailed(uint256 commandIndex, bytes message)",
]);
class TooLittleReceived extends Err.make("V3TooLittleReceived") {}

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
      assert.strictEqual(
        title,
        `RevertUnknown: symbol() at ${broken} reverted without data: there may be no such function there`,
      );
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

  it.effect("owner-of.ts: the error of the contract is caught by its tag", () =>
    Effect.gen(function* () {
      const { alice, nft } = yield* minted;
      const { ownerOf } = yield* guide(nft);
      assert.strictEqual(yield* ownerOf(1n), alice);
      assert.isUndefined(yield* ownerOf(42n));
    }),
  );

  it.effect("give.ts: it is the reason of TxReverted, and nothing was sent", () =>
    Effect.gen(function* () {
      const { alice, bob, nft } = yield* minted;
      const { give, ownerOf } = yield* guide(nft);
      const before = yield* Eth.getTransactionCount(alice, "pending");
      // token 2 is Bob's
      assert.strictEqual(yield* give(alice, 2n), "Token 2 is not yours");
      // an error the program does not catch by its name has a message
      assert.match(yield* give(bob, 42n), /^transferFrom\(.+, 42\) at 0x\w+ reverted: ERC721Nonex/);
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before);
      assert.strictEqual(yield* give(bob, 1n), "Sent");
      assert.strictEqual(yield* ownerOf(1n), bob);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("give.ts: a user who refuses", () =>
    Effect.gen(function* () {
      const { alice, bob, nft } = yield* minted;
      const { give } = yield* guide(nft);
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        approve: () => false,
      });
      const text = yield* give(bob, 1n).pipe(Effect.provide(Signer.wallet(wallet.provider)));
      assert.strictEqual(text, "You refused to sign");
    }).pipe(quickly),
  );

  it.effect("wire.ts: a failure is read back as it was, through JSON", () =>
    Effect.gen(function* () {
      const { nft } = yield* minted;
      const { moonbirds, read, write } = yield* guide(nft);
      const there = Effect.fnUntraced(function* (failure: unknown) {
        const text = JSON.stringify(yield* write(failure));
        return yield* read(JSON.parse(text));
      });
      const refused = yield* Effect.flip(moonbirds.ownerOf(42n));
      const back = yield* there(refused);
      assert.strictEqual(back._tag, REFUSED);
      assert.strictEqual(back.constructor, refused.constructor);
      // a revert that no error of the contract declares, and a node that is away
      const others = [
        yield* Effect.flip(Erc20(nft).decimals()),
        new TransportError.TransportError({ reason: { _tag: "Unreachable" }, message: "Away" }),
      ];
      for (const failure of others) {
        assert.strictEqual((yield* there(failure))._tag, failure._tag);
      }
    }),
  );
});
