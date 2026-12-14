import type { Trace } from "./trace.ts";

export const network = {
  "reference/block": {
    question: "How do watchers share the latest block and follow the next one?",
    paths: [
      {
        label: "HTTP polling",
        names: ["Start", "Poll", "Replay", "Share", "Stop"],
        steps: [
          ["Program", "Start one poller for the first watcher on this transport.", "Start poller"],
          [
            "Node",
            'Return the latest block with `eth_getBlockByNumber("latest", false)`.',
            "eth_getBlockByNumber",
          ],
          [
            "Program",
            "Give each new watcher the last head without another request.",
            "Replay latest head",
          ],
          [
            "Transport",
            "Poll at the chosen interval and share new heads with every watcher.",
            "Share new heads",
          ],
          ["Program", "Stop the poller when the last watcher leaves.", "Stop poller"],
        ],
      },
      {
        label: "Subscription",
        names: ["Listen", "ID", "Head", "Dedupe", "Close"],
        steps: [
          [
            "Transport",
            'Open one `eth_subscribe("newHeads")` for all watchers.',
            "Subscribe: newHeads",
          ],
          ["Node", "Acknowledge the subscription before the first read.", "Subscription ID"],
          [
            "Program",
            "Read the latest block, then process the queued headers in order.",
            "Read latest head",
          ],
          ["Program", "Skip any head already seen and share each new one.", "Skip duplicates"],
          ["Transport", "Send `eth_unsubscribe` when the last watcher stops.", "eth_unsubscribe"],
        ],
      },
      {
        label: "Missed blocks",
        names: ["Gap", "Backfill", "Emit"],
        steps: [
          ["Node", "Report a head three blocks ahead of the last one.", "Head + 3"],
          ["Transport", "Fetch the two intervening blocks by number together.", "Fetch two blocks"],
          [
            "Program",
            "Check the parent hashes and emit all three heads in order.",
            "Emit three heads",
          ],
        ],
      },
    ],
  },
  "reference/ens/address": {
    question: "Which address record does the resolver read?",
    paths: [
      {
        label: "Ethereum",
        names: ["Parse", "Encode", "Resolve", "Decode"],
        steps: [
          [
            "Program",
            "Normalise `Vitalik.ETH` to `vitalik.eth` before hashing it.",
            "Normalise vitalik.eth",
          ],
          [
            "Program",
            "Encode the DNS name and `addr(node)` for `resolveWithGateways`.",
            "DNS + addr(node)",
          ],
          [
            "Node",
            "Run the Universal Resolver with one `eth_call` at `latest`.",
            "resolveWithGateways",
          ],
          [
            "Program",
            "Decode the nonzero address and return it in lowercase as `Option.some`.",
            "Option.some(address)",
          ],
        ],
      },
      {
        label: "Base record",
        names: ["Coin", "Encode", "Lookup", "Decode"],
        steps: [
          [
            "Program",
            "Turn Base’s `chainId: 8453` into coin type `0x80002105`.",
            "8453 → 0x80002105",
          ],
          [
            "Program",
            "Encode `addr(node, coinType)` for `jesse.base.eth`.",
            "addr(node, coinType)",
          ],
          [
            "Node",
            "Look up that record on the ENS layer’s chain, still mainnet.",
            "Mainnet lookup",
          ],
          [
            "Program",
            "Decode the address or return `Option.none` for an empty record.",
            "Decode address",
          ],
        ],
      },
      {
        label: "Invalid name",
        names: ["Input", "Check", "Reject"],
        steps: [
          ["Program", "Try to normalise `vitalik .eth`.", "vitalik .eth"],
          ["Program", "Reject the space at the end of the first label.", "Disallowed space"],
          [
            "Program",
            "Fail with `EnsError` reason `InvalidName` before any request.",
            "InvalidName",
          ],
        ],
      },
    ],
  },
  "reference/ens/avatar": {
    question: "When does an avatar need more than a text lookup?",
    paths: [
      {
        label: "Image URL",
        names: ["Read", "URL", "Return"],
        steps: [
          ["Program", 'Start with `Ens.text("ens.eth", "avatar")`.', "Read avatar"],
          ["Node", "Return the HTTPS image URL in the resolver’s answer.", "HTTPS image URL"],
          [
            "Program",
            "Return the URL as `Option.some` without fetching the image.",
            "Option.some(url)",
          ],
        ],
      },
      {
        label: "ERC-721",
        names: ["Token", "Chain", "URI", "Metadata", "Image"],
        steps: [
          [
            "Node",
            "Return an `avatar` record naming ERC-721 token `42` on Ethereum.",
            "ERC-721 #42",
          ],
          ["Program", "Check that the ENS transport is on chain `1`.", "Check chain 1"],
          [
            "Node",
            "Run `tokenURI(42)` on the token contract and return a metadata URL.",
            "tokenURI(42)",
          ],
          ["Service", "Serve the token’s JSON metadata over HTTPS.", "Metadata JSON"],
          [
            "Program",
            "Turn the metadata’s `image` into a URL, without checking ownership.",
            "Image URL",
          ],
        ],
      },
      {
        label: "Wrong chain",
        names: ["Token", "Chain", "Skip"],
        steps: [
          ["Node", "Return an `avatar` record naming a token on another chain.", "Foreign token"],
          [
            "Program",
            "Compare the record’s chain ID with the ENS transport’s ID.",
            "Chain ID mismatch",
          ],
          [
            "Program",
            "Return `Option.none` without reading the token or its metadata.",
            "Option.none",
          ],
        ],
      },
    ],
  },
  "reference/ens/layer": {
    question: "Where does an ENS lookup go when the app reads another chain?",
    paths: [
      {
        label: "Mainnet names",
        names: ["Setup", "Base", "Mainnet", "Return"],
        steps: [
          [
            "Program",
            "Give `Ens.layer()` its own mainnet transport and `HttpClient`.",
            "Mainnet ENS layer",
          ],
          ["Transport", "Route the app’s `Eth.getBalance` to Base.", "Base: eth_getBalance"],
          [
            "Transport",
            "Send the `eth_call` for `Ens.name(user)` to mainnet’s resolver.",
            "Mainnet: eth_call",
          ],
          [
            "Program",
            "Return the Base balance alongside the mainnet name lookup result.",
            "{ balance, name }",
          ],
        ],
      },
      {
        label: "Offchain record",
        names: ["Lookup", "Sender", "Gateway", "Callback", "Decode"],
        steps: [
          ["Node", "Revert the resolver’s `eth_call` with `OffchainLookup`.", "OffchainLookup"],
          [
            "Program",
            "Check the sender against the contract called, then ask its gateway.",
            "Verify sender",
          ],
          [
            "Service",
            "Return the gateway’s answer to the layer’s `HttpClient`.",
            "Gateway response",
          ],
          [
            "Transport",
            "Call the same resolver again with the answer and `extraData`.",
            "Resolver callback",
          ],
          [
            "Program",
            "Decode the resolver’s result, not the gateway response, as the record.",
            "Decode record",
          ],
        ],
      },
    ],
  },
  "reference/ens/name": {
    question: "How is a primary name checked against the account that claims it?",
    paths: [
      {
        label: "Verified name",
        names: ["Reverse", "Resolve", "Check", "Name"],
        steps: [
          [
            "Program",
            "Encode `reverseWithGateways` for `USER` and Ethereum coin type `60`.",
            "reverseWithGateways",
          ],
          [
            "Node",
            "Read the name and resolve it back to `USER` in one `eth_call`.",
            "Resolve to USER",
          ],
          ["Program", "Check that `vitalik.eth` is already normalised.", "Check normalisation"],
          ["Program", 'Return `Option.some("vitalik.eth")`.', "vitalik.eth"],
        ],
      },
      {
        label: "Address mismatch",
        names: ["Reverse", "Mismatch", "Address"],
        steps: [
          ["Node", "Read the name claimed by the account’s reverse record.", "Reverse record"],
          [
            "Node",
            "Find a different address and revert with `ReverseAddressMismatch`.",
            "ReverseAddressMismatch",
          ],
          [
            "Program",
            "Treat the mismatch as `Option.none` and show the address instead.",
            "Show address",
          ],
        ],
      },
      {
        label: "Mixed case",
        names: ["Record", "Compare", "Skip"],
        steps: [
          ["Node", "Return `Vitalik.eth` after the address check passes.", "Vitalik.eth"],
          [
            "Program",
            "Compare the returned name with its normal form, `vitalik.eth`.",
            "Compare spellings",
          ],
          [
            "Program",
            "Return `Option.none` rather than substitute a different spelling.",
            "Option.none",
          ],
        ],
      },
    ],
  },
  "reference/ens/text": {
    question: "What changes between a single text record and a whole profile?",
    paths: [
      {
        label: "One record",
        names: ["Key", "Read", "Text"],
        steps: [
          [
            "Program",
            'Normalise `vitalik.eth` but leave the key `"url"` unchanged.',
            "Preserve key: url",
          ],
          ["Node", 'Run `text(node, "url")` through the Universal Resolver.', 'text(node, "url")'],
          [
            "Program",
            "Return the nonempty text as written, without validating it as a URL.",
            "Raw record text",
          ],
        ],
      },
      {
        label: "Four records",
        names: ["Keys", "Group", "Resolve", "Profile"],
        steps: [
          [
            "Program",
            "Read `description`, `url`, `com.twitter` and `com.github` together.",
            "Four text keys",
          ],
          [
            "Transport",
            "Send the four compatible resolver calls to Multicall3 in one `eth_call`.",
            "Multicall3.aggregate3",
          ],
          ["Node", "Return one result per record, in call order.", "Four results"],
          [
            "Program",
            "Keep each answer under its key, with `Option.none` for empty records.",
            "Profile by key",
          ],
        ],
      },
    ],
  },
  "reference/ev": {
    question: "Where do the logs for a Transfer event come from?",
    paths: [
      {
        label: "Receipt logs",
        names: ["Logs", "Topic", "Fields", "Decode"],
        steps: [
          ["Program", "Pass `receipt.logs` directly to `Ev.decode`.", "receipt.logs"],
          ["Program", "Match `Transfer.topic` and the two indexed fields.", "Transfer.topic"],
          [
            "Program",
            "Read `from` and `to` from the topics and `value` from the data.",
            "from · to · value",
          ],
          [
            "Program",
            "Return `Transfer` instances in log order, each with its `log`.",
            "Transfer[]",
          ],
        ],
      },
      {
        label: "Past blocks",
        names: ["Filter", "Fetch", "Decode"],
        steps: [
          [
            "Program",
            "Build the `Ev.logs` filter from `Transfer` and the block range.",
            "Build log filter",
          ],
          ["Node", "Return matching logs for `eth_getLogs`.", "eth_getLogs"],
          ["Program", "Decode the logs locally into one array of transfers.", "Decode transfers"],
        ],
      },
      {
        label: "Live subscription",
        names: ["Watch", "Listen", "Push", "Decode"],
        steps: [
          [
            "Program",
            "Start `Ev.watch(Transfer)` at the block after the latest.",
            "Ev.watch(Transfer)",
          ],
          [
            "Transport",
            "Subscribe to matching logs before checking for missed ones.",
            'eth_subscribe("logs")',
          ],
          ["Node", "Push new logs as transfers are mined.", "Push transfer log"],
          ["Program", "Decode each new transfer and emit it on the stream.", "Emit Transfer"],
        ],
      },
    ],
  },
  "reference/ev/logs": {
    question: "How does one range of USDC transfers become one array?",
    paths: [
      {
        label: "Full range",
        names: ["Filter", "Fetch", "Decode"],
        steps: [
          ["Program", "Filter by the USDC address and `Transfer.topic`.", "USDC + Transfer.topic"],
          [
            "Node",
            "Answer `eth_getLogs` for blocks 19,000,000 through 19,000,099 inclusive.",
            "100 blocks",
          ],
          [
            "Program",
            "Decode the matching logs into transfers in chain order.",
            "Ordered transfers",
          ],
        ],
      },
      {
        label: "Range refused",
        names: ["Refusal", "Split", "First", "Second", "Merge"],
        steps: [
          [
            "Node",
            "Refuse the 100-block `eth_getLogs` request without giving a limit.",
            "Range refused",
          ],
          ["Program", "Halve the range and ask for the first 50 blocks.", "100 → 50"],
          ["Node", "Return matching logs from the first 50 blocks.", "First 50 blocks"],
          [
            "Transport",
            "Fetch the remaining 50 blocks with a second, nonoverlapping range.",
            "Next 50 blocks",
          ],
          ["Program", "Join the logs in order and decode them as one array.", "Merge log ranges"],
        ],
      },
      {
        label: "One block fails",
        names: ["Range", "Refusal", "Error"],
        steps: [
          ["Program", "Narrow a refused range until only one block remains.", "One block left"],
          ["Node", "Refuse `eth_getLogs` even for that block.", "eth_getLogs refused"],
          [
            "Program",
            "Fail with the node’s `RpcError` rather than return a partial array.",
            "RpcError",
          ],
        ],
      },
    ],
  },
  "reference/ev/pages": {
    question: "Which blocks does the next page cover?",
    paths: [
      {
        label: "Backfill",
        names: ["Cursor", "Depth", "Fetch", "Emit", "Advance"],
        steps: [
          ["Program", "Start the USDC transfer cursor at block 19,000,000.", "Cursor: 19,000,000"],
          ["Program", "Set the last eligible block to `head.number - 12n`.", "head.number - 12n"],
          [
            "Node",
            "Return the range’s logs and, if requested, its last block’s hash.",
            "Logs + hash",
          ],
          [
            "Program",
            "Emit the range, hash and decoded transfers even if none matched.",
            "Emit page",
          ],
          ["Program", "Resume at `page.toBlock + 1n`.", "page.toBlock + 1n"],
        ],
      },
      {
        label: "One new block",
        names: ["Depth", "Hash", "Filter", "Emit"],
        steps: [
          ["Chain", "Add the twelfth block after the one at the cursor.", "12 confirmations"],
          [
            "Program",
            "Find the newly eligible block’s hash in the heads from `Block.watch`.",
            "Find block hash",
          ],
          ["Node", "Answer `eth_getLogs` for that `blockHash` alone.", "Filter by blockHash"],
          [
            "Program",
            "Emit a page with `fromBlock` equal to `toBlock` and advance by one.",
            "Single-block page",
          ],
        ],
      },
      {
        label: "Reorg",
        names: ["Reorg", "Rewind", "Fetch", "Replace"],
        steps: [
          ["Chain", "Replace a recent block that an earlier page covered.", "Block replaced"],
          [
            "Program",
            "Move the cursor back to the first replaced block in the tracked range.",
            "Rewind cursor",
          ],
          [
            "Node",
            "Return logs for the replacement blocks once they are deep enough.",
            "Replacement logs",
          ],
          [
            "Program",
            "Replace saved events from the new page’s `fromBlock` onward.",
            "Replace saved events",
          ],
        ],
      },
    ],
  },
  "reference/ev/source": {
    question: "How does the transport deliver live logs without leaving a gap?",
    paths: [
      {
        label: "Subscription",
        names: ["Listen", "Backfill", "Deliver", "Reopen"],
        steps: [
          [
            "Node",
            'Accept `eth_subscribe("logs")` with the address and topics.',
            'eth_subscribe("logs")',
          ],
          [
            "Transport",
            "Read the head and fetch missed logs while new pushes wait.",
            "Fetch missed logs",
          ],
          [
            "Program",
            "Deliver the backfill first, then the pushes, skipping duplicate logs.",
            "Backfill → live",
          ],
          [
            "Transport",
            "On reconnect, resubscribe before checking for lost or missed logs.",
            "Resubscribe",
          ],
        ],
      },
      {
        label: "Node filter",
        names: ["Filter", "Buffer", "Poll", "Dedupe", "Close"],
        steps: [
          [
            "Transport",
            "Without push support, install a log filter with `eth_newFilter`.",
            "eth_newFilter",
          ],
          [
            "Node",
            "Keep matching logs while the program reads the past with `eth_getLogs`.",
            "Buffer matching logs",
          ],
          [
            "Transport",
            "Ask for `eth_getFilterChanges` on each new head by default.",
            "eth_getFilterChanges",
          ],
          [
            "Program",
            "Discard overlaps with the backfill by block hash and log index.",
            "Drop duplicates",
          ],
          ["Transport", "Send `eth_uninstallFilter` when the stream ends.", "eth_uninstallFilter"],
        ],
      },
      {
        label: "Block polling",
        names: ["Refusal", "Poll", "Filter", "Removal"],
        steps: [
          ["Node", "Report that `eth_newFilter` is unsupported.", "Filters unsupported"],
          ["Program", "Switch to `Ev.polling` and follow heads from `Block.watch`.", "Ev.polling"],
          [
            "Transport",
            "Read past logs by range, then use `eth_getLogs` by hash for each head.",
            "Range → blockHash",
          ],
          [
            "Program",
            "On a short reorg, emit lost logs as `removed` before their replacements.",
            "removed: true",
          ],
        ],
      },
    ],
  },
  "reference/ev/watch": {
    question: "When does the first event reach the stream?",
    paths: [
      {
        label: "Live only",
        names: ["Filter", "Start", "Install", "Poll", "Emit"],
        steps: [
          [
            "Program",
            "Encode the USDC address and `Transfer` topic for `Ev.watch`.",
            "USDC transfer filter",
          ],
          ["Node", "Return the latest block so the watch can start at the next one.", "Latest + 1"],
          [
            "Transport",
            "On HTTP with filters, run `eth_newFilter` and read any missed logs.",
            "eth_newFilter",
          ],
          ["Transport", "Read `eth_getFilterChanges` on each new head.", "eth_getFilterChanges"],
          [
            "Program",
            "Decode and emit new transfers without waiting for confirmations.",
            "Emit Transfer",
          ],
        ],
      },
      {
        label: "Past first",
        names: ["Owner", "Listen", "Backfill", "Deliver"],
        steps: [
          [
            "Program",
            "Filter `Deposit` by `owner: user` starting at block 19,000,000.",
            "Deposit: owner",
          ],
          ["Node", "Accept the log subscription before the historical read.", "Subscribe first"],
          [
            "Transport",
            "Read deposits from `fromBlock` through the head with `eth_getLogs`.",
            "Backfill deposits",
          ],
          [
            "Program",
            "Emit past deposits before live ones, skipping logs seen in both.",
            "Past → live",
          ],
        ],
      },
      {
        label: "Five confirmations",
        names: ["Pages", "Depth", "Fetch", "Emit"],
        steps: [
          ["Program", "Use `Ev.pages` instead of `Ev.Source` for `confirmations: 5`.", "Ev.pages"],
          ["Chain", "Add five blocks after the block containing a deposit.", "5 confirmations"],
          ["Node", "Return logs for the block that is now deep enough.", "Confirmed logs"],
          ["Program", "Emit the page’s decoded deposits one at a time.", "Emit each Deposit"],
        ],
      },
    ],
  },
  "reference/fn": {
    question: "When does calling balanceOf actually send a request?",
    paths: [
      {
        label: "Read a balance",
        names: ["Define", "Describe", "Encode", "Call", "Decode"],
        steps: [
          [
            "Program",
            "Define `balanceOf(address)` with `Fn.view` and a `uint256` result.",
            "balanceOf(address)",
          ],
          [
            "Program",
            "Keep `balanceOf(USER)` as plain `{ fn: balanceOf, args: [USER] }`.",
            "balanceOf(USER)",
          ],
          [
            "Program",
            "Run `Call.read` to encode `0x70a08231` followed by the padded address.",
            "0x70a08231 + USER",
          ],
          ["Node", "Execute `eth_call` against `USDC` at `latest`.", "eth_call: USDC"],
          ["Program", "Decode the returned word as a `bigint` balance.", "balance: bigint"],
        ],
      },
      {
        label: "Empty reply",
        names: ["Target", "Empty", "Error"],
        steps: [
          [
            "Program",
            "Use the same `balanceOf(USER)` data at an address without a contract.",
            "No contract",
          ],
          ["Node", "Return `0x` from `eth_call`.", "Empty bytes: 0x"],
          [
            "Program",
            "Fail with `AbiError` because an empty reply is not a `uint256` zero.",
            "AbiError",
          ],
        ],
      },
    ],
  },
  "reference/standards/erc1155": {
    question: "How do several token IDs fit in one read or one transfer?",
    paths: [
      {
        label: "Read balances",
        names: ["Owner", "Group", "Call", "Decode"],
        steps: [
          [
            "Program",
            "Repeat `me` once per entry in `ids` to make the owners array.",
            "Repeat owner",
          ],
          [
            "Program",
            "Encode both arrays after the `balanceOfBatch` selector `0x4e1273f4`.",
            "balanceOfBatch",
          ],
          ["Node", "Run one `eth_call` on `ITEMS` for all owner and ID pairs.", "eth_call: ITEMS"],
          [
            "Program",
            "Decode one `bigint` per pair in the same order as `ids`.",
            "balances: bigint[]",
          ],
        ],
      },
      {
        label: "Transfer balances",
        names: ["Encode", "Send", "Execute", "Receipt"],
        steps: [
          [
            "Program",
            "Pass `ids` and their matching `balances` to `safeBatchTransferFrom`.",
            "safeBatchTransferFrom",
          ],
          [
            "Program",
            "Give `Tx.send` one call to `ITEMS` moving the tokens from `me` to `TO`.",
            "Tx.send → ITEMS",
          ],
          [
            "Signer",
            "Submit one transaction for the whole list of IDs and amounts.",
            "One batch transfer",
          ],
          [
            "Program",
            "Wait for that transaction’s receipt, not one receipt per ID.",
            "Single receipt",
          ],
        ],
      },
    ],
  },
  "reference/standards/erc20": {
    question: "Which parts of a token read or transfer reach the node?",
    paths: [
      {
        label: "Read USDC",
        names: ["Reads", "Group", "Batch", "Balance"],
        steps: [
          [
            "Program",
            "Build `symbol()`, `decimals()` and `balanceOf(me)` as data for `USDC`.",
            "Three USDC reads",
          ],
          [
            "Program",
            "Run `Call.all` to encode the three compatible reads for Multicall3.",
            "Call.all",
          ],
          [
            "Node",
            "Execute `aggregate3` in one `eth_call` against the same state.",
            "Multicall3.aggregate3",
          ],
          [
            "Program",
            "Return `symbol`, `decimals` and the raw `balance` without scaling it.",
            "Raw token balance",
          ],
        ],
      },
      {
        label: "Send half",
        names: ["Amount", "Sign", "Hash", "Event"],
        steps: [
          ["Program", "Encode `Erc20.transfer(TO, balance / 2n)` for `USDC`.", "balance / 2n"],
          [
            "Signer",
            "Prepare and sign the transfer locally with the configured key.",
            "Sign locally",
          ],
          [
            "Node",
            "Accept `eth_sendRawTransaction` and return a transaction hash.",
            "Transaction hash",
          ],
          [
            "Program",
            "Wait for the receipt, then decode `Erc20.Transfer` from its logs.",
            "Erc20.Transfer",
          ],
        ],
      },
      {
        label: "Extend locally",
        names: ["Parse", "Extend", "Record"],
        steps: [
          [
            "Program",
            "Parse the signatures of `nonces`, `permit` and the token’s error.",
            "Abi.parse",
          ],
          [
            "Program",
            "Combine those definitions with `Erc20` using `Contract.extend`.",
            "Contract.extend",
          ],
          [
            "Program",
            "Keep the new `Usdc` contract without changing `Erc20` or asking a node.",
            "Usdc definitions",
          ],
        ],
      },
    ],
  },
  "reference/standards/erc4626": {
    question: "How do approval and deposit turn USDC into vault shares?",
    paths: [
      {
        label: "Local key",
        names: ["Plan", "Approve", "Deposit", "Receipts", "Decode"],
        steps: [
          [
            "Program",
            "Prepare `approve(VAULT, balance)` followed by `deposit(balance, me)`.",
            "Approve → deposit",
          ],
          [
            "Signer",
            "Sign and broadcast the approval with `eth_sendRawTransaction`.",
            "Broadcast approval",
          ],
          [
            "Signer",
            "Sign and broadcast the deposit separately at the next nonce.",
            "Deposit: next nonce",
          ],
          ["Program", "Wait for both receipts before collecting their logs.", "Two receipts"],
          [
            "Program",
            "Decode `Erc20.Transfer` for both the assets moved and the shares minted.",
            "Assets + shares",
          ],
        ],
      },
      {
        label: "Atomic wallet",
        names: ["Check", "Submit", "Poll", "Receipts", "Shares"],
        steps: [
          [
            "Wallet",
            "Report support for atomic calls on this account and chain.",
            "Atomic support",
          ],
          [
            "Program",
            "Send approval and deposit together with `wallet_sendCalls`.",
            "wallet_sendCalls",
          ],
          [
            "Wallet",
            "Return a batch ID, then report inclusion via `wallet_getCallsStatus`.",
            "wallet_getCallsStatus",
          ],
          [
            "Node",
            "Return receipts for the transaction hashes reported by the wallet.",
            "Fetch receipts",
          ],
          [
            "Program",
            "Decode the transfer logs to see the shares minted to `me`.",
            "Shares minted",
          ],
        ],
      },
    ],
  },
  "reference/standards/erc721": {
    question: "How do the arguments select the NFT transfer to send?",
    paths: [
      {
        label: "Three arguments",
        names: ["Inputs", "Select", "Submit", "Receipt"],
        steps: [
          [
            "Program",
            "Pass `me`, `TO` and `tokenId` to `Erc721.safeTransferFrom`.",
            "me · TO · tokenId",
          ],
          [
            "Program",
            "Select the three-argument function locally, without a `bytes` field.",
            "Three-arg overload",
          ],
          ["Signer", "Submit the encoded call to `NFT` when `Tx.send` runs.", "Submit transfer"],
          [
            "Program",
            "Read `receipt.blockNumber` once the transfer is mined.",
            "receipt.blockNumber",
          ],
        ],
      },
      {
        label: "With data",
        names: ["Data", "Select", "Encode", "Send"],
        steps: [
          ["Program", "Pass `0x1234` as the fourth argument for token `1n`.", "data: 0x1234"],
          [
            "Program",
            "Select `safeTransferFrom(address,address,uint256,bytes)` locally.",
            "Four-arg overload",
          ],
          ["Program", "Encode the selector and all four arguments for `NFT`.", "Encode calldata"],
          [
            "Signer",
            "Submit one transfer with the extra data for the recipient.",
            "Transfer with data",
          ],
        ],
      },
      {
        label: "Read owner",
        names: ["Describe", "Call", "Owner"],
        steps: [
          [
            "Program",
            "Encode `ownerOf(1n)` as selector `0x6352211e` and the token ID.",
            "ownerOf(1n)",
          ],
          ["Node", "Run `eth_call` on `NFT` without signing a transaction.", "eth_call: NFT"],
          [
            "Program",
            "Decode the owner’s address without transferring the token.",
            "Owner address",
          ],
        ],
      },
    ],
  },
  "reference/testing/place-multicall3": {
    question: "How can a test put Multicall3 on Anvil without a deployment?",
    paths: [
      {
        label: "Place the code",
        names: ["Address", "Set", "Install", "Result"],
        steps: [
          [
            "Program",
            "Choose the usual Multicall3 address or the supplied `at` address.",
            "Multicall3 address",
          ],
          [
            "Transport",
            "Send `anvil_setCode` with the address and Multicall3 runtime bytes.",
            "anvil_setCode",
          ],
          [
            "Node",
            "Write the code directly without mining a block or consuming a nonce.",
            "Install bytecode",
          ],
          [
            "Program",
            "Return from `placeMulticall3` with no transaction to wait for.",
            "No deployment",
          ],
        ],
      },
      {
        label: "Read through it",
        names: ["Setup", "Group", "Read", "Decode"],
        steps: [
          [
            "Program",
            "Point the reader’s `multicall` option at the address just set.",
            "Set multicall",
          ],
          ["Program", "Group `symbol()` and `balanceOf(user)` with `Call.all`.", "Call.all"],
          [
            "Node",
            "Run both reads in one `eth_call` to Multicall3 without a state override.",
            "One eth_call",
          ],
          ["Program", "Decode the results under `symbol` and `balance`.", "symbol + balance"],
        ],
      },
    ],
  },
  "reference/testing/reorg": {
    question: "What happens to the payment when Anvil replaces its block?",
    paths: [
      {
        label: "Replace one block",
        names: ["Head", "Rollback", "Time", "Mine", "Check"],
        steps: [
          [
            "Program",
            "Read the latest block’s timestamp after the payment is mined.",
            "Head timestamp",
          ],
          ["Node", "Remove that block with `anvil_rollback(1)`.", "anvil_rollback(1)"],
          [
            "Node",
            "Set the next timestamp to one second after the old head’s timestamp.",
            "Timestamp + 1s",
          ],
          [
            "Node",
            "Mine one empty block at the same height with a different hash.",
            "anvil_mine(1)",
          ],
          [
            "Program",
            "Look up `receipt.transactionHash` again and get `null` for its receipt.",
            "Receipt: null",
          ],
        ],
      },
      {
        label: "Mine it again",
        names: ["Bytes", "Drop", "Resend", "Hash"],
        steps: [
          [
            "Program",
            "Before the reorg, save the bytes with `Eth.getRawTransactionByHash`.",
            "Save signed bytes",
          ],
          [
            "Node",
            "Replace the block without returning the payment to the pending pool.",
            "Payment dropped",
          ],
          [
            "Program",
            "Resubmit the saved bytes with `Eth.sendRawTransaction`.",
            "eth_sendRawTransaction",
          ],
          [
            "Node",
            "Return the same transaction hash and mine the payment in another block.",
            "Same transaction hash",
          ],
        ],
      },
    ],
  },
  "reference/testing/test-signer": {
    question: "How does TestSigner send a transaction without a private key?",
    paths: [
      {
        label: "One transfer",
        names: ["Sender", "Estimate", "Submit", "Receipt"],
        steps: [
          [
            "Signer",
            "Select the first configured account, `alice`, for the transfer to `bob`.",
            "Sender: alice",
          ],
          [
            "Node",
            "Estimate gas for the `1n` wei transfer since no limit was supplied.",
            "eth_estimateGas",
          ],
          [
            "Node",
            "Sign as the unlocked `alice` and return `eth_sendTransaction`’s hash.",
            "eth_sendTransaction",
          ],
          [
            "Program",
            "Wait for the receipt and check that `receipt.from` is `alice`.",
            "receipt.from: alice",
          ],
        ],
      },
      {
        label: "Estimate reverts",
        names: ["Estimate", "Reason", "Revert"],
        steps: [
          ["Node", "Report a revert during `eth_estimateGas`.", "Estimate reverts"],
          [
            "Signer",
            "Fail with `Signer.Estimate.Reverted` and keep the revert data.",
            "EstimateReverted",
          ],
          [
            "Program",
            "Catch `TxReverted` from `Tx.submit` before any transaction goes out.",
            "TxReverted",
          ],
        ],
      },
      {
        label: "Atomic batch",
        names: ["Pack", "Gas", "Install", "Submit", "Restore"],
        steps: [
          [
            "Signer",
            "With atomic support, pack the calls into a transaction to self.",
            "Pack self-call",
          ],
          [
            "Node",
            "Estimate gas with the batch code supplied as a state override.",
            "Gas with override",
          ],
          [
            "Signer",
            "Save the account’s code and install batch code with `anvil_setCode`.",
            "anvil_setCode",
          ],
          [
            "Signer",
            "Use the hash from `eth_sendTransaction` as the batch handle’s `id`.",
            "Hash → handle",
          ],
          [
            "Signer",
            "Restore the code once a status check finds no pending batch.",
            "Restore code",
          ],
        ],
      },
    ],
  },
  "reference/testing/test-wallet": {
    question: "Which wallet requests reach the test node?",
    paths: [
      {
        label: "Approved",
        names: ["Payment", "Approve", "Send", "Verify"],
        steps: [
          ["Program", "Ask `wallet.provider` to send `1n` wei to `bob`.", "1 wei → bob"],
          [
            "Wallet",
            "Select `alice` and accept the request under the default approval rule.",
            "Approve transfer",
          ],
          [
            "Node",
            "Handle `eth_sendTransaction` by signing and sending as `alice`.",
            "eth_sendTransaction",
          ],
          [
            "Program",
            "Use the returned hash to check that `alice` sent the transaction.",
            "Verify sender",
          ],
        ],
      },
      {
        label: "Rejected",
        names: ["Refuse", "Reject", "Check"],
        steps: [
          [
            "Program",
            "Set `approve` to return `false` for `eth_sendTransaction`.",
            "approve: false",
          ],
          [
            "Wallet",
            "Reject the transfer with code `4001` without forwarding it to Anvil.",
            "Rejected: 4001",
          ],
          [
            "Program",
            "Catch `UserRejectedRequest` and check that `alice` still has nonce 0.",
            "Nonce stays 0",
          ],
        ],
      },
      {
        label: "Batch",
        names: ["Submit", "Install", "Execute", "Poll", "Receipt"],
        steps: [
          [
            "Wallet",
            "Approve `wallet_sendCalls` for an account that supports atomic calls.",
            "wallet_sendCalls",
          ],
          [
            "Wallet",
            "Save the account’s original code and install the batch code on Anvil.",
            "Install batch code",
          ],
          [
            "Node",
            "Execute the packed calls in one transaction from the account to itself.",
            "Atomic self-call",
          ],
          [
            "Program",
            "Ask for `wallet_getCallsStatus` with the returned ID.",
            "wallet_getCallsStatus",
          ],
          [
            "Wallet",
            "Restore the code for this mined batch and return `200` with a receipt.",
            "200 + receipt",
          ],
        ],
      },
    ],
  },
  "reference/transport/chains": {
    question: "When does selecting Base open a connection or send a request?",
    paths: [
      {
        label: "First use",
        names: ["Register", "Select", "Verify", "Read", "Decode"],
        steps: [
          [
            "Program",
            "Register mainnet and Base without building either transport yet.",
            "Transport.chains",
          ],
          [
            "Program",
            "Use `Transport.on(base)` to build Base’s public HTTP transport.",
            "Transport.on(base)",
          ],
          [
            "Node",
            "Answer `eth_chainId` with `0x2105`, the expected ID for Base.",
            "eth_chainId: 0x2105",
          ],
          [
            "Transport",
            "Keep the transport for `8453` and send `eth_blockNumber` over it.",
            "eth_blockNumber",
          ],
          ["Program", "Decode the height for `onBase`.", "onBase: bigint"],
        ],
      },
      {
        label: "Reuse",
        names: ["Select", "Reuse", "Chain"],
        steps: [
          ["Program", "Select `Transport.on(8453)` again in the same layer.", "Transport.on(8453)"],
          [
            "Transport",
            "Supply the existing Base transport without another chain check.",
            "Reuse transport",
          ],
          ["Program", "Read `Transport.chainId` as `8453` without a request.", "Chain ID: 8453"],
        ],
      },
      {
        label: "Unknown ID",
        names: ["Chain", "Unknown", "Recover"],
        steps: [
          [
            "Program",
            "Pass a wallet’s `chainId` to `Transport.on` in `heightOf`.",
            "Wallet chain ID",
          ],
          [
            "Service",
            "Find no entry for that ID and fail with `TransportUnknownChain`.",
            "TransportUnknownChain",
          ],
          [
            "Program",
            "Catch the error and return `undefined` without asking either node.",
            "Return undefined",
          ],
        ],
      },
    ],
  },
  "reference/transport/fallback": {
    question: "Which node handles the request if the first one fails?",
    paths: [
      {
        label: "Fallback",
        names: ["Request", "Limit", "Cooldown", "Backup", "Decode"],
        steps: [
          [
            "Transport",
            "Ask the first available Base node for `eth_blockNumber`.",
            "eth_blockNumber",
          ],
          ["Node", "Refuse the request with `LimitExceeded`.", "LimitExceeded"],
          [
            "Transport",
            "Put that node last for 30 seconds by default and try the public node.",
            "30s cooldown",
          ],
          [
            "Node",
            "Confirm Base with `eth_chainId` on first use, then return the height.",
            "Backup node height",
          ],
          [
            "Program",
            "Receive the height from the backup as the result of the original read.",
            "Decode height",
          ],
        ],
      },
      {
        label: "Revert",
        names: ["Request", "Revert", "Stop"],
        steps: [
          ["Transport", "Send `eth_call` to the first ready member.", "eth_call"],
          ["Node", "Report `ExecutionReverted` for the contract call.", "ExecutionReverted"],
          [
            "Transport",
            "Return the revert under the default policy without trying another node.",
            "No fallback",
          ],
        ],
      },
      {
        label: "Weighted",
        names: ["Weights", "Failure", "Switch", "Reply"],
        steps: [
          [
            "Transport",
            "Draw the first node using weights `3` and `1` when both are ready.",
            "Weights 3:1",
          ],
          ["Node", "Report a retryable failure on the chosen node.", "Retryable failure"],
          [
            "Transport",
            "Try the other node in list order instead of drawing again.",
            "Next listed node",
          ],
          ["Program", "Receive the other node’s answer if it succeeds.", "Backup response"],
        ],
      },
      {
        label: "Custom",
        names: ["Inspect", "Route", "Result"],
        steps: [
          [
            "Program",
            "Inspect `request.method` in the Optimism example’s `route` function.",
            "Inspect method",
          ],
          [
            "Transport",
            "Route `eth_sendRawTransaction` to the private member, `protect`.",
            "Private RPC",
          ],
          [
            "Program",
            "Return that member’s result without automatic fallback or cooldown.",
            "Return route result",
          ],
        ],
      },
    ],
  },
  "reference/transport/from-layer": {
    question: "How can the Base example return a block height without a network?",
    paths: [
      {
        label: "Canned answers",
        names: ["Build", "Verify", "Read", "Reply", "Decode"],
        steps: [
          ["Program", "Attach `Canned` to Base with `Transport.fromLayer`.", "Transport.fromLayer"],
          [
            "Service",
            "Answer the layer’s `eth_chainId` check from the table with `0x2105`.",
            "eth_chainId: 0x2105",
          ],
          [
            "Program",
            "Run `Call.read(Call.blockNumber)` on the checked transport.",
            "Call.blockNumber",
          ],
          [
            "Service",
            "Return `0x10` for `eth_blockNumber` from the same table.",
            "Mock reply: 0x10",
          ],
          ["Program", "Decode the mock reply as `16n`, just like a node reply.", "0x10 → 16n"],
        ],
      },
      {
        label: "Missing method",
        names: ["Request", "Error", "Map"],
        steps: [
          ["Program", "Run a request whose method has no entry in `answers`.", "Missing method"],
          ["Service", "Reject the request with `RpcError` code `-32601`.", "RpcError: -32601"],
          [
            "Program",
            "Receive `MethodNotFound` without falling back to Base’s public URL.",
            "MethodNotFound",
          ],
        ],
      },
    ],
  },
  "reference/transport/layer": {
    question: "What must the node tell the layer before a read can run?",
    paths: [
      {
        label: "Matching ID",
        names: ["Check", "Decode", "Defaults", "Read"],
        steps: [
          [
            "Transport",
            "Ask the configured node for `eth_chainId` as `Transport.layer` builds.",
            "eth_chainId",
          ],
          ["Node", "Return `0x2105`, which decodes to Base’s ID, `8453`.", "0x2105 → 8453"],
          [
            "Program",
            "Keep Base’s ID, block time and Multicall3 address on the transport.",
            "Base defaults",
          ],
          ["Node", "Answer `eth_blockNumber` for the example’s first read.", "eth_blockNumber"],
        ],
      },
      {
        label: "Wrong ID",
        names: ["Check", "Mainnet", "Reject"],
        steps: [
          ["Transport", "Check the node configured for Base with `eth_chainId`.", "eth_chainId"],
          ["Node", "Answer `0x1` for Ethereum mainnet instead of Base.", "Mainnet: 0x1"],
          [
            "Program",
            "Fail with `TransportUnknownChain` before asking for the height.",
            "TransportUnknownChain",
          ],
        ],
      },
      {
        label: "No answer",
        names: ["Failure", "Continue", "Read"],
        steps: [
          [
            "Transport",
            "Fail to reach the node for the initial `eth_chainId` check.",
            "Node unreachable",
          ],
          [
            "Program",
            "Keep the transport with Base’s settings, but without a verified ID.",
            "Unchecked transport",
          ],
          [
            "Transport",
            "Try `eth_blockNumber` and fail that read if the node is still down.",
            "eth_blockNumber",
          ],
        ],
      },
    ],
  },
  "reference/transport/measured": {
    question: "How does a request’s outcome change its span and metrics?",
    paths: [
      {
        label: "Success",
        names: ["Span", "Request", "Success", "Result"],
        steps: [
          [
            "Transport",
            "Open the span `transport eth_blockNumber` for Base on `base.example`.",
            "Open client span",
          ],
          ["Node", "Answer the unchanged `eth_blockNumber` request.", "eth_blockNumber"],
          [
            "Transport",
            "Count the request and record its duration with `outcome: ok`.",
            "outcome: ok",
          ],
          ["Program", "Receive the same block height as without the wrap.", "Block height"],
        ],
      },
      {
        label: "RPC failure",
        names: ["Span", "Error", "Outcome", "Tag", "Return"],
        steps: [
          [
            "Transport",
            "Start a `transport eth_call` span without the URL or arguments.",
            "transport eth_call",
          ],
          ["Node", "Answer with an RPC error, code `3`.", "RpcError: 3"],
          ["Transport", "Count and time the request with `outcome: failure`.", "outcome: failure"],
          [
            "Transport",
            "Count the failure and tag the span with `RpcError` and `error.code: 3`.",
            "Tag error.code",
          ],
          ["Program", "Receive the original `RpcError`.", "Propagate RpcError"],
        ],
      },
      {
        label: "Interrupted",
        names: ["Start", "Cancel", "Outcome"],
        steps: [
          ["Transport", "Start timing the outgoing request inside its client span.", "Start timer"],
          ["Program", "Interrupt the waiting fiber before the node answers.", "Interrupt fiber"],
          [
            "Transport",
            "Count and time the request as `interrupted` without counting a failure.",
            "outcome: interrupted",
          ],
        ],
      },
    ],
  },
  "reference/transport/measured-subscriptions": {
    question: "Do three heads from Block.watch mean three pushes?",
    paths: [
      {
        label: "Three heads",
        names: ["Listen", "Count", "Read", "Push", "Total"],
        steps: [
          ["Node", "Accept the `newHeads` subscription on the Base socket.", "Accept newHeads"],
          ["Transport", "Increment `subscriptions` once for this opening.", "subscriptions: 1"],
          [
            "Program",
            "Read the latest block for the first head without incrementing `pushed`.",
            "Initial head read",
          ],
          ["Node", "Push the next two consecutive headers.", "Push two headers"],
          [
            "Transport",
            "Count two `pushed` items as `Stream.take(3)` collects its three heads.",
            "pushed: 2",
          ],
        ],
      },
      {
        label: "Reconnect",
        names: ["Drop", "Reopen", "Count", "Pushes"],
        steps: [
          ["Transport", "Lose the socket after one accepted subscription.", "Socket lost"],
          ["Node", "Accept `eth_subscribe` again on the replacement connection.", "Resubscribe"],
          [
            "Transport",
            "Count a second opening in the same `subscriptions` series.",
            "subscriptions: 2",
          ],
          ["Transport", "Leave `pushed` unchanged until another item arrives.", "No new pushes"],
        ],
      },
    ],
  },
  "reference/transport/wrap": {
    question: "When does a request wrapper call the next transport?",
    paths: [
      {
        label: "Forward and log",
        names: ["Wrap", "Forward", "Log", "Read", "Record"],
        steps: [
          [
            "Program",
            "Wrap the Base HTTP transport with `logged` before building the layer.",
            "Wrap Base HTTP",
          ],
          [
            "Transport",
            "Pass the layer’s `eth_chainId` check through `next(request)`.",
            "next(request)",
          ],
          [
            "Program",
            "Log `Base base.example eth_chainId` after the node answers.",
            "Log eth_chainId",
          ],
          [
            "Transport",
            "Forward the program’s `eth_blockNumber` through the same wrap.",
            "eth_blockNumber",
          ],
          [
            "Program",
            "Log the second success and return the height unchanged.",
            "Log eth_blockNumber",
          ],
        ],
      },
      {
        label: "Cached chain ID",
        names: ["Setup", "Miss", "Store", "Reuse"],
        steps: [
          [
            "Program",
            "Use `init` in `cachedChainId` to create a `Ref` per transport.",
            "Initialise Ref",
          ],
          [
            "Transport",
            "Call `next` for the first `eth_chainId` because the cache is empty.",
            "Cache miss",
          ],
          ["Program", "Store the raw reply in the wrap’s `model`.", "Store chain ID"],
          [
            "Transport",
            "Answer the next `eth_chainId` from memory without calling `next`.",
            "Cached eth_chainId",
          ],
        ],
      },
    ],
  },
  "reference/transport/wrap-subscriptions": {
    question: "What does one subscription wrapper see across connections?",
    paths: [
      {
        label: "First opening",
        names: ["Watch", "Forward", "ID", "Log", "Close"],
        steps: [
          [
            "Program",
            "Start `Block.watch` through the `watched` WebSocket transport.",
            "Block.watch",
          ],
          [
            "Transport",
            "Call `subscribe` once and open `newHeads` with `next(params)`.",
            "next(params)",
          ],
          ["Node", "Accept `eth_subscribe` and return a subscription ID.", "Subscription ID"],
          [
            "Program",
            "Log `opened.id` and pass the `Transport.Opened` stream entry through.",
            "Log opened.id",
          ],
          [
            "Transport",
            "Send `eth_unsubscribe` when `Stream.runHead` stops the only watcher.",
            "eth_unsubscribe",
          ],
        ],
      },
      {
        label: "Reconnect",
        names: ["Drop", "Reopen", "Handle", "Log"],
        steps: [
          [
            "Transport",
            "Keep the subscription stream running when the socket disconnects.",
            "Socket lost",
          ],
          ["Node", "Accept `eth_subscribe` on the replacement socket.", "eth_subscribe"],
          [
            "Transport",
            "Emit another `Transport.Opened` with its own `id` and `items`.",
            "New Transport.Opened",
          ],
          [
            "Program",
            "Log the new opening without calling the wrap’s `subscribe` again.",
            "Log new ID",
          ],
        ],
      },
      {
        label: "Count logs",
        names: ["Wrap", "Push", "Count"],
        steps: [
          [
            "Program",
            "Wrap `opened.items` for subscriptions whose first parameter is `logs`.",
            "Wrap opened.items",
          ],
          ["Node", "Push a matching log over the socket.", "Push raw log"],
          [
            "Program",
            "Increment `app_logs_pushed` before the event decoder sees the raw log.",
            "app_logs_pushed",
          ],
        ],
      },
    ],
  },
} satisfies Record<string, Trace>;
