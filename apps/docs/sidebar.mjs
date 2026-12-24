// @ts-check
// Sidebar tree for the docs site, imported by `astro.config.mjs`, by `Sidebar.astro` and by the
// llms outputs.
//
// It is written in three parts, in the order a reader needs them. `Sidebar.astro` draws the first
// one under "Guides", and the others under "Reference", each with its title:
//
//   (no title)   what is read first: Introduction, Guides, Concepts. A group of guides is what the
//                reader is making: Contracts, Connect a user, Send, Scripts and bots, Caching, and
//                Effect, nodes and tests, which every other one stands on
//   Reference    the API of `@ethect/core`, in sections named after what a program does: Contracts,
//                Token standards, Reading and sending, Signing, Wallets and accounts, Smart
//                accounts for `@ethect/core/erc4337`, Nodes and chains, Values and errors,
//                Testing for `@ethect/core/testing`, and Experimental. `@ethect/walletconnect` is a
//                group of Wallets and accounts
//   JSON-RPC     the layer underneath, `@ethect/core/rpc`: its guides, its namespaces, its
//                definitions and its wire types. It is here and in no section of the Reference
//
// A module is a row of its section: a plain name a newcomer can read, with the name of the API
// as its badge, since that name is what is typed (`Functions` + `Fn`). A row says what no other
// row of its section says: a reader chooses between two of them by their names alone. A module of
// one page is a link, and a module of several is a group that starts with its overview. Adding a
// page to a module means adding it inside the group of that module: nothing that exists moves.
//
// Inside a group the layout follows viem.sh. A method with something to say has a page of its
// own, and methods that are small variations of each other share a family page with one
// heading per method. Module groups are collapsed until the reader is inside one. Every slug
// here must exist under `src/content/docs/` or the build fails, and
// `scripts/check-coverage.ts` fails when a public module, method or export of the library has
// no place of its own reachable from this tree: a page titled with it, a heading of a page of
// its module, or a row of a table there.

/** @typedef {NonNullable<import('@astrojs/starlight/types').StarlightUserConfig['sidebar']>} Sidebar */

/**
 * A part of the sidebar: top-level groups, under a separator when it has a title. `note` is the
 * entry point the part documents.
 *
 * @typedef {{ title?: string, note?: string, groups: Sidebar }} Part
 */

/** @type {ReadonlyArray<Part>} */
export const parts = [
  // What is read first, whichever API a program calls.
  {
    groups: [
      {
        label: "Introduction",
        items: [
          { label: "Why ethect", slug: "getting-started/why-ethect" },
          { label: "Quick start", slug: "getting-started/quick-start" },
          { label: "Installation", slug: "getting-started/installation" },
          { label: "Coming from viem", slug: "getting-started/coming-from-viem" },
          { label: "Example apps", slug: "getting-started/examples" },
          { label: "Bundle size", slug: "getting-started/bundle-size" },
        ],
      },
      {
        label: "Guides",
        items: [
          // One thing a reader wants to do per guide. A group is what the reader is making, and a
          // guide is in one group only.
          {
            label: "Contracts",
            items: [
              { label: "Read from a contract", slug: "guides/contracts" },
              { label: "Write to a contract", slug: "guides/write-contract" },
              { label: "Read many things at once", slug: "guides/reading" },
              { label: "Decode and watch events", slug: "guides/events" },
              { label: "Deploy a contract", slug: "guides/deploy" },
              { label: "Amounts and decimals", slug: "guides/amounts" },
              { label: "Resolve ENS names", slug: "guides/names" },
            ],
          },
          // The account of whoever uses an app: each way to have one, then what a page does with
          // it.
          {
            label: "Connect a user",
            items: [
              { label: "Let the user pick a wallet", slug: "guides/wallet-selection" },
              { label: "WalletConnect", slug: "guides/walletconnect" },
              { label: "Coinbase Wallet with a passkey", slug: "guides/coinbase-wallet" },
              { label: "Smart accounts and passkeys", slug: "guides/smart-accounts" },
              { label: "Inside a wallet's browser", slug: "guides/inside-a-wallet" },
              { label: "An app inside Safe{Wallet}", slug: "guides/inside-a-safe" },
              { label: "Sign in with Ethereum", slug: "guides/sign-in" },
              { label: "Render on the server", slug: "guides/ssr" },
              { label: "Talk to a wallet directly", slug: "guides/wallets" },
              { label: "What each wallet does", slug: "guides/what-wallets-do" },
              { label: "Make a WalletConnect wallet", slug: "guides/walletconnect-wallet" },
            ],
          },
          // From the click to the block, and what to say when it does not go through.
          {
            label: "Send",
            items: [
              { label: "Send transactions", slug: "guides/transactions" },
              { label: "A button with steps", slug: "guides/transaction-button" },
              { label: "Simulate before sending", slug: "guides/simulation" },
              { label: "When a send fails", slug: "guides/send-errors" },
              { label: "Send once, never twice", slug: "guides/send-once" },
              { label: "When a user has no ETH", slug: "guides/no-eth" },
              { label: "Send from a Safe", slug: "guides/send-from-a-safe" },
              { label: "Bridge to an L2", slug: "guides/bridge" },
            ],
          },
          // A program that holds its own key, and nobody clicks.
          {
            label: "Scripts and bots",
            items: [
              { label: "Batch from a key", slug: "guides/batch-from-a-key" },
              { label: "Write your own smart account", slug: "guides/your-own-account" },
              { label: "Use a seed phrase", slug: "guides/seed-phrases" },
              { label: "How nonces are managed", slug: "guides/nonces" },
              { label: "Send fast", slug: "guides/fast-sending" },
              { label: "Send blobs", slug: "guides/blobs" },
              { label: "An indexer that survives reorgs", slug: "guides/indexer" },
            ],
          },
          // What a read keeps, under the word a reader looks for: the common case first, then
          // every rule, then the cache a server sends to the browser.
          {
            label: "Caching",
            items: [
              { label: "Cache reads", slug: "guides/caching" },
              { label: "Cache rules in depth", slug: "guides/cache-rules" },
              { label: "Send the cache to the browser", slug: "guides/hydrate" },
            ],
          },
          // What every guide stands on. "Effect essentials" is linked from the first lines of the
          // others.
          {
            label: "Effect, nodes and tests",
            items: [
              { label: "Effect essentials", slug: "guides/effect-essentials" },
              { label: "Handle errors", slug: "guides/errors" },
              { label: "Errors across a boundary", slug: "guides/errors-across" },
              { label: "Choose a transport", slug: "guides/transports" },
              { label: "Custom transports", slug: "guides/custom-transports" },
              { label: "Several chains", slug: "guides/multi-chain" },
              { label: "Test your app", slug: "guides/testing" },
              { label: "A wallet for development", slug: "guides/browser-wallet" },
            ],
          },
          {
            label: "Experimental",
            items: [{ label: "Frame transactions", slug: "guides/frame-transactions" }],
          },
        ],
      },
      {
        label: "Concepts",
        items: [
          { label: "How it works", slug: "concepts/how-it-works" },
          { label: "Connection lifecycle", slug: "concepts/connection-lifecycle" },
        ],
      },
    ],
  },
  // The API of `@ethect/core`, and of `@ethect/walletconnect` among the wallets. A section
  // is what a program does, and a row is a module: a plain name, and the name of the API
  // as its badge. A package adds its pages inside the group of its module.
  {
    title: "Reference",
    note: "@ethect/core",
    groups: [
      {
        label: "Contracts",
        items: [
          {
            label: "Define a contract",
            badge: "Contract",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/contract" },
              { label: "extend", slug: "reference/contract/extend" },
              { label: "rules", slug: "reference/contract/rules" },
            ],
          },
          {
            label: "Functions",
            badge: "Fn",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/fn" },
              { label: "view, pure, nonpayable, payable", slug: "reference/fn/view" },
              { label: "at", slug: "reference/fn/at" },
              { label: "parse", slug: "reference/fn/parse" },
              { label: "rules", slug: "reference/fn/rules" },
              { label: "optional", slug: "reference/fn/optional" },
              { label: "firstOf", slug: "reference/fn/first-of" },
              { label: "encode", slug: "reference/fn/encode" },
              { label: "decode", slug: "reference/fn/decode" },
              { label: "encodeOutput", slug: "reference/fn/encode-output" },
              { label: "decodeCall", slug: "reference/fn/decode-call" },
              { label: "is", slug: "reference/fn/is" },
            ],
          },
          {
            label: "Events",
            badge: "Ev",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/ev" },
              { label: "make", slug: "reference/ev/make" },
              { label: "decode", slug: "reference/ev/decode" },
              { label: "encode", slug: "reference/ev/encode" },
              { label: "logs", slug: "reference/ev/logs" },
              { label: "watch", slug: "reference/ev/watch" },
              { label: "pages", slug: "reference/ev/pages" },
              { label: "Source", slug: "reference/ev/source" },
              { label: "ether", slug: "reference/ev/ether" },
              { label: "is", slug: "reference/ev/is" },
            ],
          },
          {
            label: "Custom errors",
            badge: "Err",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/err" },
              { label: "make", slug: "reference/err/make" },
              { label: "decode", slug: "reference/err/decode" },
              { label: "encode", slug: "reference/err/encode" },
              { label: "of", slug: "reference/err/of" },
              { label: "schema", slug: "reference/err/schema" },
              { label: "is", slug: "reference/err/is" },
            ],
          },
          { label: "Reverts", badge: "Revert", slug: "reference/revert" },
          {
            label: "ABI types",
            badge: "Abi",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/abi" },
              { label: "Types", slug: "reference/abi/types" },
              { label: "array", slug: "reference/abi/array" },
              { label: "tuple", slug: "reference/abi/tuple" },
              { label: "struct", slug: "reference/abi/struct" },
              { label: "Class", slug: "reference/abi/class" },
              { label: "oneOf", slug: "reference/abi/one-of" },
              { label: "indexed", slug: "reference/abi/indexed" },
              { label: "encode", slug: "reference/abi/encode" },
              { label: "encodePacked", slug: "reference/abi/encode-packed" },
              { label: "decode", slug: "reference/abi/decode" },
              { label: "parse", slug: "reference/abi/parse" },
              { label: "fromJson", slug: "reference/abi/from-json" },
            ],
          },
          { label: "Deployments", badge: "Deploy", slug: "reference/deploy" },
        ],
      },
      {
        label: "Token standards",
        items: [
          { label: "ERC-20", badge: "Erc20", slug: "reference/standards/erc20" },
          { label: "ERC-721", badge: "Erc721", slug: "reference/standards/erc721" },
          { label: "ERC-1155", badge: "Erc1155", slug: "reference/standards/erc1155" },
          { label: "ERC-4626 vault", badge: "Erc4626", slug: "reference/standards/erc4626" },
        ],
      },
      {
        label: "Reading and sending",
        items: [
          {
            label: "Calls and reads",
            badge: "Call",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/call" },
              { label: "Read", slug: "reference/call/read" },
              { label: "block, from, gas, …", slug: "reference/call/options" },
              { label: "all", slug: "reference/call/all" },
              { label: "raw", slug: "reference/call/raw" },
              { label: "blockNumber, timestamp, balance, …", slug: "reference/call/state" },
              { label: "Reader: direct, your own", slug: "reference/call/reader" },
              { label: "batching", slug: "reference/call/batching" },
              { label: "ccipRead", slug: "reference/call/ccip-read" },
              { label: "caching, rule, Store", slug: "reference/call/caching" },
              { label: "cacheOf, keyOf", slug: "reference/call/cache" },
              { label: "dehydrate, recorded, hydrate", slug: "reference/call/dehydrate" },
              { label: "suffix, attribution", slug: "reference/call/suffix" },
              { label: "encode", slug: "reference/call/encode" },
              { label: "key", slug: "reference/call/key" },
            ],
          },
          {
            label: "Transactions",
            badge: "Tx",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/tx" },
              { label: "send", slug: "reference/tx/send" },
              { label: "confirmations, value, …", slug: "reference/tx/options" },
              { label: "plan", slug: "reference/tx/plan" },
              { label: "submit", slug: "reference/tx/submit" },
              { label: "wait", slug: "reference/tx/wait" },
              { label: "Speed up or cancel", slug: "reference/tx/speed-up" },
              { label: "receipt", slug: "reference/tx/receipt" },
              { label: "Storing a pending", slug: "reference/tx/storing" },
              { label: "Failures", slug: "reference/tx/failures" },
              { label: "Broadcast", slug: "reference/tx/broadcast" },
              { label: "GasMargin", slug: "reference/tx/gas-margin" },
              { label: "simulate", slug: "reference/tx/simulate" },
              { label: "estimate", slug: "reference/tx/estimate" },
              { label: "preview", slug: "reference/tx/preview" },
            ],
          },
          {
            label: "Blobs",
            badge: "Blob",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/blob" },
              { label: "fromBytes, toBytes", slug: "reference/blob/from-bytes" },
              { label: "sidecar", slug: "reference/blob/sidecar" },
              { label: "kzg", slug: "reference/blob/kzg" },
              { label: "ofTransaction, beacon", slug: "reference/blob/of-transaction" },
              { label: "attach, detach", slug: "reference/blob/attach" },
            ],
          },
          { label: "Blocks", badge: "Block", slug: "reference/block" },
        ],
      },
      // A key, what it signs, and what a signature says of it.
      {
        label: "Signing",
        items: [
          {
            label: "Signers",
            badge: "Signer",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/signer" },
              { label: "privateKey, generatePrivateKey", slug: "reference/signer/private-key" },
              { label: "fromSign", slug: "reference/signer/from-sign" },
              { label: "make", slug: "reference/signer/make" },
              { label: "all", slug: "reference/signer/all" },
              { label: "wallet", slug: "reference/signer/wallet" },
              { label: "connected", slug: "reference/signer/connected" },
              { label: "Nonces", slug: "reference/signer/nonces" },
              { label: "accounts", slug: "reference/signer/accounts" },
              { label: "signMessage", slug: "reference/signer/sign-message" },
              { label: "signTypedData", slug: "reference/signer/sign-typed-data" },
              { label: "signTransaction", slug: "reference/signer/sign-transaction" },
              { label: "signAuthorization", slug: "reference/signer/sign-authorization" },
            ],
          },
          {
            label: "Sign only, never send",
            badge: "Signing",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/signing" },
              { label: "privateKey", slug: "reference/signing/private-key" },
              { label: "fromSign", slug: "reference/signing/from-sign" },
              { label: "make", slug: "reference/signing/make" },
              { label: "wallet", slug: "reference/signing/wallet" },
              { label: "connected", slug: "reference/signing/connected" },
            ],
          },
          { label: "Typed data", badge: "TypedData", slug: "reference/signer/typed-data" },
          {
            label: "Signatures",
            badge: "Signature",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/signature" },
              { label: "verifyMessage", slug: "reference/signature/verify-message" },
              { label: "verifyTypedData", slug: "reference/signature/verify-typed-data" },
              { label: "verify", slug: "reference/signature/verify" },
              { label: "recoverMessage", slug: "reference/signature/recover-message" },
              { label: "recoverTypedData", slug: "reference/signature/recover-typed-data" },
              { label: "recover", slug: "reference/signature/recover" },
              { label: "recoverAuthorization", slug: "reference/signature/recover-authorization" },
              { label: "fromHex, toHex", slug: "reference/signature/from-hex" },
              { label: "toCompact, fromCompact", slug: "reference/signature/to-compact" },
              { label: "hashMessage, hashTypedData", slug: "reference/signature/hash-message" },
            ],
          },
          {
            label: "Raw transactions",
            badge: "Transaction",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/transaction" },
              { label: "parse", slug: "reference/transaction/parse" },
              { label: "sender", slug: "reference/transaction/sender" },
              { label: "serialize", slug: "reference/transaction/serialize" },
              { label: "digest", slug: "reference/transaction/digest" },
              { label: "hash", slug: "reference/transaction/hash" },
            ],
          },
          {
            label: "EIP-7702",
            badge: "Delegation",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/delegation" },
              { label: "batching", slug: "reference/delegation/batching" },
              { label: "set, revoke", slug: "reference/delegation/set" },
              { label: "of, fromCode, toCode", slug: "reference/delegation/of" },
              { label: "check, digest", slug: "reference/delegation/check" },
            ],
          },
          {
            label: "Seed phrases",
            badge: "Mnemonic",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/mnemonic" },
              { label: "signer", slug: "reference/mnemonic/signer" },
              { label: "generate", slug: "reference/mnemonic/generate" },
              { label: "make", slug: "reference/mnemonic/make" },
              { label: "privateKey, toSeed, path", slug: "reference/mnemonic/private-key" },
            ],
          },
          { label: "Keystore files", badge: "Keystore", slug: "reference/keystore" },
        ],
      },
      // The account of a user, and how a page comes to it. `@ethect/walletconnect` is a
      // package of its own: every page of it is under `/walletconnect/`.
      {
        label: "Wallets and accounts",
        items: [
          { label: "Installed wallets", badge: "Wallets", slug: "reference/wallets" },
          {
            label: "Wallet connection",
            badge: "Connection",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/connection" },
              { label: "layer", slug: "reference/connection/layer" },
              { label: "remembered", slug: "reference/connection/remembered" },
              { label: "State", slug: "reference/connection/state" },
              { label: "connect", slug: "reference/connection/connect" },
              { label: "switchChain", slug: "reference/connection/switch-chain" },
              { label: "watchAsset", slug: "reference/connection/watch-asset" },
              { label: "toCookie", slug: "reference/connection/cookie" },
              { label: "toJson", slug: "reference/connection/json" },
            ],
          },
          {
            label: "WalletConnect",
            collapsed: true,
            items: [
              { label: "Overview", badge: "WalletConnect", slug: "walletconnect" },
              { label: "connect", slug: "walletconnect/connect" },
              { label: "Session", slug: "walletconnect/session" },
              { label: "wallets", slug: "walletconnect/wallets" },
              {
                label: "In a wallet",
                badge: "Wallet",
                collapsed: true,
                items: [
                  { label: "Overview", slug: "walletconnect/wallet" },
                  { label: "Proposal", slug: "walletconnect/wallet/proposal" },
                  { label: "Request", slug: "walletconnect/wallet/request" },
                  { label: "Session", slug: "walletconnect/wallet/session" },
                ],
              },
              { label: "The relay", badge: "Relay", slug: "walletconnect/relay" },
              { label: "A relay server", badge: "RelayServer", slug: "walletconnect/server" },
            ],
          },
          {
            label: "Coinbase",
            badge: "CoinbaseWallet",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/coinbase" },
              { label: "Popup", slug: "reference/coinbase/popup" },
            ],
          },
          {
            label: "Safe accounts",
            badge: "Safe",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/safe" },
              { label: "Safe.signer, proposer", slug: "reference/safe/signer" },
              { label: "Safe.prepare, nextNonce", slug: "reference/safe/prepare" },
              { label: "Safe.waiting, describe", slug: "reference/safe/waiting" },
              { label: "Safe.sign", slug: "reference/safe/sign" },
              { label: "Safe.propose", slug: "reference/safe/propose" },
              { label: "Safe.execute", slug: "reference/safe/execute" },
              { label: "Safe.status, changes", slug: "reference/safe/status" },
              { label: "Safe.info, Contract", slug: "reference/safe/info" },
              { label: "Safe.messageTypedData", slug: "reference/safe/message" },
              { label: "Safe.predict, deploy", slug: "reference/safe/deploy" },
              { label: "The queue", slug: "reference/safe/queue" },
            ],
          },
          {
            label: "Inside Safe{Wallet}",
            badge: "SafeApp",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/safe/app" },
              { label: "layer", slug: "reference/safe/app/layer" },
              { label: "wallets", slug: "reference/safe/app/wallets" },
              { label: "info", slug: "reference/safe/app/info" },
              { label: "status", slug: "reference/safe/app/status" },
              { label: "signedMessage", slug: "reference/safe/app/signed-message" },
            ],
          },
          {
            label: "Sign in with Ethereum",
            badge: "Siwe",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/siwe" },
              { label: "signIn", slug: "reference/siwe/sign-in" },
              { label: "connect", slug: "reference/siwe/connect" },
              { label: "nonce, Nonces", slug: "reference/siwe/nonces" },
              { label: "verify", slug: "reference/siwe/verify" },
              { label: "make", slug: "reference/siwe/make" },
              { label: "parse", slug: "reference/siwe/parse" },
              { label: "Capabilities (Recap)", slug: "reference/siwe/recap" },
            ],
          },
        ],
      },
      {
        label: "Smart accounts",
        items: [
          { label: "Overview", slug: "reference/erc4337" },
          {
            label: "Accounts",
            badge: "SmartAccount",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/erc4337/smart-account" },
              { label: "signer, sponsored", slug: "reference/erc4337/smart-account/signer" },
              { label: "coinbase", slug: "reference/erc4337/smart-account/coinbase" },
              { label: "simple7702", slug: "reference/erc4337/smart-account/simple7702" },
              { label: "An account of your own", slug: "reference/erc4337/smart-account/custom" },
            ],
          },
          { label: "Bundlers", badge: "Bundler", slug: "reference/erc4337/bundler" },
          { label: "Paymasters", badge: "Paymaster", slug: "reference/erc4337/paymaster" },
          { label: "Passkeys", badge: "Passkey", slug: "reference/erc4337/passkey" },
          {
            label: "User operations",
            badge: "UserOperation",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/erc4337/user-operation" },
              { label: "prepare, sign, send", slug: "reference/erc4337/user-operation/prepare" },
              { label: "refused", slug: "reference/erc4337/user-operation/refused" },
              { label: "hash, pack, logs", slug: "reference/erc4337/user-operation/hash" },
            ],
          },
          { label: "Entry points", badge: "EntryPoint", slug: "reference/erc4337/entry-point" },
        ],
      },
      {
        label: "Nodes and chains",
        items: [
          {
            label: "Transports",
            badge: "Transport",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/transport" },
              { label: "layer, bare", slug: "reference/transport/layer" },
              { label: "chains, bareChains", slug: "reference/transport/chains" },
              { label: "http", slug: "reference/transport/http" },
              { label: "webSocket", slug: "reference/transport/web-socket" },
              { label: "ipc", slug: "reference/transport/ipc" },
              { label: "eip1193", slug: "reference/transport/eip1193" },
              { label: "fallback, weighted, custom", slug: "reference/transport/fallback" },
              { label: "Retries, Timeout", slug: "reference/transport/retries" },
              { label: "wrap", slug: "reference/transport/wrap" },
              { label: "wrapSubscriptions", slug: "reference/transport/wrap-subscriptions" },
              { label: "measured", slug: "reference/transport/measured" },
              {
                label: "measuredSubscriptions",
                slug: "reference/transport/measured-subscriptions",
              },
              { label: "fromLayer", slug: "reference/transport/from-layer" },
              { label: "subscriptionsOver", slug: "reference/transport/subscriptions-over" },
              { label: "Eip1193 events", slug: "reference/eip1193" },
              { label: "Eip1193.make", slug: "reference/eip1193/make" },
            ],
          },
          { label: "Define a chain", badge: "Chain", slug: "reference/chain" },
          { label: "List of chains", badge: "chains", slug: "reference/chains" },
          {
            label: "ENS names",
            badge: "Ens",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/ens" },
              { label: "layer", slug: "reference/ens/layer" },
              { label: "address", slug: "reference/ens/address" },
              { label: "name", slug: "reference/ens/name" },
              { label: "text", slug: "reference/ens/text" },
              { label: "avatar", slug: "reference/ens/avatar" },
              { label: "records", slug: "reference/ens/records" },
              { label: "resolver", slug: "reference/ens/resolver" },
              { label: "normalize, namehash", slug: "reference/ens/normalize" },
            ],
          },
          // An entry point of its own, with several modules: each row is one, with its badge.
          {
            label: "OP Stack",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/op-stack" },
              { label: "Deposits", badge: "Deposit", slug: "reference/op-stack/deposit" },
              { label: "Withdrawals", badge: "Withdrawal", slug: "reference/op-stack/withdrawal" },
              { label: "Withdrawal.status", slug: "reference/op-stack/withdrawal/status" },
              { label: "Withdrawal.prove", slug: "reference/op-stack/withdrawal/prove" },
              { label: "Transaction costs", badge: "Fee", slug: "reference/op-stack/fee" },
              {
                label: "The portal",
                badge: "OptimismPortal",
                slug: "reference/op-stack/optimism-portal",
              },
              {
                label: "The fee oracle",
                badge: "GasPriceOracle",
                slug: "reference/op-stack/gas-price-oracle",
              },
              {
                label: "A bridged token",
                badge: "MintableErc20",
                slug: "reference/op-stack/mintable-erc20",
              },
            ],
          },
        ],
      },
      {
        label: "Values and errors",
        items: [
          {
            label: "Values",
            collapsed: true,
            items: [
              { label: "Amount", slug: "reference/primitives/amount" },
              { label: "Address", slug: "reference/primitives/address" },
              { label: "Hex", slug: "reference/primitives/hex" },
              { label: "Hash", slug: "reference/primitives/hash" },
              { label: "Quantity", slug: "reference/primitives/quantity" },
            ],
          },
          {
            label: "Error types",
            collapsed: true,
            items: [
              { label: "Overview", slug: "reference/errors" },
              { label: "RpcError", slug: "reference/errors/rpc-error" },
              { label: "TransportError", slug: "reference/errors/transport-error" },
              { label: "CodecError", slug: "reference/errors/codec-error" },
              { label: "AbiError", slug: "reference/errors/abi-error" },
            ],
          },
        ],
      },
      {
        label: "Testing",
        collapsed: true,
        items: [
          { label: "Overview", slug: "reference/testing" },
          { label: "AnvilNode", slug: "reference/testing/anvil-node" },
          { label: "AnvilNode.reorg", slug: "reference/testing/reorg" },
          { label: "AnvilNode.placeMulticall3", slug: "reference/testing/place-multicall3" },
          { label: "AnvilNode.placeDelegate", slug: "reference/testing/place-delegate" },
          { label: "MockProvider", slug: "reference/testing/mock-provider" },
          { label: "TestWallet", slug: "reference/testing/test-wallet" },
          { label: "TestWallet.profiles", slug: "reference/testing/profiles" },
          { label: "TestSafe", slug: "reference/testing/test-safe" },
          { label: "TestSigner", slug: "reference/testing/test-signer" },
          { label: "TestCoinbase", slug: "reference/testing/test-coinbase" },
          { label: "TestBundler", slug: "reference/testing/test-bundler" },
          { label: "TestPasskey", slug: "reference/testing/test-passkey" },
        ],
      },
      // `@ethect/core/experimental`: what follows a text that is not final, under its own
      // name.
      {
        label: "Experimental",
        collapsed: true,
        items: [
          {
            label: "Signers with frames",
            badge: "FrameSigner",
            slug: "reference/experimental/frame-signer",
          },
          {
            label: "Frame transactions",
            badge: "FrameTx",
            slug: "reference/experimental/frame-tx",
          },
          { label: "Frames", badge: "Frame", slug: "reference/experimental/frame" },
          { label: "Provers", badge: "Prover", slug: "reference/experimental/prover" },
        ],
      },
    ],
  },
  // The layer underneath, `@ethect/core/rpc`, and only it. Every page of it is under `/rpc/`.
  {
    title: "JSON-RPC",
    note: "@ethect/core/rpc",
    groups: [
      {
        label: "Using the layer",
        collapsed: true,
        items: [
          { label: "Overview", slug: "rpc" },
          { label: "Calling methods", slug: "rpc/guides/calling-methods" },
          { label: "Batching", slug: "rpc/guides/batching" },
          { label: "Subscriptions", slug: "rpc/guides/subscriptions" },
          { label: "Custom methods", slug: "rpc/guides/custom-methods" },
          { label: "Values on the wire", slug: "rpc/guides/values" },
        ],
      },
      {
        label: "Namespaces",
        collapsed: true,
        items: [
          {
            label: "Eth",
            collapsed: true,
            items: [
              { label: "Overview", slug: "rpc/eth" },
              {
                label: "Node",
                items: [
                  { label: "chainId", slug: "rpc/eth/chain-id" },
                  { label: "blockNumber", slug: "rpc/eth/block-number" },
                  { label: "syncing", slug: "rpc/eth/syncing" },
                  { label: "accounts", slug: "rpc/eth/accounts" },
                  { label: "Node information", slug: "rpc/eth/node" },
                ],
              },
              {
                label: "Blocks",
                items: [
                  { label: "getBlockByNumber", slug: "rpc/eth/get-block-by-number" },
                  { label: "getBlockByHash", slug: "rpc/eth/get-block-by-hash" },
                  { label: "getBlockReceipts", slug: "rpc/eth/get-block-receipts" },
                  { label: "Headers, counts & uncles", slug: "rpc/eth/block-details" },
                ],
              },
              {
                label: "Transactions",
                items: [
                  { label: "getTransactionByHash", slug: "rpc/eth/get-transaction-by-hash" },
                  { label: "getTransactionReceipt", slug: "rpc/eth/get-transaction-receipt" },
                  { label: "More lookups", slug: "rpc/eth/transaction-lookups" },
                ],
              },
              {
                label: "State",
                items: [
                  { label: "getBalance", slug: "rpc/eth/get-balance" },
                  { label: "getTransactionCount", slug: "rpc/eth/get-transaction-count" },
                  { label: "getCode", slug: "rpc/eth/get-code" },
                  { label: "getStorageAt", slug: "rpc/eth/get-storage-at" },
                  { label: "getStorageValues", slug: "rpc/eth/get-storage-values" },
                  { label: "getProof", slug: "rpc/eth/get-proof" },
                  { label: "getAccount", slug: "rpc/eth/get-account" },
                ],
              },
              {
                label: "Execution",
                items: [
                  { label: "call", slug: "rpc/eth/call" },
                  { label: "estimateGas", slug: "rpc/eth/estimate-gas" },
                  { label: "createAccessList", slug: "rpc/eth/create-access-list" },
                  { label: "simulateV1", slug: "rpc/eth/simulate-v1" },
                ],
              },
              {
                label: "Fees",
                items: [
                  { label: "feeHistory", slug: "rpc/eth/fee-history" },
                  { label: "Gas prices", slug: "rpc/eth/fees" },
                ],
              },
              {
                label: "Logs & filters",
                items: [
                  { label: "getLogs", slug: "rpc/eth/get-logs" },
                  { label: "Filters", slug: "rpc/eth/filters" },
                ],
              },
              {
                label: "Sending & signing",
                items: [
                  { label: "sendTransaction", slug: "rpc/eth/send-transaction" },
                  { label: "sendTransactionSync", slug: "rpc/eth/send-transaction-sync" },
                  { label: "sendRawTransaction", slug: "rpc/eth/send-raw-transaction" },
                  { label: "sendRawTransactionSync", slug: "rpc/eth/send-raw-transaction-sync" },
                  { label: "fillTransaction", slug: "rpc/eth/fill-transaction" },
                  { label: "signTransaction", slug: "rpc/eth/sign-transaction" },
                  { label: "sign", slug: "rpc/eth/sign" },
                  { label: "signTypedDataV4", slug: "rpc/eth/sign-typed-data-v4" },
                ],
              },
              {
                label: "Subscriptions",
                items: [
                  { label: "Overview", slug: "rpc/eth/subscribe" },
                  { label: "newHeads", slug: "rpc/eth/subscribe/new-heads" },
                  { label: "logs", slug: "rpc/eth/subscribe/logs" },
                  {
                    label: "newPendingTransactions",
                    slug: "rpc/eth/subscribe/new-pending-transactions",
                  },
                  { label: "transactionReceipts", slug: "rpc/eth/subscribe/transaction-receipts" },
                  { label: "syncing", slug: "rpc/eth/subscribe/syncing" },
                ],
              },
            ],
          },
          {
            label: "Wallet",
            collapsed: true,
            items: [
              { label: "Overview", slug: "rpc/wallet" },
              {
                label: "Accounts",
                items: [
                  { label: "requestAccounts", slug: "rpc/wallet/request-accounts" },
                  { label: "Connect and disconnect", slug: "rpc/wallet/connections" },
                  { label: "Permissions", slug: "rpc/wallet/permissions" },
                ],
              },
              {
                label: "Chains & assets",
                items: [
                  { label: "switchEthereumChain", slug: "rpc/wallet/switch-ethereum-chain" },
                  { label: "addEthereumChain", slug: "rpc/wallet/add-ethereum-chain" },
                  { label: "watchAsset", slug: "rpc/wallet/watch-asset" },
                  { label: "getAssets", slug: "rpc/wallet/get-assets" },
                ],
              },
              {
                label: "Signing & sending",
                items: [
                  { label: "personalSign", slug: "rpc/wallet/personal-sign" },
                  { label: "walletSendTransaction", slug: "rpc/wallet/wallet-send-transaction" },
                ],
              },
              {
                label: "Call batches",
                items: [
                  { label: "sendCalls", slug: "rpc/wallet/send-calls" },
                  { label: "Call status", slug: "rpc/wallet/calls-status" },
                  { label: "getCapabilities", slug: "rpc/wallet/get-capabilities" },
                ],
              },
            ],
          },
          {
            label: "Anvil",
            collapsed: true,
            items: [
              { label: "Overview", slug: "rpc/anvil" },
              { label: "Accounts", slug: "rpc/anvil/accounts" },
              { label: "State", slug: "rpc/anvil/state" },
              { label: "Chain id and fees", slug: "rpc/anvil/chain" },
              { label: "Mining", slug: "rpc/anvil/mining" },
              { label: "Pool", slug: "rpc/anvil/pool" },
              { label: "Time", slug: "rpc/anvil/time" },
              { label: "History", slug: "rpc/anvil/history" },
              { label: "reorg", slug: "rpc/anvil/reorg" },
              { label: "Node", slug: "rpc/anvil/node" },
              { label: "Fork", slug: "rpc/anvil/fork" },
              { label: "Blobs", slug: "rpc/anvil/blobs" },
            ],
          },
          {
            label: "Debug",
            collapsed: true,
            items: [
              { label: "Overview", slug: "rpc/debug" },
              { label: "Raw data", slug: "rpc/debug/raw" },
              { label: "traceTransaction", slug: "rpc/debug/trace-transaction" },
              { label: "traceCall", slug: "rpc/debug/trace-call" },
              { label: "Tracing blocks", slug: "rpc/debug/trace-block" },
              { label: "Tracers", slug: "rpc/debug/tracers" },
            ],
          },
          {
            label: "More namespaces",
            collapsed: true,
            items: [
              { label: "Evm", slug: "rpc/evm" },
              { label: "Txpool", slug: "rpc/txpool" },
              { label: "Net", slug: "rpc/net" },
              { label: "Web3", slug: "rpc/web3" },
              { label: "BundlerRpc", slug: "rpc/bundlerrpc" },
              { label: "PaymasterRpc", slug: "rpc/paymasterrpc" },
            ],
          },
        ],
      },
      {
        label: "Definitions",
        collapsed: true,
        items: [
          {
            label: "Method",
            collapsed: true,
            items: [
              { label: "Overview", slug: "rpc/method" },
              { label: "make", slug: "rpc/method/make" },
              { label: "makeByName", slug: "rpc/method/make-by-name" },
              { label: "overload", slug: "rpc/method/overload" },
            ],
          },
          {
            label: "Subscription",
            collapsed: true,
            items: [
              { label: "Overview", slug: "rpc/subscription" },
              { label: "make", slug: "rpc/subscription/make" },
              { label: "overload", slug: "rpc/subscription/overload" },
            ],
          },
        ],
      },
      {
        label: "Wire types",
        collapsed: true,
        items: [
          { label: "Overview", slug: "rpc/types" },
          {
            label: "Chain",
            items: [
              { label: "Block", slug: "rpc/types/block" },
              { label: "BlockId", slug: "rpc/types/block-id" },
              { label: "Transaction", slug: "rpc/types/transaction" },
              { label: "TransactionRequest", slug: "rpc/types/transaction-request" },
              { label: "Receipt", slug: "rpc/types/receipt" },
              { label: "Log", slug: "rpc/types/log" },
              { label: "Filter", slug: "rpc/types/filter" },
              { label: "FeeHistory", slug: "rpc/types/fee-history" },
              { label: "AccessList", slug: "rpc/types/access-list" },
              { label: "Authorization", slug: "rpc/types/authorization" },
              { label: "Withdrawal", slug: "rpc/types/withdrawal" },
              { label: "Proof", slug: "rpc/types/proof" },
              { label: "Account", slug: "rpc/types/account" },
              { label: "SyncStatus", slug: "rpc/types/sync-status" },
              { label: "ChainConfig", slug: "rpc/types/chain-config" },
              { label: "Capabilities", slug: "rpc/types/capabilities" },
              { label: "BlockAccessList", slug: "rpc/types/block-access-list" },
            ],
          },
          {
            label: "Execution",
            items: [
              { label: "StateOverride", slug: "rpc/types/state-override" },
              { label: "BlockOverride", slug: "rpc/types/block-override" },
              { label: "Simulate", slug: "rpc/types/simulate" },
            ],
          },
          {
            label: "Tracing",
            items: [
              { label: "Trace", slug: "rpc/types/trace" },
              { label: "StructLog", slug: "rpc/types/struct-log" },
              { label: "CallFrame", slug: "rpc/types/call-frame" },
              { label: "Prestate", slug: "rpc/types/prestate" },
            ],
          },
          {
            label: "Test node",
            items: [
              { label: "MineOptions", slug: "rpc/types/mine-options" },
              { label: "MinedBlock", slug: "rpc/types/mined-block" },
              { label: "NodeInfo", slug: "rpc/types/node-info" },
              { label: "NodeMetadata", slug: "rpc/types/node-metadata" },
              { label: "TransactionPool", slug: "rpc/types/transaction-pool" },
            ],
          },
          {
            label: "Wallet",
            items: [
              { label: "WalletChain", slug: "rpc/types/wallet-chain" },
              { label: "WatchAsset", slug: "rpc/types/watch-asset" },
              { label: "Permission", slug: "rpc/types/permission" },
              { label: "PermissionGrant", slug: "rpc/types/permission-grant" },
              { label: "Calls", slug: "rpc/types/calls" },
              { label: "CallsStatus", slug: "rpc/types/calls-status" },
              { label: "WalletCapabilities", slug: "rpc/types/wallet-capabilities" },
              { label: "WalletAsset", slug: "rpc/types/wallet-asset" },
              { label: "SubAccount", slug: "rpc/types/sub-account" },
            ],
          },
          {
            label: "Smart accounts",
            items: [
              { label: "UserOperation", slug: "rpc/types/user-operation" },
              { label: "PaymasterData", slug: "rpc/types/paymaster-data" },
            ],
          },
        ],
      },
    ],
  },
];

/**
 * The whole tree, as Starlight takes it: the groups of every part, in order.
 *
 * @type {Sidebar}
 */
export const sidebar = parts.flatMap((part) => part.groups);
