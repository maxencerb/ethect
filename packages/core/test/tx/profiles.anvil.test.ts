import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Address, Err, Signer, Tx } from "../../src/index.ts";
import { TestWallet } from "../../src/testing.ts";
import { Token, Vault } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import { CAP, quickly, setup } from "./kit.ts";

// The `Tx` suite once for each wallet as it really answers (`TestWallet.profiles`), on anvil:
// an approval and a deposit planned, submitted and waited for, the same over the cap of the
// vault, and a wallet that is locked when the plan asks what it can do.

/** What a wallet does with the approval and the deposit, given the account it was asked about. */
interface Expected {
  /** Whether it takes them as one batch. Otherwise, one signature per call. */
  readonly batches: boolean;
  /** Whether its answer to `wallet_getCapabilities` is kept for the next plan. */
  readonly kept: boolean;
}

const always: Expected = { batches: true, kept: true };
const never: Expected = { batches: false, kept: true };

const wallets: ReadonlyArray<{
  readonly name: string;
  readonly options: Omit<TestWallet.Options, "accounts">;
  readonly expected: (asked: {
    readonly account: Address.Address;
    readonly as: unknown;
  }) => Expected;
}> = [
  { name: "as EIP-5792 writes it", options: {}, expected: () => always },
  {
    name: "like Ambire",
    options: { like: TestWallet.profiles.ambire },
    // It finds the account by its checksum alone. An address written in lowercase is refused:
    // no capability, not kept, and one signature per call.
    expected: ({ account, as }) => {
      const found = as === Address.checksum(account);
      return { batches: found, kept: found };
    },
  },
  // on anvil, a chain missing from its EIP-7702 list: the chain is left out of its answer
  { name: "like MetaMask", options: { like: TestWallet.profiles.metamask }, expected: () => never },
  { name: "like Rainbow", options: { like: TestWallet.profiles.rainbow }, expected: () => always },
  {
    // -32004, its "method not supported", where EIP-5792 says `unsupported`
    name: "like Rainbow, for an account it cannot delegate",
    options: { like: TestWallet.profiles.rainbow, atomic: "unsupported" },
    expected: () => never,
  },
  // -32601 for every method of EIP-5792: Brave and Frame answer the same
  { name: "like Rabby", options: { like: TestWallet.profiles.rabby }, expected: () => never },
  // the address compared as text, and an id that is no transaction hash
  { name: "like Safe", options: { like: TestWallet.profiles.safe }, expected: () => always },
];

/** A user who says yes to everything. Every prompt is kept. */
const user = () => {
  const prompts: Array<string> = [];
  return {
    prompts,
    approve: ({ method }: TestWallet.Request) => Effect.sync(() => prompts.push(method) > 0),
  };
};

/** The approval and the deposit of `assets`, and the wallet of the node's first account. */
const depositing = (options: Omit<TestWallet.Options, "accounts">, assets: bigint) =>
  Effect.gen(function* () {
    const kit = yield* setup;
    const { prompts, approve } = user();
    const wallet = yield* TestWallet.make({
      accounts: [kit.alice],
      permitted: true,
      approve,
      ...options,
    });
    const calls = [
      { to: kit.token, data: Token.approve(kit.vault, assets) },
      { to: kit.vault, data: Vault.deposit(assets, kit.alice) },
    ] as const;
    return { ...kit, prompts, wallet, calls };
  });

/** Each step of the plan, submitted and waited for before the next: what an app's button does. */
const run = <E>(steps: ReadonlyArray<Tx.Step<E>>) =>
  Effect.forEach(steps, (step) =>
    Effect.flatMap(Tx.submit(step), (pending) => Tx.wait(pending, { errors: Err.of(step.calls) })),
  );

/** The account `wallet_getCapabilities` was first asked about, as the app wrote it. */
const capabilitiesAsked = (wallet: TestWallet.TestWallet) =>
  Effect.map(wallet.requests, (requests) => {
    const asked = requests.find((request) => request.method === "wallet_getCapabilities");
    return Array.isArray(asked?.params) ? asked.params[0] : undefined;
  });

for (const { name, options, expected } of wallets) {
  anvil(`Tx, with a wallet ${name}`, (it) => {
    it.effect("an approval and a deposit: planned, submitted and waited for", () =>
      Effect.gen(function* () {
        const { alice, vault, prompts, wallet, calls } = yield* depositing(options, 40n);
        const steps = yield* Effect.gen(function* () {
          const steps = yield* Tx.plan(calls);
          yield* run(steps);
          return steps;
        }).pipe(Effect.provide(Signer.wallet(wallet.provider)));

        assert.strictEqual(yield* Vault(vault).balanceOf(alice), 40n);
        const { batches } = expected({ account: alice, as: yield* capabilitiesAsked(wallet) });
        assert.deepStrictEqual(
          steps.map((step) => step.calls.length),
          batches ? [2] : [1, 1],
        );
        assert.deepStrictEqual(
          prompts,
          batches ? ["wallet_sendCalls"] : ["eth_sendTransaction", "eth_sendTransaction"],
        );
      }).pipe(quickly),
    );

    it.effect("over the cap of the vault: TxReverted, and the vault takes nothing", () =>
      Effect.gen(function* () {
        const { alice, token, vault, wallet, calls } = yield* depositing(options, CAP + 1n);
        const error = yield* Tx.plan(calls).pipe(
          Effect.flatMap(run),
          Effect.flip,
          Effect.provide(Signer.wallet(wallet.provider)),
        );

        assert.instanceOf(error, Tx.Reverted);
        assert.strictEqual(yield* Vault(vault).balanceOf(alice), 0n);
        const { batches } = expected({ account: alice, as: yield* capabilitiesAsked(wallet) });
        if (batches) {
          // mined and reverted, all of it: the approval with the deposit
          assert.strictEqual(error.receipts.length, 1);
          assert.strictEqual(yield* Token(token).allowance(alice, vault), 0n);
        } else {
          // the approval went through. The deposit would revert, and was not sent
          assert.strictEqual(error.reason._tag, "ERC4626ExceededMaxDeposit");
          assert.strictEqual(yield* Token(token).allowance(alice, vault), CAP + 1n);
        }
      }).pipe(quickly),
    );

    it.effect("locked: one step per call after the timeout, then its late answer is kept", () =>
      Effect.gen(function* () {
        const { alice, wallet, calls } = yield* depositing(
          { ...options, silent: ["wallet_getCapabilities"] },
          40n,
        );
        const [locked, unlocked] = yield* Effect.gen(function* () {
          const locked = yield* Tx.plan(calls);
          // the user types the password: the ask still out gets its answer
          yield* wallet.unlock;
          return [locked, yield* Tx.plan(calls)] as const;
        }).pipe(
          Effect.provide(Signer.wallet(wallet.provider, { capabilitiesTimeout: "1 second" })),
        );

        assert.deepStrictEqual(
          locked.map((step) => step.calls.length),
          [1, 1],
        );
        const { batches, kept } = expected({
          account: alice,
          as: yield* capabilitiesAsked(wallet),
        });
        assert.deepStrictEqual(
          unlocked.map((step) => step.calls.length),
          batches ? [2] : [1, 1],
        );
        // the second plan read the answer of the first ask: it asked nothing more
        const asks = (yield* wallet.requests).filter(
          (request) => request.method === "wallet_getCapabilities",
        );
        if (kept) assert.strictEqual(asks.length, 1);
      }).pipe(quickly),
    );
  });
}
