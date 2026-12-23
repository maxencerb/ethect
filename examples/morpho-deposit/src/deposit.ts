import { Effect, Option } from "effect";
import { Abi, type Address, Call, Fn, Signature, Signer, Tx } from "@ethect/core";
import { show } from "./amounts.ts";
import { Permit, Token, Vault, VAULT_BUNDLES, VaultBundles } from "./contracts.ts";
import { keep, settle } from "./pending.ts";
import type { Position, VaultInfo } from "./vaults.ts";

/** What the page is doing: `signing` waits for the user, `pending` for a block. */
export interface Progress {
  readonly status: "signing" | "pending";
  readonly doing: string;
}
type Tell = (progress: Progress) => void;

/** One signature, then its block. */
const sign = <const C extends ReadonlyArray<Call.Call<unknown, unknown>>>(
  calls: C,
  options: { from: Address.Address; doing: string; done: string },
  tell: Tell,
) =>
  Effect.gen(function* () {
    const { from, doing, done } = options;
    tell({ status: "signing", doing });
    const pending = yield* Tx.submit(calls, { from });
    const sent = { doing, done, pending };
    keep(sent);
    tell({ status: "pending", doing });
    yield* settle(sent);
    return done;
  });

/** Deposits, in as few signatures as the wallet and the token allow. Gives what to tell the user. */
export const deposit = (vault: VaultInfo, amount: bigint, from: Address.Address, tell: Tell) =>
  Effect.gen(function* () {
    const token = Token(vault.asset);
    const amountText = `${show(amount, vault.decimals)} ${vault.symbol}`;
    const options = {
      from,
      doing: `Depositing ${amountText} in ${vault.name}`,
      done: `Deposited ${amountText} in ${vault.name}`,
    };
    const put = Vault(vault.address).deposit(amount, from);

    const allowance = yield* token.allowance(from, vault.address);
    if (allowance >= amount) return yield* sign([put], options, tell);

    // A token like USDT refuses to change an allowance that is not zero.
    const approve = token.approve(vault.address, amount);
    const approvals = allowance === 0n ? [approve] : [token.approve(vault.address, 0n), approve];

    // What would fail fails here, before the user signs anything.
    yield* Tx.simulate([...approvals, put], { from });

    const oneByOne = Effect.gen(function* () {
      const permit = yield* permitOf(vault.asset, from);
      if (Option.isSome(permit))
        return yield* withPermit(vault, amount, permit.value, options, tell);
      for (const approval of approvals) {
        const approving = {
          from,
          doing: `Approving ${vault.symbol}`,
          done: `${vault.symbol} is approved. The deposit is left to sign`,
        };
        yield* sign([approval], approving, tell);
      }
      return yield* sign([put], options, tell);
    });

    const plan = yield* Tx.plan([...approvals, put], { from });
    if (plan.length > 1) return yield* oneByOne;
    return yield* sign([...approvals, put], options, tell).pipe(
      // It could have batched, and will not: the user declined the upgrade of their account.
      Effect.catchTag("TxUnsupported", () => oneByOne),
    );
  });

/** What a permit of this token is signed with. None when the token has no permit. */
const permitOf = (asset: Address.Address, owner: Address.Address) =>
  Effect.gen(function* () {
    const { nonce, version, name, chainId, now } = yield* Call.all({
      nonce: Fn.optional(Permit.nonces)(owner).at(asset),
      version: Fn.optional(Permit.version)().at(asset),
      name: Token(asset).name(),
      chainId: Call.chainId,
      now: Call.timestamp,
    });
    return Option.map(nonce, (nonce) => ({
      domain: {
        name,
        version: Option.getOrElse(version, () => "1"),
        chainId,
        verifyingContract: asset,
      },
      nonce,
      deadline: now + 1800n, // half an hour
    }));
  });

/** One signature that costs nothing, then one transaction. */
const withPermit = (
  vault: VaultInfo,
  amount: bigint,
  { domain, nonce, deadline }: Option.Option.Value<Effect.Success<ReturnType<typeof permitOf>>>,
  options: { from: Address.Address; doing: string; done: string },
  tell: Tell,
) =>
  Effect.gen(function* () {
    tell({ status: "signing", doing: `Allowing the deposit of ${vault.symbol}` });
    const signature = yield* Signer.signTypedData(
      {
        domain,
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
        message: { owner: options.from, spender: VAULT_BUNDLES, value: amount, nonce, deadline },
      },
      { from: options.from },
    );
    const { r, s, yParity } = yield* Signature.fromHex(signature);
    const data = yield* Abi.encode(
      [Abi.uint256, Abi.uint8, Abi.uint256, Abi.uint256],
      [deadline, 27 + yParity, r, s],
    );
    // The price of a share now, with 27 decimals, and a thousandth more.
    const shares = yield* Vault(vault.address).convertToShares(amount);
    const maxSharePrice = (amount * 10n ** 27n * 1001n) / (shares * 1000n);
    const put = VaultBundles(VAULT_BUNDLES).vaultBundlesV1Deposit(
      vault.address,
      amount,
      maxSharePrice,
      { kind: 1, data },
      0n,
      options.from,
      deadline,
    );
    return yield* sign([put], options, tell);
  });

/** Withdraws an amount, or everything the account has. */
export const withdraw = (
  vault: VaultInfo,
  amount: bigint,
  position: Position,
  from: Address.Address,
  tell: Tell,
) =>
  Effect.gen(function* () {
    const amountText = `${show(amount, vault.decimals)} ${vault.symbol}`;
    // Everything is a number of shares: their worth moves with each block.
    const take =
      amount === position.deposited
        ? Vault(vault.address).redeem(position.shares, from, from)
        : Vault(vault.address).withdraw(amount, from, from);
    yield* Tx.simulate([take], { from });
    return yield* sign(
      [take],
      {
        from,
        doing: `Withdrawing ${amountText} from ${vault.name}`,
        done: `Withdrew ${amountText} from ${vault.name}`,
      },
      tell,
    );
  });
