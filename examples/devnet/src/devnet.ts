import { Effect, Layer } from "effect";
import { Abi, Address, Call, Hash, Hex, type Signer, type Transport, Tx } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Anvil, Eth } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";
import * as Addresses from "./addresses.ts";
import * as Contracts from "./contracts.ts";
import * as Local from "./local.ts";

/** The vaults with the functions that set them up, which only those of the devnet have. */
export const Vault = Abi.fromJson(Contracts.MetaMorpho.abi);
export const Morpho = Abi.fromJson(Contracts.Morpho.abi);

/** A dollar that anyone mints: `Dollar(Addresses.USDC).mint(to, units)`. */
export const Dollar = Abi.fromJson(Contracts.USDC.abi);

/** One dollar, in the units of USDC and USDT. */
export const DOLLAR = 1_000_000n;
/** 1 with 18 decimals: a rate of 100%, and one ether. */
const WAD = 10n ** 18n;
const FEE = WAD / 20n; // 5%

/** What each user of the devnet starts with: 10,000 of each dollar, beside the ether of anvil. */
export const DEAL = 10_000n * DOLLAR;

/** `MarketParams` of Morpho: the hash of its encoding is the id of the market. */
const MarketParams = Abi.struct({
  loanToken: Abi.address,
  collateralToken: Abi.address,
  oracle: Abi.address,
  irm: Abi.address,
  lltv: Abi.uint256,
});

const vaults = [
  {
    address: Addresses.STEAKHOUSE_USDC,
    name: "Steakhouse USDC",
    symbol: "steakUSDC",
    asset: Addresses.USDC,
    assets: 52_000_000n * DOLLAR,
    borrowed: 90n, // percent of what is lent
  },
  {
    address: Addresses.GAUNTLET_USDC,
    name: "Gauntlet USDC Prime",
    symbol: "gtUSDC",
    asset: Addresses.USDC,
    assets: 14_000_000n * DOLLAR,
    borrowed: 75n,
  },
  {
    address: Addresses.STEAKHOUSE_USDT,
    name: "Steakhouse USDT",
    symbol: "steakUSDT",
    asset: Addresses.USDT,
    assets: 64_000_000n * DOLLAR,
    borrowed: 82n,
  },
] as const;

/** The tenth account of anvil. */
const DEPLOYER = Address.makeUnsafe("0xa0Ee7A142d267C1f36714E4a8F75612F20a79720");

/** Puts the code of each contract at the address of the real one, then sets it up. */
const ours = Effect.gen(function* () {
  yield* AnvilNode.placeMulticall3();
  yield* Anvil.setCode(Addresses.WETH, Contracts.WETH.runtime);
  yield* Anvil.setCode(Addresses.USDC, Contracts.USDC.runtime);
  yield* Anvil.setCode(Addresses.USDT, Contracts.USDT.runtime);
  yield* Anvil.setCode(Addresses.MORPHO, Contracts.Morpho.runtime);
  yield* Anvil.setCode(Addresses.IRM, Contracts.FlatIrm.runtime);
  yield* Anvil.setCode(Addresses.VAULT_BUNDLES, Contracts.VaultBundlesV1.runtime);

  const lastUpdate = yield* Call.timestamp;
  const morpho = Morpho(Addresses.MORPHO);
  for (const [index, vault] of vaults.entries()) {
    yield* Anvil.setCode(vault.address, Contracts.MetaMorpho.runtime);
    // One market per vault, told apart by its loan to value.
    const market = {
      loanToken: vault.asset,
      collateralToken: Addresses.WETH,
      oracle: Addresses.WETH,
      irm: Addresses.IRM,
      lltv: (WAD * BigInt(80 + index)) / 100n,
    };
    const id = Hash.keccak256(yield* Hex.toBytes(yield* Abi.encode(MarketParams, market)));
    yield* Tx.send([
      morpho.setMarket(market, {
        totalSupplyAssets: vault.assets,
        totalSupplyShares: vault.assets,
        totalBorrowAssets: (vault.assets * vault.borrowed) / 100n,
        totalBorrowShares: (vault.assets * vault.borrowed) / 100n,
        lastUpdate,
        fee: 0n,
      }),
      morpho.setSupplyShares(id, vault.address, vault.assets),
      Vault(vault.address).init(vault.name, vault.symbol, vault.asset, Addresses.MORPHO, FEE, [id]),
    ]);
    yield* Anvil.dealERC20(vault.address, vault.asset, vault.assets);
  }
});

/** What an app adds to the chain, beside the contracts above. */
type More<E = never> = Effect.Effect<
  void,
  E,
  Transport.Transport | Call.Reader | Signer.Signer | Signer.Sender
>;

export interface Options<E = never> extends Local.Options {
  /** Seconds between two blocks. Left out, each transaction is mined as it arrives. */
  readonly blockTime?: number;
  /** Puts the contracts of the app on the chain. A fork has the real ones. */
  readonly contracts?: More<E>;
}

/** Puts the contracts on a chain, and gives each account its dollars. */
export const setUp = <E = never>({ fork, blockTime, contracts }: Options<E> = {}) =>
  Effect.gen(function* () {
    if (fork === undefined) {
      yield* ours;
      if (contracts !== undefined) yield* contracts;
    }
    for (const account of yield* Eth.accounts()) {
      // On mainnet, the accounts of anvil are known to all: some have code (EIP-7702).
      if (fork !== undefined) yield* Anvil.setCode(account, "0x");
      yield* Anvil.dealERC20(account, Addresses.USDC, DEAL);
      yield* Anvil.dealERC20(account, Addresses.USDT, DEAL);
    }
    // From here on, blocks come at a pace. The set-up did not wait for them.
    if (blockTime !== undefined) yield* Anvil.setIntervalMining(blockTime);
    // The last account of anvil sends: the first ones, which the wallets hold, are left untouched.
  }).pipe(Tx.from(DEPLOYER));

/**
 * An anvil with the contracts of the examples, and the transport that reaches it. Its chain id is
 * 31337, on a fork too: a wallet of the developer that is on mainnet cannot send there by mistake.
 */
export const layer = <E = never>(options: Options<E> = {}) =>
  Layer.effectDiscard(setUp(options)).pipe(Layer.provideMerge(Local.chain(anvil, options)));
