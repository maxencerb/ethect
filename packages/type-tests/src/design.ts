/**
 * The examples the API was agreed on, written as an application writes them and checked
 * against the built package by every type checker. A change to the library that breaks one of
 * them changes the API that was agreed. Nothing here ever executes.
 */
import { Effect, Layer, Option, type Redacted, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import {
  Abi,
  type Address,
  Block,
  Call,
  Connection,
  Contract,
  type Eip1193,
  Err,
  Ev,
  Fn,
  type Hash,
  type Hex,
  Signer,
  Transport,
  Tx,
  Wallets,
  type _,
} from "@ethect/core";
import { anvil, base, mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import type { Receipt } from "@ethect/core/rpc";

declare const USDC: Address.Address;
declare const WETH: Address.Address;
declare const VAULT: Address.Address;
declare const MORPHO: Address.Address;
declare const NFT: Address.Address;
declare const PAIR: Address.Address;
declare const user: Address.Address;
declare const treasury: Address.Address;
declare const tokens: ReadonlyArray<Address.Address>;
declare const marketId: Hex.Hex;
declare const key: Redacted.Redacted<string>; // Config.redacted("PRIVATE_KEY")
declare const keyedUrl: Redacted.Redacted<string>; // Config.redacted("RPC_URL"): it has an API key in it
declare const anvilKey: Redacted.Redacted<string>;
declare const provider: Eip1193.Provider;
declare const recipients: ReadonlyArray<Address.Address>;
declare const kmsSign: (digest: Hex.Hex) => Effect.Effect<Hex.Hex, Signer.Error>;
declare const someHash: Hash.Hash;
declare const positions: ReadonlyArray<Hex.Hex>;
declare const relay: (raw: Hex.Hex) => Effect.Effect<Hash.Hash, Transport.Error>;
declare const permit: Signer.TypedData;

// === 1. Setup ===============================================================

// A script: one node, a local key.
export const Script = Layer.merge(
  Signer.privateKey(key),
  Transport.layer(mainnet.pipe(Transport.http("https://rpc.example"))),
).pipe(Layer.provide(FetchHttpClient.layer));

// A dapp: reads on your node, signatures in the wallet.
export const Dapp = Layer.merge(
  Transport.layer(mainnet.pipe(Transport.http("https://rpc.example"))),
  Signer.wallet(provider, { onWrongChain: "switch" }),
).pipe(Layer.provide(FetchHttpClient.layer));

// Several keys, one signer: `from` picks the account. A KMS is a function that signs a digest.
export const Team = Layer.merge(
  Signer.all([Signer.privateKey(key), Signer.fromSign({ address: treasury, sign: kmsSign })]),
  Transport.layer(mainnet.pipe(Transport.http("https://rpc.example"))),
).pipe(Layer.provide(FetchHttpClient.layer));

// Several chains, each transport built once. `Transport.on(base)` picks one (section 3).
export const Chains = Transport.chains([
  mainnet.pipe(Transport.http("https://mainnet.example")),
  base.pipe(Transport.http("https://base.example")),
]).pipe(Layer.provide(FetchHttpClient.layer));

// A URL with an API key in it is given redacted: no failure, log or span ever shows it.
export const Keyed = Transport.layer(mainnet.pipe(Transport.http(keyedUrl))).pipe(
  Layer.provide(FetchHttpClient.layer),
);

// Read-only: a program that sends does not compile against it.
export const ReadOnly = Transport.layer(mainnet.pipe(Transport.http("https://rpc.example"))).pipe(
  Layer.provide(FetchHttpClient.layer),
);

// The transport alone, for a program that reads no contract: no reader is shipped.
export const Lean = Transport.bare(mainnet.pipe(Transport.http("https://rpc.example"))).pipe(
  Layer.provide(FetchHttpClient.layer),
);

// === 2. Definitions =========================================================

// From signatures.
export const Erc20 = Abi.parse([
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)",
]);

// From a JSON ABI declared `as const`.
export const Erc721 = Abi.fromJson([
  {
    type: "function",
    name: "ownerOf",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "safeTransferFrom",
    stateMutability: "nonpayable",
    inputs: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "tokenId", type: "uint256" },
    ],
    outputs: [],
  },
]);

// By hand: named arguments, custom errors, events.
export class ExceededMaxDeposit extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}

export class Deposit extends Ev.make("Deposit", {
  sender: Abi.indexed(Abi.address),
  owner: Abi.indexed(Abi.address),
  assets: Abi.uint256,
  shares: Abi.uint256,
}) {}

export const Vault = Contract.make({
  totalAssets: Fn.view("totalAssets", { outputs: Abi.uint256 }),
  maxWithdraw: Fn.view<[owner: _]>()("maxWithdraw", {
    inputs: [Abi.address],
    outputs: Abi.uint256,
  }),
  previewDeposit: Fn.view<[assets: _]>()("previewDeposit", {
    inputs: [Abi.uint256],
    outputs: Abi.uint256,
  }),
  deposit: Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
    inputs: [Abi.uint256, Abi.address],
    outputs: Abi.uint256,
    errors: [ExceededMaxDeposit],
  }),
  Deposit, // an event
  ExceededMaxDeposit, // an error: a typed failure of every function of the contract
});

export const Weth = Contract.make({
  deposit: Fn.payable("deposit"),
  withdraw: Fn.nonpayable<[amount: _]>()("withdraw", { inputs: [Abi.uint256] }),
});

// Structs: a plain one, and one with behaviour.
export const MarketParams = Abi.struct({
  loanToken: Abi.address,
  collateralToken: Abi.address,
  oracle: Abi.address,
  irm: Abi.address,
  lltv: Abi.uint256,
});

export class Position extends Abi.Class<Position>("Position")({
  supplyShares: Abi.uint256,
  borrowShares: Abi.uint128,
  collateral: Abi.uint128,
}) {
  get isEmpty() {
    return this.supplyShares === 0n && this.borrowShares === 0n && this.collateral === 0n;
  }
}

export const position = Fn.view<[id: _, user: _]>()("position", {
  inputs: [Abi.bytes32, Abi.address],
  outputs: Position,
});

export const supply = Fn.nonpayable<[market: _, assets: _, shares: _, onBehalf: _, data: _]>()(
  "supply",
  {
    inputs: [MarketParams, Abi.uint256, Abi.uint256, Abi.address, Abi.bytes],
    outputs: { assetsSupplied: Abi.uint256, sharesSupplied: Abi.uint256 },
  },
);

// Several returned values, by name.
export const getReserves = Fn.view("getReserves", {
  outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112, blockTimestampLast: Abi.uint32 },
});

export class NonexistentToken extends Err.make("ERC721NonexistentToken", {
  tokenId: Abi.uint256,
}) {}
export const ownerOf = Fn.view<[tokenId: _]>()("ownerOf", {
  inputs: [Abi.uint256],
  outputs: Abi.address,
  errors: [NonexistentToken],
});

// === 3. Reads ===============================================================

export const reads = Effect.gen(function* () {
  // One read: the contract at an address, and a call of its function is an effect.
  const usdc = Erc20(USDC);
  const balance = yield* usdc.balanceOf(user);

  // Without a contract: a function is enough, its data put at an address.
  const balanceOf = Fn.parse("function balanceOf(address owner) view returns (uint256)");
  const sameBalance = yield* balanceOf(user).at(USDC);

  // Several reads, one multicall, one block.
  const token = yield* Call.all({
    symbol: usdc.symbol(),
    decimals: usdc.decimals(),
    balance: usdc.balanceOf(user),
  });

  // A portfolio: one multicall for every token, and a token that reverts does not fail the rest.
  const balances = yield* Effect.forEach(
    tokens,
    (token) => Effect.result(Erc20(token).balanceOf(user)),
    { concurrency: "unbounded" },
  );

  // A past block: options are piped, each by its word.
  const before = yield* usdc.balanceOf(user).pipe(Call.block(19_000_000n));

  // A consistent snapshot: every read at the same block.
  const vault = Vault(VAULT);
  const [assets, withdrawable] = yield* Call.all([vault.totalAssets(), vault.maxWithdraw(user)], {
    block: "finalized",
  });

  // A read that depends on who asks: sent alone, out of the multicall.
  const mine = yield* vault.maxWithdraw(user).pipe(Call.from(user));

  // What if: the same read over a state that does not exist yet.
  const whatIf = yield* usdc
    .balanceOf(user)
    .pipe(Call.stateOverride({ [USDC]: { stateDiff: { "0x01": "0x02" } } }));

  // The state of the chain in the same multicall, so at the same block as the reads beside it.
  const [block, ether, tokens_] = yield* Call.all([
    Call.blockNumber,
    Call.balance(user),
    usdc.balanceOf(user),
  ]);
  const now = yield* Call.timestamp; // alone: a plain `eth_getBlockByNumber`

  // A struct comes back as its class.
  const mineInMarket = yield* position(marketId, user).at(MORPHO);
  const empty = mineInMarket.isEmpty;

  // Several returned values come back by name.
  const { reserve0, reserve1 } = yield* getReserves().at(PAIR);

  // A declared error is a typed failure.
  const owner = yield* ownerOf(42n)
    .at(NFT)
    .pipe(
      Effect.map(Option.some),
      Effect.catchTag("ERC721NonexistentToken", () =>
        Effect.succeed(Option.none<Address.Address>()),
      ),
    );

  // Raw bytes are read as bytes.
  const raw = yield* Call.raw({ to: USDC, data: "0x18160ddd" });

  return {
    balance,
    sameBalance,
    token,
    balances,
    before,
    assets,
    withdrawable,
    mine,
    whatIf,
    block,
    ether,
    tokens_,
    now,
    empty,
    reserve0,
    reserve1,
    owner,
    raw,
  };
});

// Every read of a program at one block.
export const pinned = reads.pipe(Call.block(19_000_000n));

// The same read on another chain of `Chains`.
export const onBase = Erc20(USDC).balanceOf(user).pipe(Transport.on(8453));

// Batching: tuned, or off. The layer gives the reader.
export const tuned = reads.pipe(
  Effect.provide(Call.batching({ window: "20 millis", maxCalls: 200 })),
);
export const unbatched = reads.pipe(Effect.provide(Call.direct));

// === 4. Sending: a script ===================================================

export const script = Effect.gen(function* () {
  const me = yield* Signer.address;

  // One transaction: its receipt. The call is made as a read is, and sent.
  const usdc = Erc20(USDC);
  const receipt = yield* usdc.transfer(treasury, 100n).pipe(Tx.send);

  // Several. A local key sends them together, with nonces n and n + 1: one receipt each.
  const approveAndDeposit = [usdc.approve(VAULT, 100n), Vault(VAULT).deposit(100n, me)] as const;
  const receipts = yield* Tx.send(approveAndDeposit);

  // One after the other: each one mined before the next is signed.
  yield* Tx.send(approveAndDeposit, { batch: "never" });

  // Many at once: the signer hands out the nonces.
  const paid = yield* Effect.forEach(recipients, (to) => usdc.transfer(to, 1n).pipe(Tx.send), {
    concurrency: 20,
  });

  // Another account of the signer.
  yield* Tx.send(usdc.transfer(me, 1n), { from: treasury });

  // Deeper than one block: the option as the argument, or piped.
  yield* Tx.send(usdc.transfer(treasury, 1n), { confirmations: "finalized" });
  yield* usdc.transfer(treasury, 1n).pipe(Tx.send, Tx.confirmations("finalized"));

  // Ether: a payable function, and a plain transfer. The value is the call's: it goes before the verb.
  yield* Weth(WETH)
    .deposit()
    .pipe(Tx.value(10n ** 18n), Tx.send);
  yield* Tx.send({ to: treasury, value: 10n ** 17n });

  // Sign now, wait later. What `submit` gives is plain data: it can be stored.
  const pending = yield* usdc.transfer(treasury, 1n).pipe(Tx.submit);
  const [later] = yield* Tx.wait(pending, { confirmations: 5 });

  // A hash from anywhere.
  const other = yield* Tx.wait(someHash);

  // The events of what was mined.
  const deposits = Ev.decode(
    Deposit,
    receipts.flatMap((receipt) => receipt.logs),
  );

  return { receipt, receipts, paid, later, other, deposits };
});

export class CapReached {
  readonly _tag = "CapReached";
  constructor(readonly max: bigint) {}
}

// Approve if needed, then deposit. The same code for a script and for a wallet.
export const deposit = (amount: bigint) =>
  Effect.gen(function* () {
    const me = yield* Signer.address;

    const allowance = yield* Erc20(USDC).allowance(me, VAULT);
    const supply = Vault(VAULT).deposit(amount, me);
    const calls = allowance >= amount ? [supply] : [Erc20(USDC).approve(VAULT, amount), supply];

    const receipts = yield* Tx.send(calls);

    const [deposited] = Ev.decode(
      Deposit,
      receipts.flatMap((receipt) => receipt.logs),
    );
    return Option.fromUndefinedOr(deposited?.shares);
  }).pipe(
    // The user said no: not an error for us.
    Effect.catchTag("SignerRejected", () => Effect.succeed(Option.none<bigint>())),
    // The vault's own error, typed.
    Effect.mapError((error) =>
      error._tag === "TxReverted" && error.reason._tag === "ERC4626ExceededMaxDeposit"
        ? new CapReached(error.reason.max)
        : error,
    ),
  );

// What `send` is: nothing more than this.
export const sendByHand = <E>(
  calls: ReadonlyArray<Call.Call<unknown, E>>,
  options?: Tx.SendOptions,
) =>
  Effect.gen(function* () {
    const steps = yield* Tx.plan(calls, options); // one step per signature
    const receipts: Array<Receipt.Receipt> = [];
    for (const step of steps) {
      const pending = yield* Tx.submit(step, options); // one signature
      const errors = Err.of(step.calls); // what a revert may be
      receipts.push(...(yield* Tx.wait(pending, { ...options, errors }))); // in a block
    }
    return receipts;
  });

// === 5. Sending: a UI =======================================================

// What a button shows for one signature.
export interface Row {
  readonly step: Tx.Step; // the calls, whether they are atomic, the account, the chain
  readonly status: "todo" | "signing" | "pending" | "done" | "failed";
  readonly pending?: Tx.Pending; // plain data: store it to survive a reload
  readonly receipts?: ReadonlyArray<Receipt.Receipt>;
  readonly error?: { readonly _tag: string; readonly message: string };
}

// How many signatures: one when the wallet batches, one per call otherwise.
export const rows = (calls: ReadonlyArray<Call.Call<unknown, unknown>>, options?: Tx.PlanOptions) =>
  Tx.plan(calls, options).pipe(
    Effect.map((steps) => steps.map((step): Row => ({ step, status: "todo" }))),
  );

// One click: one signature, then its receipt. `update` is the `setState` of that row.
export const sign = (row: Row, update: (change: Partial<Row>) => void) =>
  Effect.gen(function* () {
    update({ status: "signing" });
    const pending = yield* Tx.submit(row.step);
    update({ status: "pending", pending });
    const receipts = yield* Tx.wait(pending);
    update({ status: "done", receipts });
  }).pipe(Effect.catch((error) => Effect.sync(() => update({ status: "failed", error }))));

// A label for a row, from the calls themselves: "approve + deposit".
export const label = (row: Row) =>
  row.step.calls
    .map((call) => (typeof call.data === "object" ? call.data.fn.name : "transfer"))
    .join(" + ");

// After a reload: what was pending is waited for again.
export const remember = (pending: Tx.Pending) =>
  Effect.sync(() => localStorage.setItem("deposit", Tx.toJson(pending)));
export const resume = Effect.gen(function* () {
  const pending = yield* Tx.fromJson(localStorage.getItem("deposit"));
  return Option.isNone(pending) ? [] : yield* Tx.wait(pending.value);
});

// === 6. More control ========================================================

export const control = Effect.gen(function* () {
  const me = yield* Signer.address;
  const calls = [Erc20(USDC).approve(VAULT, 100n), Vault(VAULT).deposit(100n, me)] as const;

  // What the signer can do.
  const { atomic, unattended } = yield* Signer.capabilities();

  // How many signatures this will take. Nothing is signed.
  const signatures = (yield* Tx.plan(calls)).length;

  // All or nothing: fails with `TxUnsupported`, before any prompt, on a signer that cannot.
  yield* Tx.send(calls, { batch: "atomic" });

  // A sponsored batch. Without `optional`, a wallet that cannot sponsor fails with `TxUnsupported`.
  yield* Tx.send(calls, {
    capabilities: { paymasterService: { url: "https://paymaster.example", optional: true } },
  });

  // What the calls return, before anything is signed. Each call sees the ones before it.
  const {
    results: [approved, shares],
  } = yield* Tx.simulate(calls, { from: me });

  // Every signature first, the receipts afterwards. A wallet cannot estimate a call that depends
  // on an unmined one, so each request carries the gas limit `eth_simulateV1` found.
  const { gas } = yield* Tx.simulate(calls, { from: me, method: "simulateV1" });
  const each = yield* Tx.plan(calls, { batch: "never" });
  const pendings = yield* Effect.forEach(each, (step, index) =>
    Tx.submit(step, { fields: { gas: gas?.[index] } }),
  );
  const receipts = yield* Effect.forEach(pendings, (pending) => Tx.wait(pending), {
    concurrency: "unbounded",
  });

  return { atomic, unattended, signatures, approved, shares, receipts };
});

// A test: the same program, on anvil with a local key.
export const underTest = deposit(100n).pipe(
  Effect.provide(
    Layer.merge(Signer.privateKey(anvilKey), Transport.layer(anvil.pipe(Transport.http()))),
  ),
  Effect.provide(FetchHttpClient.layer),
);

// === 6b. Bots and backends ==================================================

export const bot = Effect.gen(function* () {
  const pay = Erc20(USDC).transfer(treasury, 1n);

  // Every field set: nothing is estimated, so nothing is asked before the send.
  yield* Tx.submit(pay, {
    fields: { gas: 80_000n, maxFeePerGas: 30n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n },
  });

  // A stuck transaction: the same nonce, more fees. To cancel: nothing, to yourself.
  const stuck = yield* Tx.submit(pay);
  const nonce = stuck._tag === "Transactions" ? stuck.nonces?.[0] : undefined;
  yield* Tx.submit(pay, { fields: { nonce, maxFeePerGas: 60n * 10n ** 9n } });

  // Sign and do not send: a relayer, a bundle, a machine that is offline.
  const signed = yield* Signer.signTransaction(pay); // { raw, hash, nonce }

  // A message, typed data: the same account, no transaction.
  const signature = yield* Signer.signMessage("hello");
  const permitted = yield* Signer.signTypedData(permit);

  // 500 reads, one multicall, sent at once, each with its own outcome.
  const outcomes = yield* Call.all(
    positions.map((id) => position(id, user).at(MORPHO)),
    { mode: "result" },
  );

  return { signed, signature, permitted, outcomes };
});

// A private relay, or several nodes at once: how signed bytes go out is one function.
export const viaRelay = bot.pipe(Effect.provideService(Tx.Broadcast, { send: relay }));

// Throughput: up to sixteen transactions of an account on their way at once.
export const Fast = Signer.privateKey(key, {
  nonces: Signer.Nonces.pipelined({ inFlight: 16, gap: "fill" }),
});

// Every new block: pushed over a WebSocket, polled over HTTP. A bot's trigger, a UI's refresh.
export const perBlock = Block.watch.pipe(
  Stream.mapEffect((head) => Erc20(USDC).balanceOf(user).pipe(Call.block(head.number))),
  Stream.changes, // only when the balance moved
);

// An indexer: ranges of blocks, past then live. Each page says where it ends: save that.
export const indexed = Ev.pages(Deposit, { address: VAULT, fromBlock: 0n, confirmations: 12 }).pipe(
  Stream.runForEach((page) =>
    Effect.log(`${page.fromBlock}-${page.toBlock}: ${page.events.length}`),
  ),
);

// A cache key for a read, for any query library. It cannot fail.
export const queryKey = Call.key(Erc20(USDC).balanceOf(user));

// === 7. Events ==============================================================

export class Transfer extends Ev.make("Transfer", {
  from: Abi.indexed(Abi.address),
  to: Abi.indexed(Abi.address),
  value: Abi.uint256,
}) {}

export const events = Effect.gen(function* () {
  const receipt = yield* Vault(VAULT).deposit(100n, user).pipe(Tx.send);

  // One event.
  const deposits = Ev.decode(Deposit, receipt.logs);

  // Several, in one pass, in the order of the logs. `_tag` tells them apart.
  let moved = 0n;
  for (const event of Ev.decode([Transfer, Deposit], receipt.logs)) {
    switch (event._tag) {
      case "Transfer":
        moved += event.value;
        break;
      case "Deposit":
        moved -= event.assets;
        break;
    }
  }

  // Several, in one pass, sorted by event.
  const { transfers, deposited } = Ev.decode(
    { transfers: Transfer, deposited: Deposit },
    receipt.logs,
  );

  // Past events. `args` matches indexed fields: one value, or several.
  const mine = yield* Ev.logs(Vault.Deposit, {
    address: VAULT,
    args: { owner: [user, treasury] },
    fromBlock: 19_000_000n,
  });

  return { deposits, moved, transfers, deposited, mine, block: deposits[0]?.log.blockNumber };
});

// Live. Pushed over a WebSocket, polled over HTTP: the same line.
export const live = Ev.watch([Transfer, Deposit], { address: VAULT });

// To force how events arrive, replace the source.
export const polled = live.pipe(Stream.provideService(Ev.Source, Ev.polling));

// Everything since a block, then live, and only once five blocks deep: no reorg to handle.
export const settled = Ev.watch(Deposit, {
  address: VAULT,
  fromBlock: 19_000_000n,
  confirmations: 5,
});

// === 8. Wallets and connection ==============================================

// The app. The signer is whichever wallet is connected at the time.
// `cookie` is what the last visit stored: the page renders with it before any wallet answers.
export const App = (cookie: string | undefined) =>
  Signer.connected({ onWrongChain: "switch" }).pipe(
    Layer.provideMerge(Connection.layer({ initial: Connection.fromJson(cookie) })),
    Layer.provideMerge(Wallets.browser), // EIP-6963, and `window.ethereum`
    Layer.provideMerge(Transport.layer(mainnet.pipe(Transport.http("https://rpc.example")))),
    Layer.provide(FetchHttpClient.layer),
  );

// An app on several chains: the one line that changes is the last. A node for each chain.
export const MultiChainApp = (cookie: string | undefined) =>
  Signer.connected({ onWrongChain: "switch" }).pipe(
    Layer.provideMerge(Connection.layer({ initial: Connection.fromJson(cookie) })),
    Layer.provideMerge(Wallets.browser),
    Layer.provideMerge(
      Transport.chains([
        mainnet.pipe(Transport.http("https://mainnet.example")),
        base.pipe(Transport.http(keyedUrl)), // a URL with a key in it, redacted
      ]),
    ),
    Layer.provide(FetchHttpClient.layer),
  );

// A part of the program says which chain it is on. Its reads go to that chain's node. Its sends
// are for that chain: a wallet on another one is asked to switch first.
export const depositOnBase = deposit(100n).pipe(Transport.on(8453));

// Or the chain the wallet is on. One the app has no node for fails with `TransportUnknownChain`.
export const onWalletChain = Effect.gen(function* () {
  const state = yield* Connection.get;
  if (state._tag !== "Connected") return Option.none<bigint>();
  const balance = yield* Erc20(USDC).balanceOf(user).pipe(Transport.on(state.chainId));
  return Option.some(balance);
});

// Events of one chain: `on` takes a stream too.
export const baseDeposits = Ev.watch(Deposit, { address: VAULT }).pipe(Transport.on(8453));

// The chain a program is on, without asking the node again.
export const whichChain = Transport.chainId.pipe(Transport.on(8453));

// The same on a server: no wallet, the state of the cookie, and nothing that can sign.
export const Server = (cookie: string | undefined) =>
  Signer.connected().pipe(
    Layer.provideMerge(Connection.layer({ initial: Connection.fromJson(cookie) })),
    Layer.provideMerge(Wallets.of([])),
    Layer.provideMerge(Transport.layer(mainnet.pipe(Transport.http("https://rpc.example")))),
    Layer.provide(FetchHttpClient.layer),
  );

// A wallet picker: the list fills in as wallets announce themselves.
export const picker = (show: (wallets: ReadonlyArray<Wallets.Wallet>) => void) =>
  Wallets.changes.pipe(Stream.runForEach((wallets) => Effect.sync(() => show(wallets))));

// A click on a wallet: it prompts, and the state becomes `Connected`.
export const onPick = (wallet: Wallets.Wallet) =>
  Connection.connect(wallet).pipe(
    Effect.catchTag("SignerRejected", () => Connection.get), // the user closed the prompt
  );

// On load: ask the remembered wallet for its accounts, without a prompt.
export const onLoad = Connection.reconnect;

// Whatever changes (account, chain, wallet, disconnection), the cookie follows.
export const persist = Connection.changes.pipe(
  Stream.runForEach((state) =>
    Effect.sync(() => {
      document.cookie = `connection=${encodeURIComponent(Connection.toJson(state))}; path=/`;
    }),
  ),
);

// Rendering, on the server or in the browser: the account comes from the state.
export const header = Effect.gen(function* () {
  const state = yield* Connection.get;
  if (state._tag === "Disconnected" || state._tag === "Connecting") return "Connect";
  const [account] = state.accounts;
  if (account === undefined) return "Connect";
  const balance = yield* Erc20(USDC).balanceOf(account);
  return `${account}: ${balance}`;
});

export const onSwitch = Connection.switchChain(base); // offered to the wallet if it does not know it
export const onDisconnect = Connection.disconnect;

// === 9. Names ===============================================================

// ENS lives on mainnet, whatever chain the app reads: it takes its own transport and reader.
export const Names = Ens.layer().pipe(
  Layer.provide(Transport.layer(mainnet.pipe(Transport.http("https://mainnet.example")))),
  Layer.provide(FetchHttpClient.layer),
);

export const names = Effect.gen(function* () {
  const to = yield* Ens.address("vitalik.eth"); // Option<Address.Address>
  const who = yield* Ens.name(user); // Option<string>, checked to point back
  const avatar = yield* Ens.avatar("vitalik.eth");
  const url = yield* Ens.text("vitalik.eth", "url");
  return { to, who, avatar, url };
});

// === What must not compile ==================================================

const withdrawable = { to: VAULT, data: Vault.maxWithdraw(user) };
// @ts-expect-error a call written by hand is a value: a contract at an address gives the effect
export const notAnEffect: Effect.Effect<unknown, unknown, unknown> = withdrawable;
// @ts-expect-error a write is sent, not read
Call.all([{ to: VAULT, data: Vault.deposit(1n, user) }]);
// @ts-expect-error nor run: it is no effect, it is sent with Tx.send
export const notRun: Effect.Effect<unknown, unknown, unknown> = Vault(VAULT).deposit(1n, user);
// @ts-expect-error the transport alone gives no reader: a read does not run on it
export const onLean: Effect.Effect<bigint, unknown> = Erc20(USDC)
  .balanceOf(user)
  .pipe(Effect.provide(Lean));
// @ts-expect-error only a payable function takes a value
Tx.send({ to: USDC, data: Erc20.approve(VAULT, 1n), value: 1n });
// @ts-expect-error data has no address: the call gives it
Tx.send(Erc20.approve(VAULT, 1n));
// @ts-expect-error a key that reads as a number would jump the order
Abi.struct({ loanToken: Abi.address, 1: Abi.uint256 });
// @ts-expect-error the names are one per input
Fn.view<[owner: _, extra: _]>()("balanceOf", { inputs: [Abi.address], outputs: Abi.uint256 });
// @ts-expect-error a private key is never a plain string
Signer.privateKey("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
// @ts-expect-error an amount is not an address
Erc20.balanceOf(1n);
// @ts-expect-error `assets` is not indexed: it cannot be filtered on
Ev.logs(Deposit, { args: { assets: 1n } });
// @ts-expect-error reading needs no signer, sending does: this program has none
export const noSigner: Effect.Effect<unknown, unknown, Transport.Transport | Call.Reader> =
  deposit(1n);

// A hash is waited for on the node alone: no signer.
export const hashNeedsNoSigner: Effect.Effect<Receipt.Receipt, unknown, Transport.Transport> =
  Tx.wait(someHash);

// What the hover shows.
export const hoverParsed = Erc20.allowance;
export const hoverHandWritten = Vault.deposit;
export const hoverSupply = supply;
export const hoverJson = Erc721.safeTransferFrom;
export const hoverData = { to: VAULT, data: Vault.deposit(1n, user) };
