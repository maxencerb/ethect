import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, Call, Erc165, Fn, Abi, type Hex } from "../../src/index.ts";
import { anvil } from "../harness/anvil.ts";

// The code of `Erc165.supports` on a node, against contracts written here byte by byte: those that
// answer as the standard says, and each way there is not to.

const ERC721 = "0x80ac58cd";

/** `return` of the word on the stack. */
const giving = "60005260206000f3";
/** Pushes the id that the calldata asks for. */
const id = "60043560e01c";
/** Pushes whether the id that the calldata asks for is one of `ids`. */
const among = (...ids: ReadonlyArray<string>) =>
  `6000${ids.map((one) => `${id}63${one}1417`).join("")}`;
/** Reads `count` slots for the first time: 2,100 gas each. */
const slots = (count: number) =>
  Array.from(
    { length: count },
    (_, slot) => `60${(slot + 1).toString(16).padStart(2, "0")}5450`,
  ).join("");

const honest = among("01ffc9a7", "80ac58cd");

/** What a contract runs, and whether it is an ERC-721 by the standard. */
const contracts: Readonly<Record<string, readonly [code: string, supports: boolean]>> = {
  "says yes to ERC-165 and to the id": [honest + giving, true],
  "takes 36 bytes of calldata and no other size": [
    `60243614600b57600080fd5b${honest}${giving}`,
    true,
  ],
  "uses 21,000 gas first": [slots(10) + honest + giving, true],
  "uses more than 30,000 gas first": [slots(15) + honest + giving, false],
  "says yes to everything": [`6001${giving}`, false],
  "says no to everything": [`6000${giving}`, false],
  "says yes to the id, and no to ERC-165": [among("80ac58cd") + giving, false],
  "says yes to ERC-165, and no to the id": [among("01ffc9a7", "d9b67a26") + giving, false],
  "says yes to 0xffffffff too": [among("01ffc9a7", "80ac58cd", "ffffffff") + giving, false],
  "says 2 for yes": [`${honest}600202${giving}`, false],
  "answers nothing, as a fallback does": ["00", false],
  "answers one byte": [`${honest}60005360016000f3`, false],
  "answers nothing to 0xffffffff": [`${id}63ffffffff14603357${honest}${giving}5b00`, false],
  reverts: ["60006000fd", false],
  "reverts with a yes": [`${honest}60005260206000fd`, false],
  "burns all it is given": ["fe", false],
  "never ends": ["5b600056", false],
};

const at = (index: number) =>
  `0x${(0xc0de00 + index).toString(16).padStart(40, "0")}` as Address.Address;

const deployed = Call.stateOverride(
  Object.fromEntries(
    Object.values(contracts).map(([code], index) => [at(index), { code: `0x${code}` as Hex.Hex }]),
  ),
);

anvil("Erc165.supports, on a node", (it) => {
  it.effect("is what the standard says of each contract, however it answers", () =>
    Effect.gen(function* () {
      // all at once: one that burns its gas takes none from the others
      const said = yield* Effect.forEach(
        Object.keys(contracts),
        (name, index) =>
          Effect.map(Erc165.supports(at(index), ERC721), (supports) => [name, supports] as const),
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual(
        Object.fromEntries(said),
        Object.fromEntries(
          Object.entries(contracts).map(([name, [, supports]]) => [name, supports]),
        ),
      );
    }).pipe(deployed),
  );

  it.effect("is no for an account with no code, a precompile, and the id 0xffffffff", () =>
    Effect.gen(function* () {
      const nobody = "0x00000000000000000000000000000000deadbeef" as Address.Address;
      const identity = "0x0000000000000000000000000000000000000004" as Address.Address;
      assert.isFalse(yield* Erc165.supports(nobody, ERC721));
      assert.isFalse(yield* Erc165.supports(identity, ERC721));
      assert.isFalse(yield* Erc165.supports(at(0), "0xffffffff"));
      // ERC-165 is an interface as another
      assert.isTrue(yield* Erc165.supports(at(0), "0x01ffc9a7"));
    }).pipe(deployed),
  );

  it.effect("fails with too little gas to ask, where a no would be wrong", () =>
    Effect.gen(function* () {
      const read = Erc165.supports(at(0), ERC721);
      const error = yield* Effect.flip(read.pipe(Call.gas(150_000n)));
      assert.strictEqual(error._tag, "RpcError");
      assert.match(error.message, /out ?of ?gas/i);
      assert.isTrue(yield* read.pipe(Call.gas(400_000n)));
    }).pipe(deployed),
  );

  it.effect(
    "one yes proves little: a contract that says yes to everything passes for a token",
    () =>
      Effect.gen(function* () {
        const supportsInterface = Fn.view("supportsInterface", {
          inputs: [Abi.bytes4],
          outputs: Abi.bool,
        });
        const yes = at(Object.keys(contracts).indexOf("says yes to everything"));
        assert.isTrue(yield* supportsInterface(ERC721).at(yes));
        assert.isFalse(yield* Erc165.supports(yes, ERC721));
      }).pipe(deployed),
  );
});
