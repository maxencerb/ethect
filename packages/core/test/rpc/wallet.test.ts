import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { Address, Eip1193, type Hex, Transport } from "../../src/index.ts";
import { type Calls, Eth, type Method, Wallet } from "../../src/rpc.ts";
import { MockProvider } from "../../src/testing.ts";

const address = Schema.decodeSync(Address.schema);
const account = address("0xd46e8dd67c5d32be8058bb8eb970870f07244567");
const usdc = address("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const hash = `0x${"9b".repeat(32)}` as const;
/** An address as a request has it: in EIP-55. */
const wire = Address.checksum;

/** The batch of the example in EIP-5792, and its id. */
const batch: Calls.Calls = {
  version: "2.0.0",
  from: account,
  chainId: 1,
  atomicRequired: true,
  calls: [
    {
      to: account,
      value: 0x9184e72an,
      data: "0xd46e8dd67c5d32be8d46e8dd67c5d32be8058bb8eb970870f072445675058bb8eb970870f072445675",
    },
    { to: account, value: 0x182183n, data: "0xfbadbaf01" },
  ],
  capabilities: { paymasterService: { url: "https://paymaster.example", optional: true } },
};
const batchId = `0x${"00".repeat(32)}0e670ec64341771606e55d6b4ca35a1a6b75ee3d5145a99d05921026d1527331`;

/** A permission as MetaMask describes one: the accounts it covers are in a caveat. */
const permission = {
  id: "nqOTOlOAc09n8PPeLEsbN",
  parentCapability: "eth_accounts",
  invoker: "https://app.example",
  caveats: [{ type: "restrictReturnedAccounts", value: [account] }],
  date: 1716477453000,
};

/** Runs a program against `provider`. */
const against = (provider: MockProvider.MockProvider) => Effect.provide(Eip1193.layer(provider));

/** Answers `method` with `payload` untouched, the way a wallet's own answer comes off the wire. */
const raw = (method: Method.Any, payload: unknown): MockProvider.Handler => ({
  method: method.method,
  respond: () => Effect.succeed(payload),
});

describe("Wallet", () => {
  it.effect("connects accounts", () => {
    const subAccount = address(`0x${"5b".repeat(20)}`);
    const undeployed = { address: subAccount, factory: usdc, factoryData: "0x1234" } as const;
    const key = { type: "webauthn-p256", publicKey: `0x${"04".repeat(64)}` } as const;
    const signIn = { message: "app.example wants you to sign in", signature: "0xdeadbeef" };
    const provider = MockProvider.make([
      MockProvider.handler(Wallet.requestAccounts, () => Effect.succeed([account])),
      MockProvider.handler(Wallet.connect, () =>
        Effect.succeed({
          accounts: [{ address: account, capabilities: { signInWithEthereum: signIn } }],
        }),
      ),
      MockProvider.handler(Wallet.disconnect, () => Effect.void),
      MockProvider.handler(Wallet.addSubAccount, (request) =>
        Effect.succeed(
          request.account.type === "create" ? { address: subAccount } : { ...undeployed },
        ),
      ),
    ]);
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* Wallet.requestAccounts(), [account]);

      const capabilities = { signInWithEthereum: { nonce: "12345678", chainId: "0x1" } };
      const connected = yield* Wallet.connect({ version: "1", capabilities });
      assert.deepStrictEqual(connected.accounts, [
        { address: account, capabilities: { signInWithEthereum: signIn } },
      ]);
      assert.isUndefined(yield* Wallet.disconnect());

      assert.deepStrictEqual(
        yield* Wallet.addSubAccount({ version: "1", account: { type: "create", keys: [key] } }),
        { address: subAccount },
      );
      assert.deepStrictEqual(
        yield* Wallet.addSubAccount({
          version: "1",
          account: { type: "undeployed", chainId: 8453, ...undeployed },
        }),
        undeployed,
      );

      assert.deepStrictEqual(provider.requests, [
        { method: "eth_requestAccounts", params: [] },
        { method: "wallet_connect", params: [{ version: "1", capabilities }] },
        { method: "wallet_disconnect", params: [] },
        {
          method: "wallet_addSubAccount",
          params: [{ version: "1", account: { type: "create", keys: [key] } }],
        },
        {
          method: "wallet_addSubAccount",
          params: [
            {
              version: "1",
              account: {
                type: "undeployed",
                chainId: "0x2105",
                ...undeployed,
                address: wire(subAccount),
                factory: wire(usdc),
              },
            },
          ],
        },
      ]);
    }).pipe(against(provider));
  });

  it.effect("asks for, reads and gives back permissions", () => {
    const nativeTransfer = {
      type: "native-token-transfer",
      data: { ticker: "ETH" },
      policies: [{ type: "token-allowance", data: { allowance: "0xde0b6b3a7640000" } }],
      required: true,
    };
    const provider = MockProvider.make([
      MockProvider.handler(Wallet.requestPermissions, (request) =>
        Effect.succeed("eth_accounts" in request ? [permission] : []),
      ),
      MockProvider.handler(Wallet.getPermissions, () => Effect.succeed([permission])),
      MockProvider.handler(Wallet.revokePermissions, () => Effect.void),
      MockProvider.handler(Wallet.grantPermissions, ({ expiry, permissions }) =>
        Effect.succeed({ expiry, grantedPermissions: permissions, permissionsContext: "0xbeef" }),
      ),
    ]);
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* Wallet.requestPermissions({ eth_accounts: {} }), [permission]);
      assert.deepStrictEqual(yield* Wallet.getPermissions(), [permission]);
      assert.isUndefined(yield* Wallet.revokePermissions({ eth_accounts: {} }));

      const grant = {
        expiry: 1716846083,
        permissions: [nativeTransfer],
        signer: {
          type: "key",
          data: { id: "did:key:zDnaerDaTF5BXEavCrfRZEk316dpbLsfPDZ3WJ5hRTPFU2169" },
        },
      };
      assert.deepStrictEqual(yield* Wallet.grantPermissions(grant), {
        expiry: grant.expiry,
        grantedPermissions: [nativeTransfer],
        permissionsContext: "0xbeef",
      });

      assert.deepStrictEqual(provider.requests, [
        { method: "wallet_requestPermissions", params: [{ eth_accounts: {} }] },
        { method: "wallet_getPermissions", params: [] },
        { method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] },
        { method: "wallet_grantPermissions", params: [grant] },
      ]);
    }).pipe(against(provider));
  });

  it.effect("switches and adds chains, watches and lists assets", () => {
    const base = {
      chainName: "Base",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: ["https://mainnet.base.org"],
      blockExplorerUrls: ["https://basescan.org"],
    };
    const provider = MockProvider.make([
      MockProvider.handler(Wallet.switchEthereumChain, ({ chainId }) =>
        chainId === 10
          ? Effect.void
          : Effect.fail({ code: 4902, message: `Unrecognized chain ID ${chainId}.` }),
      ),
      MockProvider.handler(Wallet.addEthereumChain, () => Effect.void),
      MockProvider.handler(Wallet.watchAsset, ({ type }) => Effect.succeed(type === "ERC20")),
      MockProvider.handler(Wallet.getAssets, ({ chainFilter }) =>
        Effect.succeed({
          [chainFilter![0]!]: [
            { address: "native" as const, balance: 10n ** 18n, type: "native" },
            { address: usdc, balance: 5_000_000n, type: "erc20", metadata: { symbol: "USDC" } },
          ],
        }),
      ),
    ]);
    return Effect.gen(function* () {
      assert.isUndefined(yield* Wallet.switchEthereumChain({ chainId: 10 }));
      const unknown = yield* Effect.flip(Wallet.switchEthereumChain({ chainId: 8453 }));
      assert.strictEqual(unknown._tag === "RpcError" && unknown.reason._tag, "UnrecognizedChain");
      assert.isUndefined(yield* Wallet.addEthereumChain({ chainId: 8453, ...base }));

      const token = { symbol: "USDC", decimals: 6, image: "https://app.example/usdc.svg" };
      assert.isTrue(
        yield* Wallet.watchAsset({ type: "ERC20", options: { address: usdc, ...token } }),
      );

      const assets = yield* Wallet.getAssets({
        account,
        assetFilter: { 10: [{ address: "native", type: "native" }] },
        assetTypeFilter: ["native", "erc20"],
        chainFilter: [10, 8453],
      });
      assert.deepStrictEqual(assets[10], [
        { address: "native", balance: 10n ** 18n, type: "native" },
        { address: usdc, balance: 5_000_000n, type: "erc20", metadata: { symbol: "USDC" } },
      ]);

      assert.deepStrictEqual(provider.requests, [
        { method: "wallet_switchEthereumChain", params: [{ chainId: "0xa" }] },
        { method: "wallet_switchEthereumChain", params: [{ chainId: "0x2105" }] },
        { method: "wallet_addEthereumChain", params: [{ chainId: "0x2105", ...base }] },
        {
          method: "wallet_watchAsset",
          // an object, not an array, with the address checksummed
          params: {
            type: "ERC20",
            options: { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", ...token },
          },
        },
        {
          method: "wallet_getAssets",
          params: [
            {
              account: wire(account),
              assetFilter: { "0xa": [{ address: "native", type: "native" }] },
              assetTypeFilter: ["native", "erc20"],
              chainFilter: ["0xa", "0x2105"],
            },
          ],
        },
      ]);
    }).pipe(against(provider));
  });

  it.effect("signs a message and sends a transaction", () => {
    const signature = `0x${"1c".repeat(65)}` as const;
    const provider = MockProvider.make([
      MockProvider.handler(Wallet.personalSign, (_message, signer) =>
        signer === account
          ? Effect.succeed(signature)
          : Effect.fail({ code: 4100, message: "Unauthorized" }),
      ),
      MockProvider.handler(Wallet.walletSendTransaction, () => Effect.succeed(hash)),
    ]);
    return Effect.gen(function* () {
      assert.strictEqual(yield* Wallet.personalSign("0x68656c6c6f", account), signature);
      assert.strictEqual(
        yield* Wallet.walletSendTransaction({ from: account, to: usdc, value: 1n }),
        hash,
      );
      assert.deepStrictEqual(provider.requests, [
        // the message first, then the account
        { method: "personal_sign", params: ["0x68656c6c6f", wire(account)] },
        {
          method: "wallet_sendTransaction",
          params: [{ from: wire(account), to: wire(usdc), value: "0x1" }],
        },
      ]);
      // what a wallet shares with a node is defined once
      assert.strictEqual(Wallet.sendTransaction, Eth.sendTransaction);
    }).pipe(against(provider));
  });

  it.effect("sends a batch of calls and follows it", () => {
    const receipt = {
      logs: [{ address: usdc, data: "0xabcd", topics: [hash] }],
      status: "success",
      blockHash: hash,
      blockNumber: 0xabcdn,
      gasUsed: 0xdefn,
      transactionHash: hash,
    } as const;
    const status = { version: "2.0.0", id: batchId, chainId: 1, status: 200, atomic: true };
    const provider = MockProvider.make([
      MockProvider.handler(Wallet.sendCalls, ({ id }) => Effect.succeed({ id: id ?? batchId })),
      MockProvider.handler(Wallet.getCallsStatus, (id) =>
        id === batchId
          ? Effect.succeed({ ...status, receipts: [receipt] })
          : Effect.fail({ code: 5730, message: "Unknown bundle id" }),
      ),
      MockProvider.handler(Wallet.showCallsStatus, () => Effect.void),
      MockProvider.handler(Wallet.getCapabilities, (_account, chainIds = [0]) =>
        Effect.succeed(
          Object.fromEntries(chainIds.map((id) => [id, { atomic: { status: "supported" } }])),
        ),
      ),
    ]);
    return Effect.gen(function* () {
      const { id } = yield* Wallet.sendCalls(batch);
      assert.strictEqual(id, batchId);
      assert.deepStrictEqual(yield* Wallet.getCallsStatus(id), { ...status, receipts: [receipt] });
      const unknown = yield* Effect.flip(Wallet.getCallsStatus("0x00"));
      assert.strictEqual(unknown._tag === "RpcError" && unknown.reason._tag, "UnknownBundleId");
      assert.isUndefined(yield* Wallet.showCallsStatus(id));

      const capabilities = yield* Wallet.getCapabilities(account, [8453, 84532]);
      assert.strictEqual(capabilities[8453]?.atomic?.status, "supported");
      assert.deepStrictEqual(Object.keys(capabilities), ["8453", "84532"]);
      assert.deepStrictEqual(yield* Wallet.getCapabilities(account), {
        0: { atomic: { status: "supported" } },
      });

      assert.deepStrictEqual(provider.requests, [
        {
          method: "wallet_sendCalls",
          params: [
            {
              version: "2.0.0",
              from: wire(account),
              chainId: "0x1",
              atomicRequired: true,
              calls: [
                { to: wire(account), value: "0x9184e72a", data: batch.calls[0]!.data },
                { to: wire(account), value: "0x182183", data: "0xfbadbaf01" },
              ],
              capabilities: batch.capabilities,
            },
          ],
        },
        { method: "wallet_getCallsStatus", params: [batchId] },
        { method: "wallet_getCallsStatus", params: ["0x00"] },
        { method: "wallet_showCallsStatus", params: [batchId] },
        { method: "wallet_getCapabilities", params: [wire(account), ["0x2105", "0x14a34"]] },
        { method: "wallet_getCapabilities", params: [wire(account)] },
      ]);
    }).pipe(against(provider));
  });

  it.effect("reads the id that a wallet from before version 2.0.0 answers alone", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Wallet.sendCalls(batch), { id: batchId });
    }).pipe(against(MockProvider.make([raw(Wallet.sendCalls, batchId)]))),
  );

  it.effect("decodes what wallets answer", () => {
    const provider = MockProvider.make([
      // MetaMask: every field, a permission for the chains too, and `null` for nothing
      raw(Wallet.getPermissions, [
        permission,
        {
          ...permission,
          parentCapability: "endowment:permitted-chains",
          caveats: [{ type: "restrictNetworkSwitching", value: ["0x1", "0xa"] }],
        },
      ]),
      raw(Wallet.switchEthereumChain, null),
      // Rabby: the method and nothing else
      raw(Wallet.requestPermissions, [{ parentCapability: "eth_accounts" }]),
      // the examples of EIP-5792
      raw(Wallet.getCapabilities, {
        "0x0": { "flow-control": { supported: true } },
        "0x2105": { paymasterService: { supported: true }, sessionKeys: { supported: true } },
        "0x14A34": { auxiliaryFunds: { supported: true } },
      }),
      raw(Wallet.getCallsStatus, {
        version: "2.0.0",
        chainId: "0x01",
        id: batchId,
        status: 200,
        atomic: true,
        receipts: [
          {
            logs: [
              {
                address: "0xa922b54716264130634d6ff183747a8ead91a40b",
                topics: ["0x5a2a90727cc9d000dd060b1132a5c977c9702bb3a52afe360c9c22f0e9451a68"],
                data: "0xabcd",
              },
            ],
            status: "0x1",
            blockHash: "0xf19bbafd9fd0124ec110b848e8de4ab4f62bf60c189524e54213285e7f540d4a",
            blockNumber: "0xabcd",
            gasUsed: "0xdef",
            transactionHash: "0x9b7bb827c2e5e3c1a0a44dc53e573aa0b3af3bd1f9f5ed03071b100bb039eaff",
          },
        ],
      }),
      // the example of ERC-7811
      raw(Wallet.getAssets, {
        "0x1": [
          {
            address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
            balance: "0xcaaea35047fe5702",
            type: "erc20",
            metadata: { name: "Token", symbol: "TOK", decimals: 18 },
          },
          { address: "native", balance: "0xcaaea35047fe5702", type: "native" },
        ],
      }),
    ]);
    return Effect.gen(function* () {
      const [accounts, chains] = yield* Wallet.getPermissions();
      assert.deepStrictEqual(accounts, permission);
      assert.deepStrictEqual(chains?.caveats?.[0]?.value, ["0x1", "0xa"]);
      assert.isUndefined(yield* Wallet.switchEthereumChain({ chainId: 10 }));
      assert.deepStrictEqual(yield* Wallet.requestPermissions({ eth_accounts: {} }), [
        { parentCapability: "eth_accounts" },
      ]);

      assert.deepStrictEqual(yield* Wallet.getCapabilities(account), {
        0: { "flow-control": { supported: true } },
        8453: { paymasterService: { supported: true }, sessionKeys: { supported: true } },
        84532: { auxiliaryFunds: { supported: true } },
      });

      const status = yield* Wallet.getCallsStatus(batchId);
      assert.strictEqual(status.chainId, 1);
      assert.strictEqual(status.status, 200);
      assert.strictEqual(status.receipts?.[0]?.status, "success");
      assert.strictEqual(status.receipts?.[0]?.blockNumber, 0xabcdn);
      assert.strictEqual(status.receipts?.[0]?.logs[0]?.data, "0xabcd");

      assert.deepStrictEqual(yield* Wallet.getAssets({ account }), {
        1: [
          {
            address: usdc,
            balance: 0xcaaea35047fe5702n,
            type: "erc20",
            metadata: { name: "Token", symbol: "TOK", decimals: 18 },
          },
          { address: "native", balance: 0xcaaea35047fe5702n, type: "native" },
        ],
      });
    }).pipe(against(provider));
  });

  it.effect.each([
    [4001, "UserRejectedRequest", "User rejected the request."],
    [4100, "Unauthorized", "The requested account and/or method has not been authorized."],
    [4200, "UnsupportedMethod", "The requested method is not supported by this provider."],
    [4900, "Disconnected", "The provider is disconnected from all chains."],
    [4901, "ChainDisconnected", "The provider is disconnected from the specified chain."],
    [4902, "UnrecognizedChain", "Unrecognized chain ID."],
    [5700, "UnsupportedNonOptionalCapability", "Unsupported non-optional capability"],
    [5710, "UnsupportedChainId", "Unsupported chain id"],
    [5720, "DuplicateId", "Duplicate ID"],
    [5730, "UnknownBundleId", "Unknown bundle id"],
    [5740, "BundleTooLarge", "Bundle too large"],
    [5750, "AtomicReadyWalletRejectedUpgrade", "Atomic-ready wallet rejected upgrade"],
    [5760, "AtomicityNotSupported", "Atomicity not supported"],
  ] as const)("fails with the reason behind code %i: %s", ([code, reason, message]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Wallet.sendCalls(batch));
      assert.deepStrictEqual(error._tag === "RpcError" && [error.code, error.reason._tag], [
        code,
        reason,
      ]);
    }).pipe(
      against(
        MockProvider.make([
          MockProvider.handler(Wallet.sendCalls, () => Effect.fail({ code, message })),
        ]),
      ),
    ),
  );

  it.effect("a count that a wallet writes as a number, and that is no integer, is a failure", () =>
    Effect.gen(function* () {
      const read = (gasUsed: number) =>
        Wallet.getCallsStatus("0x1").pipe(
          Effect.provideService(Transport.Transport, {
            request: () =>
              Effect.succeed({
                version: "2.0.0",
                id: "0x1",
                chainId: "0x1",
                status: 200,
                atomic: true,
                receipts: [
                  {
                    logs: [],
                    status: "0x1",
                    blockHash: hash,
                    blockNumber: "0x1",
                    gasUsed,
                    transactionHash: hash,
                  },
                ],
              }),
          }),
        );
      assert.strictEqual((yield* read(21_000)).receipts[0]!.gasUsed, 21_000n);
      for (const gasUsed of [0.5, -1, Number.POSITIVE_INFINITY, 2 ** 60]) {
        const failure = yield* Effect.flip(read(gasUsed));
        assert.strictEqual(failure._tag, "CodecError", String(gasUsed));
      }
    }),
  );

  it.effect("recovers from a rejection by its reason", () =>
    Wallet.requestAccounts().pipe(
      Effect.catchReason("RpcError", "UserRejectedRequest", () => Effect.succeed([])),
      Effect.map((accounts) => assert.deepStrictEqual(accounts, [])),
      against(
        MockProvider.make([
          MockProvider.handler(Wallet.requestAccounts, () =>
            Effect.fail({ code: 4001, message: "User rejected the request." }),
          ),
        ]),
      ),
    ),
  );

  it("types its calls", () => {
    type Capabilities = {
      readonly [name: string]: { readonly [key: string]: unknown; readonly optional?: boolean };
    };
    expectTypeOf(Wallet.sendCalls).parameters.toEqualTypeOf<
      [
        {
          readonly version: "2.0.0";
          readonly id?: string;
          readonly from?: Address.Address;
          readonly chainId: number;
          readonly atomicRequired: boolean;
          readonly calls: ReadonlyArray<{
            readonly to?: Address.Address;
            readonly data?: Hex.Hex;
            readonly value?: bigint;
            readonly capabilities?: Capabilities;
          }>;
          readonly capabilities?: Capabilities;
        },
      ]
    >();
    expectTypeOf(Wallet.sendCalls).returns.toEqualTypeOf<
      Effect.Effect<
        {
          readonly id: string;
          readonly capabilities?: { readonly [name: string]: { readonly [key: string]: unknown } };
        },
        Method.Error,
        Transport.Transport
      >
    >();

    expectTypeOf(Wallet.watchAsset).parameters.toEqualTypeOf<
      [
        params: {
          readonly type: string;
          readonly options: {
            readonly address: Address.Address;
            readonly chainId?: number;
            readonly symbol?: string;
            readonly decimals?: number;
            readonly image?: string;
            readonly tokenId?: string;
          };
        },
      ]
    >();
    expectTypeOf(Wallet.watchAsset).returns.toEqualTypeOf<
      Effect.Effect<boolean, Method.Error, Transport.Transport>
    >();
  });
});
