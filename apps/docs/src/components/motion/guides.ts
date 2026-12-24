import type { Trace } from "./trace.ts";

export const guides = {
  "guides/deploy": {
    question: "How does a bytecode become a contract at an address?",
    paths: [
      {
        label: "Plain",
        summary: "Send the bytecode and two arguments, and read the address in the receipt.",
        demo: {
          api: 'deploySavings("Main", 1000n)',
          moves: [
            ["pack", ["bytecode", "Main, 1000"], "Data", "init code"],
            ["Node", "run constructor", "Data", "accepted"],
            ["Node", "send, no to", "Receipt", "0x5fbd…0aa3"],
            ["decode", "receipt", "Savings", "0x5fbd…0aa3"],
          ],
        },
        names: ["Encode", "Try", "Send", "Address"],
        steps: [
          [
            "Program",
            "Write the arguments after the bytecode: `bytecode ‖ abi(name, cap)`.",
            "Bytecode + arguments",
          ],
          [
            "Node",
            "`eth_estimateGas` runs the constructor. One that reverts stops here.",
            "eth_estimateGas",
          ],
          ["Program", "`Tx.send` signs a transaction with no `to`, and waits.", "Tx.send"],
          [
            "Program",
            "`Deploy.deployed` gives the `contractAddress` of the receipt.",
            "Deploy.deployed",
          ],
        ],
      },
      {
        label: "Known address",
        summary: "Compute the address first, then deploy through a factory most chains have.",
        demo: {
          api: "Deploy.deterministic(salt)",
          moves: [
            ["pack", ["salt", "init code"], "Address", "0x7c3a…91e2"],
            ["Node", "code there?", "Code", "0x"],
            ["Node", "call factory", "Receipt", "success"],
            ["Node", "code there?", "Code", "0x6080…"],
          ],
        },
        names: ["Compute", "Look", "Send", "Find"],
        steps: [
          [
            "Program",
            "Hash the factory, the salt and the init code. No request.",
            "Deploy.address",
          ],
          ["Node", "`Deploy.find` asks for the code there. There is none yet.", "eth_getCode"],
          [
            "Program",
            "`Tx.send` calls the factory, which runs CREATE2 with your salt.",
            "salt + init code",
          ],
          [
            "Node",
            "The contract is at the address computed first, on this chain as on any other.",
            "Code at the address",
          ],
        ],
      },
      {
        label: "Already there",
        summary: "Send the same deployment twice. The second stops before it is signed.",
        demo: {
          api: "deployment.pipe(Tx.send)",
          moves: [
            ["Node", "try the factory", "Revert", "no data"],
            ["Node", "code there?", "Code", "0x6080…"],
            ["test", ["same salt", "same code"], "Deploy", "Refused", true],
          ],
        },
        names: ["Try", "Look", "Fail"],
        steps: [
          ["Node", "`eth_estimateGas` reverts. The factory gives no reason.", "Revert, no data"],
          ["Node", "`eth_getCode` finds the contract at the address.", "eth_getCode"],
          [
            "Program",
            "`TxReverted` has `AlreadyDeployed` as its `reason`, with the address in `at`.",
            "AlreadyDeployed",
          ],
        ],
      },
    ],
  },
  "guides/amounts": {
    question: "How does `pay` turn text into a USDC transfer?",
    paths: [
      {
        label: "1.5 USDC",
        summary: "Read 1.5 as units of USDC, send them and write the amount back.",
        demo: {
          api: 'pay(USDC, TO, "1.5")',
          moves: [
            ["Node", "USDC × 2", "Balance", "1500000n"],
            ["pack", ["1.5", "× 10⁶"], "Amount", "1500000n"],
            ["Node", "send 1500000", "Block", "#21000000"],
            ["decode", "1500000n", "Amount", "1.5 USDC"],
          ],
        },
        names: ["Read", "Parse", "Send", "Format"],
        steps: [
          [
            "Node",
            "One Multicall3 read gives 6 decimals and a balance of `1500000n`.",
            "Multicall3",
          ],
          [
            "Program",
            '`Amount.parse` reads `"1.5"` as `1500000n`, with no request.',
            "1.5 → 1500000n",
          ],
          [
            "Program",
            "The balance covers it, so `Tx.send` sends the transfer and waits.",
            "Tx.send",
          ],
          [
            "Program",
            "`Amount.format` writes `1.5`, beside the block number of the receipt.",
            "Show 1.5 USDC",
          ],
        ],
      },
      {
        label: "Too many digits",
        summary: "Try a nine-decimal amount and see why the transfer stops before signing.",
        demo: {
          api: 'pay(USDC, TO, "1.123456789")',
          moves: [
            ["Node", "USDC × 2", "Decimals", "6"],
            ["decode", "1.123456789", "Digits", "9"],
            ["test", ["9 digits", "6 allowed"], "Amount", "Refused", true],
          ],
        },
        names: ["Read", "Check", "Reject"],
        steps: [
          ["Node", "`Call.all` reads the balance and USDC’s 6 decimals.", "Balance · decimals"],
          [
            "Program",
            '`"1.123456789"` has 9 decimals. USDC has a place for 6.',
            "9 decimal places",
          ],
          [
            "Program",
            "`Amount.parse` fails with `TooManyDecimals`. Nothing is rounded or sent.",
            "Amount rejected",
          ],
        ],
      },
    ],
  },
  "guides/cache-rules": {
    question: "What does a later run of the 20 holders ask?",
    paths: [
      {
        label: "First run",
        summary: "Twenty rows read a balance, `decimals` and `symbol`. Nothing is kept yet.",
        demo: {
          api: "holders: 20 × Call.all",
          moves: [
            ["store", "40 reads", "Memory", "empty"],
            ["Node", "22 calls", "Reply", "1 request"],
            ["store", ["decimals", "symbol"], "Memory", "2 kept"],
          ],
        },
        names: ["Look up", "Ask", "Keep"],
        steps: [
          [
            "Program",
            "20 `Call.all`: the 40 reads of `decimals` and `symbol` look in memory, empty yet. `balanceOf` has no rule: past it.",
            "40 looked up",
          ],
          [
            "Node",
            "The 20 balances, one `decimals` and one `symbol`, in one `aggregate3`.",
            "22 calls, 1 request",
          ],
          [
            "Program",
            "`decimals` and `symbol` are kept for good. The balances have no rule: never kept.",
            "Kept for good",
          ],
        ],
      },
      {
        label: "Later run",
        summary: "The same twenty rows: only what is not kept leaves the program.",
        demo: {
          api: "holders: 20 × Call.all",
          moves: [
            ["store", ["decimals", "symbol"], "Memory", "2 kept"],
            ["Node", "20 calls", "Reply", "1 request"],
          ],
        },
        names: ["Look up", "Ask"],
        steps: [
          [
            "Program",
            "`decimals` and `symbol` are answered from memory, in each row.",
            "From memory",
          ],
          ["Node", "The 20 balances, in one `aggregate3`.", "20 calls, 1 request"],
        ],
      },
      {
        label: "Fresh",
        summary: "After an `approve`, the allowance kept a minute is read again.",
        demo: {
          api: "allowance(me, spender).pipe(Call.fresh)",
          moves: [
            ["store", "latest:0xa0b8…", "Memory", "5"],
            ["Node", "0xdd62ed3e", "Reply", "0x00…09"],
            ["store", "0x00…09", "Memory", "9"],
          ],
        },
        names: ["Kept", "Ask", "Replace"],
        steps: [
          ["Program", "The allowance from before the write is kept for a minute.", "Kept: 5"],
          ["Node", "`Call.fresh` asks the node anyway.", "eth_call"],
          [
            "Program",
            "The new answer takes the place of the old one, for every reader.",
            "Kept in place: 9",
          ],
        ],
      },
    ],
  },
  "guides/contracts": {
    family: "exchange",
    question: "How does a read turn a USDC balance into a bigint?",
    paths: [
      {
        label: "Read",
        summary:
          "Read a sample balance of 42 raw units. Follow the address into the calldata and the result back to a bigint.",
        exchange: {
          moves: [
            [0, "local", "Erc20", "balanceOf(me)"],
            [1.5, "local", "me", "0xf39f…2266"],
            [3, "encode", "selector", "0x70a08231"],
            [4.5, "encode", "padded me", "0000…2266"],
            [6, "send", "eth_call →", "0x70a0…2266"],
            [7.6, "receive", "← uint256", "0x0000…002a"],
            [9, "decode", "0x2a → bigint", "42n"],
            [10.6, "local", "balance", "42n"],
          ],
          slots: [
            ["Selector", [4, "0x70a08231"]],
            ["Argument", [5.5, "0000…2266"]],
            ["Balance", [10, "42n"]],
          ],
        },
        names: ["Describe", "Encode", "Call", "Decode"],
        steps: [
          [
            "Program",
            "`Erc20(USDC).balanceOf(me)` describes the call. Nothing is sent until it runs.",
            "balanceOf(me)",
          ],
          [
            "Program",
            "Running it encodes the selector `0x70a08231` and the padded address `me` for `USDC`.",
            "Encode calldata",
          ],
          [
            "Node",
            "`eth_call` runs `balanceOf` at the latest block and returns a 32-byte `uint256`.",
            "eth_call",
          ],
          [
            "Program",
            "The last byte is `0x2a` and the others are zero. The read gives `42n` in raw token units.",
            "balance: bigint",
          ],
        ],
      },
    ],
  },
  "guides/write-contract": {
    family: "exchange",
    question: "How does `Tx.send` go from a transfer to a receipt?",
    paths: [
      {
        label: "Send",
        summary:
          "Send half the USDC balance to `TO`. Sign locally, wait for a receipt and read the amount from its log.",
        exchange: {
          moves: [
            [0, "send", "balanceOf →", "0xf39f…2266"],
            [1.5, "receive", "← Balance", "42n"],
            [3, "local", "transfer", "TO, 42n / 2n"],
            [4.5, "encode", "selector", "0xa9059cbb"],
            [6, "send", "Estimate →", "TO, 21n"],
            [7.5, "receive", "← Fees + gas", "nonce 7"],
            [9, "sign", "Local key", "Sign nonce 7"],
            [10.5, "encode", "Signed bytes", "0x02f8…91ab"],
            [12, "send", "Broadcast →", "0x02f8…91ab"],
            [13.5, "receive", "← Tx hash", "0x9f3c…e21a"],
            [15, "send", "Receipt? →", "0x9f3c…e21a"],
            [16.5, "receive", "← Receipt", "Block #105"],
            [18, "decode", "receipt.logs", "Transfer"],
            [19.5, "local", "me → TO", "21n"],
          ],
          slots: [
            ["Amount", [3, "42n / 2n"], [4.5, "21n"]],
            ["Tx hash", [14.8, "0x9f3c…e21a"]],
            ["Transfer", [19.5, "21n"]],
          ],
        },
        names: ["Balance", "Encode", "Prepare", "Sign", "Submit", "Receipt", "Decode"],
        steps: [
          [
            "Node",
            "`usdc.balanceOf(me)` reads the signer’s USDC balance. Here it gives `42n` in raw units.",
            "balanceOf(me)",
          ],
          [
            "Program",
            "`Tx.send` encodes `usdc.transfer(TO, balance / 2n)` locally. The first four bytes are `0xa9059cbb`.",
            "transfer(…)",
          ],
          ["Node", "Supply fees, estimate gas and return the pending nonce.", "Fees · gas · nonce"],
          [
            "Program",
            "`Signer.privateKey` signs locally. A wallet signer would ask the wallet.",
            "Sign locally",
          ],
          [
            "Node",
            "`eth_sendRawTransaction` submits the signed bytes. The node returns a hash to track the transfer.",
            "Transaction hash",
          ],
          [
            "Node",
            "`Tx.send` asks for the receipt by hash. Here the first check finds the transfer in block 105.",
            "Receipt at block 105",
          ],
          [
            "Program",
            "`Ev.decode` reads `Transfer` from `receipt.logs` locally. Its `value` is half the balance, `21n`.",
            "Decode Transfer",
          ],
        ],
      },
    ],
  },
  "guides/effect-essentials": {
    question: "When does `pay` actually run?",
    paths: [
      {
        label: "Success",
        summary: "Run the payment with a signer and a node to get the block number and balance.",
        demo: {
          api: "pay(1_000_000n) → Effect.runPromise",
          moves: [
            ["pack", ["pay(1 USDC)", "Script"], "Effect", "Ready"],
            ["store", "runPromise", "Effect", "Running"],
            ["Node", "balanceOf", "Before", "3 USDC"],
            ["Node", "send 1 USDC", "Block", "#105"],
            ["pack", ["#105", "3 USDC"], "Effect", "Done"],
          ],
        },
        names: ["Describe", "Run", "Read", "Wait", "Return"],
        steps: [
          [
            "Program",
            "`pay(1_000_000n)` and `Effect.provide(Script)` describe work only.",
            "pay(1_000_000n)",
          ],
          [
            "Program",
            "`Effect.runPromise` starts it and builds the signer and transport.",
            "Effect.runPromise",
          ],
          [
            "Node",
            "`eth_call` reads the signer’s USDC balance before the transfer.",
            "USDC balance",
          ],
          ["Program", "`yield* Tx.send` waits for the transfer’s receipt.", "Wait for receipt"],
          [
            "Program",
            "Return the block number and the earlier balance in one message.",
            "Block · balance",
          ],
        ],
      },
      {
        label: "Revert",
        summary: "See how a failed gas estimate becomes a message for the user.",
        demo: {
          api: 'Effect.catchTag("TxReverted", …)',
          moves: [
            ["pack", ["1 USDC", "transfer"], "Send", "Prepared"],
            ["Node", "estimateGas", "Estimate", "Revert", true],
            ["decode", "Revert", "Send", "TxReverted", true],
            ["store", "TxReverted", "Message", "Refused"],
          ],
        },
        names: ["Send", "Estimate", "Revert", "Handle"],
        steps: [
          ["Program", "After the balance read, `pay` runs `Tx.send`.", "Tx.send"],
          ["Node", "`eth_estimateGas` finds that `transfer` would revert.", "eth_estimateGas"],
          [
            "Program",
            "The send fails with `TxReverted` before the key signs anything.",
            "TxReverted",
          ],
          [
            "Program",
            "`catchTag` turns that failure into “The token refused the transfer”.",
            "Transfer refused",
          ],
        ],
      },
    ],
  },
  "guides/errors": {
    question: "Where does the contract’s error appear?",
    paths: [
      {
        label: "Read",
        summary: "Look up a missing NFT and return `undefined` for that specific error.",
        demo: {
          api: "ownerOf(42n) → catchTag",
          moves: [
            ["Node", "ownerOf(42)", "Revert", "0x7e27…2a", true],
            ["decode", "0x7e27…2a", "Token", "42n"],
            ["store", "Missing #42", "Owner", "undefined"],
          ],
        },
        names: ["Read", "Decode", "Recover"],
        steps: [
          [
            "Node",
            "`eth_call` on `ownerOf(42n)` returns revert data for a missing token.",
            "ownerOf(42n)",
          ],
          [
            "Program",
            "The first four bytes identify `ERC721NonexistentToken`. Decode `tokenId`.",
            "ERC721NonexistentToken",
          ],
          [
            "Program",
            "`catchTag` handles that error directly and returns `undefined`.",
            "Return undefined",
          ],
        ],
      },
      {
        label: "Local key",
        summary: "Catch a missing token during gas estimation, before signing.",
        demo: {
          api: "Tx.send → catchReason",
          moves: [
            ["Node", "estimate #42", "Estimate", "Revert", true],
            ["decode", "TxReverted", "Reason", "No #42"],
            ["store", "No #42", "UI", "Not found"],
          ],
        },
        names: ["Estimate", "Reason", "Handle"],
        steps: [
          [
            "Node",
            "`eth_estimateGas` finds the revert in `transferFrom(me, to, 42n)`.",
            "eth_estimateGas",
          ],
          [
            "Program",
            "`TxReverted` carries `ERC721NonexistentToken` as its `reason`.",
            "TxReverted.reason",
          ],
          [
            "Program",
            "`catchReason` returns “Token 42 does not exist”. Nothing was sent.",
            "Token 42 missing",
          ],
        ],
      },
      {
        label: "Mined revert",
        summary: "Replay a failed transfer to recover the reason missing from its receipt.",
        demo: {
          api: "Tx.send → TxReverted.reason",
          moves: [
            ["Wallet", "send #42", "Hash", "0xa1…7e"],
            ["Node", "0xa1…7e", "Block", "#105 ✕", true],
            ["Node", "replay #104", "Reason", "0x7e27…2a", true],
            ["decode", "0x7e27…2a", "Reason", "No #42"],
          ],
        },
        names: ["Transfer", "Receipt", "Replay", "Decode"],
        steps: [
          ["Wallet", "Send `transferFrom` and return a transaction hash.", "transferFrom(…)"],
          ["Node", "The receipt reports a revert but gives no reason.", "Reverted receipt"],
          [
            "Program",
            "Fetch the transaction and replay it with `eth_call` one block earlier.",
            "Replay eth_call",
          ],
          [
            "Program",
            "Decode the reason for `TxReverted`, or use `RevertUnknown` without data.",
            "Decode reason",
          ],
        ],
      },
    ],
  },
  "guides/errors-across": {
    question: "How does the browser recover a typed vault error from JSON?",
    paths: [
      {
        label: "Read failure",
        summary: "Send a typed read error across the network and rebuild it in the browser.",
        demo: {
          api: "ReadFailure → Effect.catchTag",
          moves: [
            ["Node", "maxDeposit", "Vault", "Paused", true],
            ["decode", "0xd93c0665", "Server", "EnforcedPause"],
            ["pack", ["_tag", "EnforcedPause"], "Server", "JSON"],
            ["decode", "JSON", "Browser", "EnforcedPause"],
            ["store", "EnforcedPause", "Browser", "Paused"],
          ],
        },
        names: ["Read", "Revert", "Encode", "Restore", "Handle"],
        steps: [
          [
            "Node",
            "The server’s `maxDeposit(receiver)` call reverts with `EnforcedPause()`.",
            "maxDeposit(receiver)",
          ],
          [
            "Program",
            "The server decodes the revert as an `EnforcedPause` instance.",
            "EnforcedPause",
          ],
          [
            "Program",
            'The JSON codec for `ReadFailure` writes `{"_tag":"EnforcedPause"}`.',
            "Encode _tag",
          ],
          [
            "Program",
            "The browser checks the tag and fields to rebuild the instance.",
            "Rebuild error",
          ],
          ["Program", "`catchTag` returns “The vault is paused”.", "Vault paused"],
        ],
      },
      {
        label: "Send failure",
        summary: "Preserve a vault’s custom revert reason when serializing a failed send.",
        demo: {
          api: "Tx.Reverted.schema(…)",
          moves: [
            ["pack", ["approve", "deposit"], "Calls", "2"],
            ["pack", ["Err.of", "Reverted"], "Schema", "Ready"],
            ["pack", ["TxReverted", "EnforcedPause"], "Reason", "JSON"],
            ["decode", "JSON", "Reason", "EnforcedPause"],
          ],
        },
        names: ["Errors", "Schema", "Encode", "Restore"],
        steps: [
          [
            "Program",
            "`Err.of(calls)` lists the errors declared for the deposit.",
            "Err.of(calls)",
          ],
          [
            "Program",
            "Pass their schemas to `Tx.Reverted.schema` on both sides.",
            "Tx.Reverted.schema",
          ],
          [
            "Program",
            "Encode `TxReverted` with the `EnforcedPause` tag inside `reason`.",
            "Encode reason",
          ],
          [
            "Program",
            "Decoding restores `reason` as an instance of `EnforcedPause`.",
            "Restore EnforcedPause",
          ],
        ],
      },
    ],
  },
  "guides/events": {
    family: "guide",
    question: "Where do the vault’s `Deposit` events come from?",
    paths: [
      {
        label: "History",
        summary: "Search the last thousand blocks for vault deposits and decode them in order.",
        names: ["Head", "Range", "Fetch", "Decode"],
        steps: [
          ["Node", "`eth_blockNumber` returns the current head, block 2100.", "eth_blockNumber"],
          [
            "Program",
            "`Ev.logs` selects the vault and `Deposit` topic from `head - 1000n`.",
            "head − 1000",
          ],
          [
            "Node",
            "`eth_getLogs` returns matching logs, in smaller ranges if needed.",
            "eth_getLogs",
          ],
          [
            "Program",
            "Decode `50n` assets at block 2097 and `100n` at 2100 into `past`, in that order.",
            "Ordered deposits",
          ],
        ],
      },
      {
        label: "Receipt",
        summary: "Follow one transaction hash to what the vault did in it.",
        names: ["Hash", "Receipt", "Decode", "Fields"],
        steps: [
          [
            "Program",
            "If `past` has a last deposit, pass its transaction hash to `Tx.wait`.",
            "Last deposit hash",
          ],
          [
            "Node",
            "`eth_getTransactionReceipt` returns the mined transaction’s logs.",
            "Receipt logs",
          ],
          [
            "Program",
            "`Ev.decode` reads `Deposit` and `Transfer` locally in log order.",
            "Deposit · Transfer",
          ],
          [
            "Program",
            "Leave out the transfer of the asset: its `log.address` is not the vault. The vault mints `90n` shares and records a deposit of `100n` assets.",
            "assets or value",
          ],
        ],
      },
      {
        label: "HTTP poll",
        summary: "Install a filter and ask for new deposits on each block.",
        exchange: {
          moves: [
            [0, "send", "Head? →", "latest"],
            [1.45, "receive", "← Head", "#104"],
            [3, "send", "New filter →", "Deposit"],
            [4.5, "receive", "← Filter ID", "0x7"],
            [6, "send", "Backfill →", "#105–106"],
            [7.5, "receive", "← Deposit", "#106 · 5n"],
            [9, "send", "Poll 0x7 →", "Changes?"],
            [10.45, "receive", "← Deposit", "#107 · 8n"],
          ],
          slots: [
            ["Filter", [4.5, "0x7"]],
            ["Backfill", [8.85, "#106 · 5n"]],
            ["Polled", [11.8, "#107 · 8n"]],
          ],
        },
        names: ["Start", "Filter", "Backfill", "Poll"],
        steps: [
          ["Program", "`Ev.watch` reads the head and starts at the next block.", "Next block"],
          ["Node", "`eth_newFilter` installs a filter for the vault’s deposits.", "eth_newFilter"],
          [
            "Program",
            "Read the head again and use `eth_getLogs` to cover the gap.",
            "Backfill logs",
          ],
          [
            "Program",
            "Poll `eth_getFilterChanges` on new blocks and skip duplicate logs.",
            "eth_getFilterChanges",
          ],
        ],
      },
      {
        label: "Subscribe",
        summary: "Subscribe to vault logs, fill the gap, then deliver new deposits once each.",
        exchange: {
          moves: [
            [0, "send", "Head? →", "latest"],
            [1.5, "receive", "← Head", "#104"],
            [3, "send", "Subscribe →", "Deposit"],
            [4.5, "receive", "← Log feed", "ID 0x7"],
            [6, "send", "Backfill →", "#105–106"],
            [7.5, "receive", "← Deposit", "#106 · 5n"],
            [9, "skip", "Skip repeat", "#106 · 5n"],
            [10.3, "push", "← Live log", "#107 · 8n"],
          ],
          slots: [
            ["WebSocket", [0, "Open"], [5.85, "ID 0x7"], [7.4, "#106 queued"], [10.3, "Listening"]],
            ["Backfill", [8.85, "#106 · 5n"]],
            ["Live", [11.7, "#107 · 8n"]],
          ],
        },
        names: ["Start", "Listen", "Backfill", "Deliver"],
        steps: [
          ["Program", "`Ev.watch` reads the head and starts at the next block.", "Next block"],
          [
            "Node",
            '`eth_subscribe("logs", …)` starts pushing deposits over WebSocket.',
            'eth_subscribe("logs")',
          ],
          [
            "Program",
            "Read the head and backfill with `eth_getLogs` while pushes wait.",
            "Backfill logs",
          ],
          [
            "Program",
            "Deliver the backfill first, then decode new pushes without repeats.",
            "Queued pushes",
          ],
        ],
      },
    ],
  },
  "guides/fast-sending": {
    family: "exchange",
    question: "Why can the bot submit with just one request per new block?",
    paths: [
      {
        label: "First block",
        summary:
          "Open the block stream, check the contract and fetch the starting nonce before the bot’s first send.",
        exchange: {
          moves: [
            [0, "send", "Chain ID? →", "WebSocket"],
            [1.45, "receive", "← Mainnet", "0x1"],
            [3, "send", "Subscribe →", "newHeads"],
            [4.45, "receive", "← Listening", "ID 0x7"],
            [6, "send", "Head? →", "latest"],
            [7.45, "receive", "← Head", "#104"],
            [9, "send", "Contract? →", "ORACLE"],
            [10.45, "receive", "← Code", "0x60…"],
            [12, "send", "Nonce? →", "pending"],
            [13.45, "receive", "← Nonce", "7"],
            [15, "local", "Bot", "set(104n)"],
            [16.45, "sign", "Sign locally", "Nonce 7"],
            [18, "send", "Submit →", "Signed bytes"],
            [19.45, "receive", "← Tx hash", "0xa1…7e"],
          ],
          slots: [
            ["Head", [8.85, "#104"]],
            ["Nonce", [14.8, "7"]],
            ["Requests", [0, "1"], [3, "2"], [6, "3"], [9, "4"], [12, "5"], [18, "6"]],
          ],
        },
        names: ["Chain", "Watch", "Read", "Code", "Nonce", "Sign", "Hash"],
        steps: [
          ["Transport", "Check mainnet’s chain ID before the first subscription.", "eth_chainId"],
          [
            "Program",
            "`Block.watch` opens a `newHeads` subscription. The node acknowledges it with ID `0x7`.",
            "Subscribe newHeads",
          ],
          [
            "Program",
            "Once the subscription is open, read the current block. Here the bot starts at block 104.",
            "Read latest head",
          ],
          [
            "Node",
            "Say once, before the first send, that there is a contract at `ORACLE`.",
            "eth_getCode",
          ],
          ["Node", "Give the signer its starting nonce from the pending count.", "Pending nonce"],
          [
            "Signer",
            "Sign `set(head.number)` locally with the supplied gas and fees.",
            "Sign set(head.number)",
          ],
          [
            "Node",
            "Accept the signed bytes. `Tx.submit` returns without a receipt.",
            "Submission hash",
          ],
        ],
      },
      {
        label: "Next block",
        summary: "Reuse the open socket and the next nonce to submit with one request.",
        exchange: {
          moves: [
            [0, "push", "← New head", "#105"],
            [1.55, "local", "Bot", "head.number"],
            [3, "local", "Oracle", "set(105n)"],
            [4.4, "local", "Gas limit", "200_000n"],
            [6, "local", "Local nonce", "7 → 8"],
            [7.4, "sign", "Sign locally", "Nonce 8"],
            [9, "send", "Submit →", "Signed bytes"],
            [10.45, "receive", "← Tx hash", "0xd8…4b"],
          ],
          slots: [
            ["Head", [0, "#104"], [1.4, "#105"]],
            ["Nonce", [7.2, "8"]],
            ["Requests", [0, "0"], [9, "1"]],
          ],
        },
        names: ["Head", "Build", "Sign", "Send"],
        steps: [
          ["Node", "Push the next head over the open WebSocket.", "New head"],
          [
            "Program",
            "Build `set(head.number)` with `gas: 200_000n` and both fee fields.",
            "set(head.number)",
          ],
          ["Signer", "Take the next nonce locally and sign without estimates.", "Sign next nonce"],
          [
            "Node",
            "`eth_sendRawTransaction` is the only request for this submission.",
            "eth_sendRawTransaction",
          ],
        ],
      },
    ],
  },
  "guides/indexer": {
    question: "Which block should the indexer read next?",
    paths: [
      {
        label: "64 confirmations",
        summary: "Save only deposits that are at least 64 blocks deep.",
        demo: {
          api: "Ev.pages → store.save(page)",
          moves: [
            ["store", "19_000_000n", "Cursor", "19000000"],
            ["pack", ["19000067", "− 64"], "Through", "19000003"],
            ["Node", "19000000…03", "Deposits", "2"],
            ["store", "19000003 + 1", "Cursor", "19000004"],
          ],
        },
        names: ["Cursor", "Depth", "Fetch", "Save"],
        steps: [
          [
            "Program",
            "Start `Ev.pages` at `fromBlock` when nothing was saved, and after the last page otherwise.",
            "Block 19,000,000",
          ],
          ["Program", "Stop each range at least 64 blocks behind the current head.", "Head − 64"],
          [
            "Node",
            "Return the vault’s deposit logs and the hash of the range’s last block.",
            "Logs · hash",
          ],
          [
            "Program",
            "Save the events and where the page ends together, even for an empty page.",
            "Save the page",
          ],
        ],
      },
      {
        label: "Live reorg",
        summary: "Replace saved deposits when a different branch becomes canonical.",
        demo: {
          api: "Ev.pages → replace deposits",
          moves: [
            ["fork", ["103", "104a", "104b"], "Tip", "104b"],
            ["select", ["103", "104a"], "Ancestor", "103"],
            ["test", ["104a", "104b"], "Deposits", "0", true],
            ["store", "104b · 3 logs", "Deposits", "3"],
          ],
        },
        names: ["Reorg", "Ancestor", "Trim", "Replace"],
        steps: [
          [
            "Chain",
            "A short reorg replaces blocks the fast indexer already saved.",
            "Blocks replaced",
          ],
          [
            "Program",
            "`Ev.pages` finds the common ancestor and starts again after it.",
            "Common ancestor",
          ],
          [
            "Program",
            "Keep only deposits from blocks before `page.fromBlock`.",
            "Trim old deposits",
          ],
          ["Program", "Save the replacement events, and where the page ends.", "Save replacements"],
        ],
      },
      {
        label: "Restart",
        summary: "Go on after the last saved page that is still on the chain.",
        demo: {
          api: "Ev.pages → after: store.ends",
          moves: [
            ["Node", "#20000000", "Hash", "0xbe…ef"],
            ["test", ["0xab…cd", "0xbe…ef"], "Next page", "19999999", true],
            ["store", "4 new logs", "Deposits", "4"],
          ],
        },
        names: ["Compare", "Rewind", "Replace"],
        steps: [
          ["Node", "Return the block where the last saved page ended.", "End of last page"],
          [
            "Program",
            "Its hash is not the one saved. The page before it ended at 19,999,998, which is still on the chain.",
            "Page before it",
          ],
          [
            "Program",
            "Replace saved deposits from the first new page’s `fromBlock` onward.",
            "Replace deposits",
          ],
        ],
      },
    ],
  },
  "guides/coinbase-wallet": {
    question: "What happens between the click and the wallet's answer?",
    paths: [
      {
        label: "Connect",
        summary: "Open the popup in the click, agree on a key, and get the account.",
        demo: {
          api: "Connection.connect → popup",
          moves: [
            ["test", ["window.open", "in the click"], "Popup", "Open"],
            ["Wallet", "public key", "Key", "shared"],
            ["Wallet", "wallet_connect", "Account", "0xf39f…2266"],
            ["Store", "keys + account", "Key", "kept"],
          ],
        },
        names: ["Open", "Agree", "Approve", "Keep"],
        steps: [
          [
            "Program",
            "Call `window.open` in the click, before anything is waited for.",
            "window.open",
          ],
          ["Wallet", "Say `PopupLoaded`, then exchange public keys with the page.", "handshake"],
          ["Wallet", "The user approves `wallet_connect` with their passkey.", "wallet_connect"],
          ["Service", "Keep the keys and the account in the `KeyValueStore`.", "Store session"],
        ],
      },
      {
        label: "Blocked",
        summary: "Wait for a click when the browser refuses the popup, then go on.",
        demo: {
          api: "CoinbaseWallet.blocked → open",
          moves: [
            ["test", ["window.open", "a click"], "Popup", "Blocked", true],
            ["wait", "blocked.open", "Popup", "Open"],
            ["Wallet", "eth_sendTransaction", "Tx", "0xa1…7e"],
          ],
        },
        names: ["Refused", "Click", "Send"],
        steps: [
          [
            "Program",
            "The browser refuses a popup that comes too long after the click.",
            "Popup blocked",
          ],
          [
            "Program",
            "`blocked` gives the request. The user clicks, and `open` runs.",
            "blocked.open",
          ],
          ["Wallet", "The user approves the same request in the popup.", "eth_sendTransaction"],
        ],
      },
    ],
  },
  "guides/inside-a-wallet": {
    question: "Who picks the wallet when the page opens inside one?",
    paths: [
      {
        label: "First visit",
        summary: "Connect the wallet the page runs inside, as the page opens.",
        demo: {
          api: "Connection.reconnect → host",
          moves: [
            ["select", ["host", "last wallet"], "Wallet", "host"],
            ["Wallet", "eth_accounts", "Accounts", "[]"],
            ["Wallet", "accounts?", "Accounts", "0xf39f…2266"],
            ["Wallet", "eth_chainId", "Chain", "0x1"],
          ],
        },
        names: ["Find", "Ask", "Prompt", "Connect"],
        steps: [
          ["Program", "Find the wallet with `host: true` and set `connecting`.", "Find host"],
          [
            "Wallet",
            "Answer `eth_accounts` with `[]`: this page is new to the wallet.",
            "eth_accounts → []",
          ],
          [
            "Wallet",
            "Prompt with `eth_requestAccounts`, and the user approves.",
            "eth_requestAccounts",
          ],
          ["Wallet", "Answer `eth_chainId`. The state is `connected`.", "Connected"],
        ],
      },
      {
        label: "Refused",
        summary: "Remember the wallet the user said no to, and do not ask it again.",
        demo: {
          api: "Connection.reconnect → 4001",
          moves: [
            ["Wallet", "accounts?", "Answer", "4001", true],
            ["store", "host", "Left", "host"],
            ["test", ["host", "left"], "Next visit", "No prompt"],
          ],
        },
        names: ["Prompt", "Keep", "Reopen"],
        steps: [
          ["Wallet", "The user refuses `eth_requestAccounts`.", "4001"],
          ["Program", "Set `disconnected`, with the wallet as `left`.", "State: disconnected"],
          [
            "Program",
            "With the state in a cookie, `reconnect` finds the host in `left`. It asks nothing until a click.",
            "Wait for a click",
          ],
        ],
      },
    ],
  },
  "guides/multi-chain": {
    question: "Which chain handles each USDC read and the transfer?",
    paths: [
      {
        label: "Two balances",
        summary: "Read the same account on Ethereum and Base in parallel.",
        demo: {
          api: "Effect.all → balanceOf(me) × 2",
          moves: [
            ["pack", ["USDC · ETH", "USDC · Base"], "USDC", "2 reads"],
            ["both", "balanceOf + chainId", "Replies", "3 · 7"],
            ["test", ["1", "8453"], "Chain IDs", "Right"],
            ["pack", ["3 USDC", "7 USDC"], "USDC", "[3, 7]"],
          ],
        },
        names: ["Group", "Read", "Chains", "Return"],
        steps: [
          [
            "Program",
            "Run both `balanceOf(me)` reads together, one per USDC address.",
            "Two balanceOf reads",
          ],
          [
            "Node",
            "Mainnet and Base each run their own `eth_call`. The first request to each takes `eth_chainId` with it.",
            "eth_call × 2",
          ],
          [
            "Transport",
            "Give each balance once its node said the right chain. It is not asked again.",
            "Check chain IDs",
          ],
          [
            "Program",
            "`Effect.all` returns `[held, heldOnBase]` in input order.",
            "[held, heldOnBase]",
          ],
        ],
      },
      {
        label: "Send on Base",
        summary: "Switch the wallet to Base before requesting a payment.",
        demo: {
          api: "Transport.on(base) → Tx.send",
          moves: [
            ["store", "1000000n", "Target", "Base"],
            ["Wallet", "switch 1→8453", "Wallet", "Base"],
            ["Wallet", "eth_chainId", "Wallet", "8453"],
            ["Wallet", "send 1 USDC", "Payment", "0x9f…1a"],
            ["Base", "0x9f…1a", "Payment", "Mined"],
          ],
        },
        names: ["Select", "Switch", "Verify", "Submit", "Receipt"],
        steps: [
          [
            "Program",
            "`Transport.on(base)` targets the transfer of `1_000_000n` units.",
            "Transport.on(base)",
          ],
          [
            "Wallet",
            "`eth_chainId` reports mainnet, so the user gets a switch prompt.",
            "Mainnet → Base",
          ],
          [
            "Signer",
            "After the switch, check that the wallet now reports chain `8453`.",
            "Verify chain 8453",
          ],
          ["Wallet", "Approve `eth_sendTransaction` and return the hash.", "eth_sendTransaction"],
          [
            "Node",
            "The Base node returns the receipt once the transaction is mined.",
            "Base receipt",
          ],
        ],
      },
      {
        label: "No switch",
        summary: "Keep the wallet on Ethereum and see the Base payment fail its chain check.",
        demo: {
          api: 'Signer.wallet → onWrongChain: "fail"',
          moves: [
            ["store", "Base", "Target", "8453"],
            ["Wallet", "eth_chainId", "Wallet", "1"],
            ["test", ["1", "8453"], "Switch", "No prompt", true],
          ],
        },
        names: ["Check", "Chain", "Mismatch"],
        steps: [
          ["Program", 'Request a Base transfer with `onWrongChain: "fail"`.', "Strict chain check"],
          ["Wallet", "`eth_chainId` reports mainnet.", "Mainnet: 0x1"],
          [
            "Program",
            "Handle `ChainMismatch` with “Switch your wallet to Base”. No prompt opens.",
            "ChainMismatch",
          ],
        ],
      },
    ],
  },
  "guides/names": {
    question: "How does the recipient field turn a name into an address?",
    paths: [
      {
        label: "Mainnet",
        summary: "Resolve `vitalik.eth` through the ENS resolver on Ethereum.",
        demo: {
          api: 'Ens.address("Vitalik.ETH")',
          moves: [
            ["decode", "Vitalik.ETH", "Name", "vitalik.eth"],
            ["Mainnet", "vitalik.eth", "Record", "0xd8dA…6045"],
            ["decode", "0xd8dA…6045", "Found", "true"],
          ],
        },
        names: ["Name", "Resolve", "Address"],
        steps: [
          [
            "Program",
            "`Ens.address` normalises `Vitalik.ETH` to `vitalik.eth` locally.",
            "vitalik.eth",
          ],
          [
            "Node",
            "One `eth_call` asks the Universal Resolver on mainnet for the address.",
            "Universal Resolver",
          ],
          [
            "Program",
            "`recipient` unwraps `Option.some` and returns `{ found: true, address }`.",
            "Address found",
          ],
        ],
      },
      {
        label: "Gateway",
        summary: "Ask a gateway for an offchain record, then verify its answer onchain.",
        demo: {
          api: 'Ens.address("jesse.base.eth")',
          moves: [
            ["Node", "jesse.base.eth", "Lookup", "Offchain"],
            ["Gateway", "GET record", "Answer", "0xab…42"],
            ["Node", "verify 0xab…42", "Answer", "Verified"],
            ["decode", "Verified", "Found", "true"],
          ],
        },
        names: ["Lookup", "Gateway", "Verify", "Address"],
        steps: [
          [
            "Node",
            "The lookup for `jesse.base.eth` reverts with `OffchainLookup`.",
            "OffchainLookup",
          ],
          [
            "Service",
            "The resolver’s gateway answers an HTTP request with record data.",
            "Gateway response",
          ],
          [
            "Node",
            "Another `eth_call` checks that answer through the Universal Resolver.",
            "Verify via eth_call",
          ],
          [
            "Program",
            "Decode the verified result before returning the address.",
            "Verified address",
          ],
        ],
      },
      {
        label: "No record",
        summary: "Handle a name with no address record as an empty result.",
        demo: {
          api: "Ens.address → Option.none()",
          moves: [
            ["Node", "addr(node)", "Record", "0x"],
            ["decode", "0x", "Option", "None"],
            ["store", "None", "Found", "false"],
          ],
        },
        names: ["Empty", "Decode", "Return"],
        steps: [
          ["Node", "The resolver returns an empty address record.", "Empty record"],
          [
            "Program",
            "`Ens.address` succeeds with `Option.none()` rather than failing.",
            "Option.none()",
          ],
          [
            "Program",
            "`recipient` returns `found: false` and “This name has no address”.",
            "found: false",
          ],
        ],
      },
    ],
  },
  "guides/nonces": {
    question: "How do 20 concurrent transfers avoid using the same nonce?",
    paths: [
      {
        label: "Serial sends",
        summary: "Send 20 transfers using one starting nonce and a local counter.",
        demo: {
          api: "Tx.send × 20",
          moves: [
            ["queue", ["T1", "T2", "…20"], "Queued", "20"],
            ["Node", "pending count", "Start", "7"],
            ["queue", ["7", "8", "…26"], "Hashes", "20"],
            ["Node", "20 receipts", "Queued", "0"],
          ],
        },
        names: ["Prepare", "Pending", "Assign", "Hashes"],
        steps: [
          [
            "Program",
            "Start 20 transfers. Each estimates fees and gas before taking the lock.",
            "20 transfers",
          ],
          [
            "Node",
            'One `eth_getTransactionCount(account, "pending")` gives `n`.',
            "Pending nonce: n",
          ],
          [
            "Signer",
            "Sign and submit one transfer at a time, using `n` through `n + 19`.",
            "Nonces n…n+19",
          ],
          [
            "Program",
            "Wait for each receipt outside the lock and return the 20 hashes.",
            "20 hashes",
          ],
        ],
      },
      {
        label: "Nonce too low",
        summary: "Check the original hash before deciding whether to refresh the nonce.",
        demo: {
          api: "Signer.Nonces.serial → retry",
          moves: [
            ["Node", "nonce 7", "Attempt", "Too low", true],
            ["Node", "find 0xa1…7e", "Lookup", "null"],
            ["decode", "null", "Lookup", "Unknown"],
            ["Node", "retry nonce 8", "Attempt", "0xd8…4b"],
          ],
        },
        names: ["Conflict", "Lookup", "Miss", "Refresh"],
        steps: [
          ["Node", "Reject a submission because its nonce is too low.", "Nonce too low"],
          [
            "Signer",
            "Ask `eth_getTransactionByHash` in case this transaction already arrived.",
            "eth_getTransactionByHash",
          ],
          ["Node", "Return `null` because the hash is unknown.", "Unknown hash"],
          [
            "Signer",
            "Read the count again, sign with the new nonce and retry once.",
            "Refresh nonce",
          ],
        ],
      },
      {
        label: "No reply",
        summary: "Retry the same signed bytes when the node’s reply goes missing.",
        demo: {
          api: "Tx.send → Tx.wait",
          moves: [
            ["Node", "0x02…ab", "Reply", "Timeout", true],
            ["store", "0x02…ab", "Nonce", "7"],
            ["Node", "0x02…ab", "Reply", "Known"],
            ["Node", "0x9f…1a", "Receipt", "#105"],
          ],
        },
        names: ["Timeout", "Resend", "Known", "Wait"],
        steps: [
          ["Transport", "No reply came back. The signed transfer may have arrived.", "No reply"],
          [
            "Signer",
            "Resend the same signed bytes, keeping the nonce and hash unchanged.",
            "Resend same bytes",
          ],
          [
            "Node",
            "An “already known” reply means the node has this transaction.",
            "Already known",
          ],
          ["Program", "`Tx.send` waits for its receipt, not another signature.", "Await receipt"],
        ],
      },
    ],
  },
  "guides/simulation": {
    question: "How can a deposit see an approval that was never sent?",
    paths: [
      {
        label: "Override",
        summary: "Try an approval and a deposit together without changing the allowance.",
        demo: {
          api: "Tx.simulate(calls, { from: user })",
          moves: [
            ["pack", ["approve", "deposit"], "Trial", "2 calls"],
            ["Node", "code + trial", "Code", "0x"],
            ["queue", ["+100", "−100"], "Trial", "100n shares"],
            ["decode", "0x01…64", "Trial", "[true,100n]"],
            ["test", ["allowance", "0"], "On chain", "0 shares"],
          ],
        },
        names: ["Pack", "Request", "Execute", "Results", "State"],
        steps: [
          [
            "Program",
            "Pack `approve` and `deposit` for 100 USDC with `from: user`.",
            "Pack both calls",
          ],
          [
            "Program",
            "Request `eth_getCode` alongside an `eth_call` with temporary sender code.",
            "eth_getCode + eth_call",
          ],
          [
            "Node",
            "The executor runs the approval first. The deposit sees its allowance.",
            "Approve → deposit",
          ],
          [
            "Program",
            "The sender had no code, so use the result: `[approved, shares]`.",
            "[approved, shares]",
          ],
          ["Chain", "The real allowance and share balance never changed.", "Allowance unchanged"],
        ],
      },
      {
        label: "Sender has code",
        summary: "Use the node’s simulator when the sender already has code.",
        demo: {
          api: "Tx.simulate → eth_simulateV1",
          moves: [
            ["Node", "getCode(user)", "Code", "0x60…80"],
            ["test", ["0x60…80", "0x"], "Trial", "Dropped", true],
            ["Node", "simulate × 2", "Result", "2 OK"],
            ["decode", "2 OK", "Result", "2 limits"],
          ],
        },
        names: ["Code", "Discard", "Simulate", "Results"],
        steps: [
          [
            "Node",
            "`eth_getCode` finds code at `user` alongside the trial `eth_call`.",
            "Sender has code",
          ],
          [
            "Program",
            "Discard the trial result because the override replaced that code.",
            "Discard override",
          ],
          [
            "Node",
            "`eth_simulateV1` runs both calls in order with the sender’s own code.",
            "eth_simulateV1",
          ],
          [
            "Program",
            "Decode both results and a gas limit per call. Nothing is signed.",
            "Results · gas",
          ],
        ],
      },
      {
        label: "Gas limits",
        summary: "Measure both calls in execution order for a later send.",
        demo: {
          api: 'Tx.simulate → method: "simulateV1"',
          moves: [
            ["pack", ["approve", "deposit"], "Calls", "2"],
            ["Node", "simulate × 2", "Gas used", "46k · 80k"],
            ["decode", "46k · 80k", "Limits", "2"],
          ],
        },
        names: ["Select", "Simulate", "Limits"],
        steps: [
          [
            "Program",
            '`method: "simulateV1"` skips the code check and the override.',
            "Force simulateV1",
          ],
          [
            "Node",
            "One `eth_simulateV1` measures the approval and then the deposit.",
            "eth_simulateV1",
          ],
          [
            "Program",
            "`limits` returns the two gas limits in call order for a later send.",
            "Two gas limits",
          ],
        ],
      },
    ],
  },
  "guides/sign-in": {
    question: "What opens the session?",
    paths: [
      {
        label: "Sign in",
        summary: "The user signs, and the server answers with a cookie.",
        demo: {
          api: "the button of SignIn.tsx",
          app: "Browser",
          moves: [
            ["Server", "POST /api/nonce", "Nonce", "9f2c…d354"],
            ["Wallet", "message", "Signature", "0x4b1d…1c"],
            ["Server", "POST /api/session", "Session", "Cookie"],
          ],
        },
        names: ["Nonce", "Sign", "Session"],
        steps: [
          ["Service", "The server gives a nonce, and keeps it.", "POST /api/nonce"],
          ["Wallet", "The user reads the message and signs it.", "personal_sign"],
          [
            "Service",
            "The server checks what was signed, and opens a session.",
            "POST /api/session",
          ],
        ],
      },
      {
        label: "On the server",
        summary: "What `session.ts` does with the message.",
        demo: {
          api: "Siwe.verify → open(address)",
          app: "Server",
          moves: [
            ["test", ["example.com", "example.com"], "Checks", "Domain"],
            ["test", ["0xf39f…2266", "0xf39f…2266"], "Checks", "Signed"],
            ["store", "9f2c…d354", "Nonce", "Taken"],
            ["pack", "0xf39f…2266", "Session", "Cookie"],
          ],
        },
        names: ["Domain", "Account", "Nonce", "Session"],
        steps: [
          ["Program", "The message is for this site, and in time.", "Domain · times"],
          ["Program", "The account it names signed it.", "Address match"],
          ["Service", "The nonce was there: it is taken.", "take(nonce)"],
          ["Program", "A session opens for the account.", "Set-Cookie"],
        ],
      },
      {
        label: "Smart wallet",
        summary: "The account is a contract, so the server asks its node.",
        demo: {
          api: "Siwe.verify → open(address)",
          app: "Server",
          moves: [
            ["store", "9f2c…d354", "Nonce", "Kept"],
            ["Node", "validator", "Contract", "Signed"],
            ["store", "9f2c…d354", "Nonce", "Taken"],
            ["pack", "0x5afe…01", "Session", "Cookie"],
          ],
        },
        names: ["Nonce", "Ask", "Take", "Session"],
        steps: [
          ["Service", "The server gives a nonce, and the user signs it.", "POST /api/nonce"],
          ["Node", "No key matches: one `eth_call` asks the contract.", "Validator eth_call"],
          ["Service", "The nonce was there: it is taken.", "take(nonce)"],
          ["Program", "A session opens for the contract.", "Set-Cookie"],
        ],
      },
      {
        label: "Refused",
        summary: "The user closes the prompt.",
        demo: {
          api: "the button of SignIn.tsx",
          app: "Browser",
          moves: [
            ["Server", "POST /api/nonce", "Nonce", "9f2c…d354"],
            ["Wallet", "message", "Signature", "4001", true],
            ["store", "Refused", "Button", "Says so", true],
          ],
        },
        names: ["Nonce", "Refuse", "Show"],
        steps: [
          ["Service", "The server gives a nonce, and keeps it for 10 minutes.", "POST /api/nonce"],
          ["Wallet", "The user says no.", "User refusal"],
          ["Program", "The page shows the message of `SignerRejected`.", "SignerRejected"],
        ],
      },
    ],
  },
  "guides/ssr": {
    question: "When does the account in the first HTML become a connected account?",
    paths: [
      {
        label: "Reconnect",
        summary: "Show the saved account while the browser checks it with the wallet.",
        demo: {
          api: "Connection.layer → reconnect",
          moves: [
            ["decode", "cookie", "Address", "0xf39f…2266"],
            ["store", "0xf39f…2266", "Session", "Waiting"],
            ["Wallet", "eth_accounts", "Address", "0x7099…79C8"],
            ["test", ["account B", "chain 1"], "Session", "Connected"],
            ["store", "0x7099…79C8", "Cookie", "Account B"],
          ],
        },
        names: ["Cookie", "Hydrate", "Check", "Confirm", "Sync"],
        steps: [
          [
            "Program",
            "The server shows the cookie’s unverified account as `reconnecting`.",
            "Cookie hint",
          ],
          [
            "Program",
            "The browser renders the same `initial` state and waits for that wallet.",
            "Hydrate initial state",
          ],
          [
            "Wallet",
            "Answer `eth_accounts`, then `eth_chainId`, without prompting.",
            "Accounts · chain",
          ],
          [
            "Program",
            "Show `connected` with the wallet’s current account, even if it changed.",
            "Account confirmed",
          ],
          [
            "Program",
            "`Connection.changes` keeps the cookie in sync with the wallet.",
            "Sync cookie",
          ],
        ],
      },
      {
        label: "Wallet missing",
        summary: "See what happens when the saved wallet never announces itself.",
        demo: {
          api: "Connection.layer → reconnect",
          moves: [
            ["decode", "cookie", "Session", "Waiting"],
            ["wait", "2 s", "Wallet", "Missing", true],
            ["store", '{"v":1}', "Session", "Offline"],
          ],
        },
        names: ["Restore", "Timeout", "Close"],
        steps: [
          [
            "Program",
            "The cookie names a wallet, so the first render shows `reconnecting`.",
            "Reconnecting",
          ],
          [
            "Program",
            "No matching wallet announces itself within the default 2 seconds.",
            "2-second timeout",
          ],
          [
            "Program",
            '`reconnect` settles on `disconnected`. The cookie now holds `{"v":1}`.',
            "Disconnected",
          ],
        ],
      },
    ],
  },
  "guides/testing": {
    question: "How does the test prove whether the payment went through?",
    paths: [
      {
        label: "Approve",
        summary: "Check that a 1 wei payment reaches Bob on a fresh test node.",
        demo: {
          api: "TestWallet → pay(bob)",
          moves: [
            ["Anvil", "fund Alice", "Sender", "Alice"],
            ["Wallet", "Bob · 1 wei", "Payment", "0x9f…1a"],
            ["Anvil", "0x9f…1a", "Payment", "Mined"],
            ["test", ["+1 wei", "+1 wei"], "Assert", "Passed"],
          ],
        },
        names: ["Start", "Send", "Mine", "Assert"],
        steps: [
          [
            "Program",
            "Start a fresh Anvil node and give `TestWallet` Alice’s account.",
            "Fresh Anvil",
          ],
          [
            "Wallet",
            "Approve `pay(bob)` and forward `eth_sendTransaction` to Anvil.",
            "eth_sendTransaction",
          ],
          ["Node", "Mine the 1 wei payment and return a successful receipt.", "Mine 1 wei"],
          [
            "Program",
            'Assert `"paid"` and check that Bob’s balance rose by 1 wei.',
            "Assert balance",
          ],
        ],
      },
      {
        label: "Refuse",
        summary: "Decline the same payment and verify that Alice’s nonce stays at zero.",
        demo: {
          api: "TestWallet.make({ …, approve: … })",
          moves: [
            ["store", "false", "Approve", "false"],
            ["Wallet", "Bob · 1 wei", "Error", "4001", true],
            ["decode", "4001", "Error", "Refused"],
            ["Anvil", "pending count", "Nonce", "0"],
          ],
        },
        names: ["Refuse", "Error", "Handle", "Assert"],
        steps: [
          [
            "Program",
            "On a fresh node, give `TestWallet` an `approve` that answers `false`.",
            "Refuse prompts",
          ],
          ["Wallet", "Return error `4001` without forwarding the transaction.", "Error 4001"],
          ["Program", '`pay` catches `SignerRejected` and returns `"refused"`.', "SignerRejected"],
          ["Node", "Alice’s pending transaction count is still zero.", "Pending count: 0"],
        ],
      },
      {
        label: "Reorg",
        summary: "Replace the payment’s block and look up its receipt again.",
        demo: {
          api: "AnvilNode.reorg(1)",
          moves: [
            ["store", "0x9f…1a", "Receipt", "#105"],
            ["Anvil", "rollback 1", "Height", "104"],
            ["fork", ["104", "105a", "105b"], "Height", "105"],
            ["Anvil", "0x9f…1a", "Receipt", "null"],
          ],
        },
        names: ["Receipt", "Reorg", "Mine", "Check"],
        steps: [
          ["Program", "Keep the receipt of a payment in the latest block.", "Payment receipt"],
          [
            "Node",
            "`AnvilNode.reorg(1)` rolls back that block and advances the clock.",
            "AnvilNode.reorg(1)",
          ],
          ["Node", "Mine an empty block at the same height with a different hash.", "Empty block"],
          [
            "Program",
            "Looking up the original transaction’s receipt now gives `null`.",
            "Receipt: null",
          ],
        ],
      },
    ],
  },
  "guides/send-errors": {
    question: "How does the button know why the send failed?",
    paths: [
      {
        label: "Not enough ETH",
        summary: "The wallet passes on the node’s words, and `reason` names what they mean.",
        demo: {
          api: "Tx.submit(deposit)",
          moves: [
            ["Wallet", "deposit 100", "Answer", "-32603", true],
            ["test", ["no funds", "known text"], "Match", "true"],
            ["decode", "-32603", "Reason", "Funds"],
          ],
        },
        names: ["Send", "Match", "Reason"],
        steps: [
          [
            "Wallet",
            "MetaMask signs, the node refuses, and MetaMask answers `-32603` with the node’s words.",
            "eth_sendTransaction",
          ],
          [
            "Program",
            "The code says nothing, so the words are compared with those of the known clients.",
            "insufficient funds",
          ],
          [
            "Program",
            'Fail with `SignerError`, reason `"InsufficientFunds"`. `cause` keeps the answer.',
            "InsufficientFunds",
          ],
        ],
      },
      {
        label: "Already asking",
        summary: "A window is open in the wallet, so a second request is not shown.",
        demo: {
          api: "Connection.connect(wallet)",
          moves: [
            ["Wallet", "accounts", "Answer", "-32002", true],
            ["decode", "-32002", "Reason", "Pending"],
          ],
        },
        names: ["Ask", "Reason"],
        steps: [
          [
            "Wallet",
            "MetaMask already shows a connection. It answers `-32002` to the second one.",
            "eth_requestAccounts",
          ],
          [
            "Program",
            'Fail with `SignerError`, reason `"RequestPending"`: tell the person to open the wallet.',
            "RequestPending",
          ],
        ],
      },
      {
        label: "Before the click",
        summary: "Measure the cost first, and compare it with what the account holds.",
        demo: {
          api: "Tx.estimate + Call.balance",
          moves: [
            ["Node", "estimate", "Max fee", "0.002"],
            ["Node", "balance", "Balance", "0.001"],
            ["test", ["0.001", "0.002"], "Enough", "false", true],
          ],
        },
        names: ["Cost", "Balance", "Compare"],
        steps: [
          [
            "Node",
            "`Tx.estimate` gives the most the deposit can cost, also when the account cannot pay.",
            "Tx.estimate",
          ],
          ["Node", "`Call.balance` reads the ether the account holds.", "Call.balance"],
          [
            "Program",
            "The balance is too low: the page says so, and the wallet is never opened.",
            "0.001 < 0.002",
          ],
        ],
      },
    ],
  },
  "guides/no-eth": {
    question: "How does a person with no ETH pay?",
    paths: [
      {
        label: "Through their wallet",
        summary: "Their wallet asks a route of yours who pays, and the answer is you.",
        demo: {
          api: "Tx.send(call, { capabilities })",
          moves: [
            ["Wallet", "100 USDC + sponsor", "Payment", "Asked"],
            ["Your server", "Who pays the gas?", "Sponsor", "You"],
            ["Your server", "Sign that you pay", "Sponsor", "Signed"],
            ["Wallet", "Confirm", "Payment", "Paid"],
          ],
        },
        names: ["Submit", "Ask", "Sponsor", "Confirm"],
        steps: [
          ["Wallet", "It is given the transfer, and the URL of your route.", "wallet_sendCalls"],
          [
            "Service",
            "Your route checks the ticket, and passes the question on to your paymaster.",
            "pm_getPaymasterStubData",
          ],
          [
            "Service",
            "Once the gas is known, the paymaster signs that it pays.",
            "pm_getPaymasterData",
          ],
          [
            "Wallet",
            "The person confirms. They pay 100 USDC, and no fee.",
            "wallet_getCallsStatus",
          ],
        ],
      },
      {
        label: "With a passkey",
        summary: "An account of your app asks the same service, with no wallet between.",
        demo: {
          api: "SmartAccount.sponsored → Tx.send",
          moves: [
            ["pack", "transfer 100", "Operation", "1 call"],
            ["Paymaster", "Sign that you pay", "Sponsor", "Signed"],
            ["sign", "finger or face", "Operation", "Signed"],
            ["Bundler", "Send the operation", "Payment", "100 USDC"],
          ],
        },
        names: ["Call", "Sponsor", "Owner", "Send"],
        steps: [
          ["Program", "Encode the transfer. The account holds no ETH.", "Encode the call"],
          ["Service", "The paymaster signs that it pays for this one.", "pm_getPaymasterData"],
          ["Signer", "The person confirms with a finger or a face.", "Passkey"],
          ["Service", "The bundler puts it in a block.", "eth_sendUserOperation"],
        ],
      },
      {
        label: "Nobody can",
        summary:
          "The wallet takes no paymaster and the account has no ETH: the page says it first.",
        demo: {
          api: "way(payment, me)",
          moves: [
            ["Wallet", "Capabilities?", "Paymaster", "None", true],
            ["Node", "Estimate the gas", "Needed", "0.00002 ETH"],
            ["Node", "Balance?", "Balance", "0"],
            ["test", ["0", "0.00002"], "Balance", "Too low", true],
          ],
        },
        names: ["Ask", "Estimate", "Balance", "Say it"],
        steps: [
          [
            "Wallet",
            "It does not say that it takes a `paymasterService`.",
            "wallet_getCapabilities",
          ],
          ["Node", "`Tx.estimate` gives the most the payment can cost.", "Tx.estimate"],
          ["Node", "`Call.balance` reads the ETH of the account.", "Call.balance"],
          ["Program", "The page says how much ETH is missing, and on which chain.", "missing"],
        ],
      },
    ],
  },
  "guides/send-once": {
    question: "Why does a second click not pay twice?",
    paths: [
      {
        label: "Two clicks",
        summary: "One click holds the lock, so the other never reaches the wallet.",
        demo: {
          api: "payOnce(order, call)",
          moves: [
            ["store", "asked", "Kept", "asked"],
            ["Wallet", "pay 100", "Payment", "0xa1…7e"],
            ["test", ["click 2", "lock free"], "Click 2", "Busy", true],
            ["Node", "0xa1…7e", "Payment", "Paid"],
          ],
        },
        names: ["Keep", "Ask", "Click 2", "Receipt"],
        steps: [
          [
            "Program",
            "The first click takes the lock, and keeps that the wallet is about to be asked.",
            '"asked"',
          ],
          ["Wallet", "The person signs. The hash is kept as soon as it comes.", "Tx.submit"],
          ["Program", "The second click finds the lock taken. It asks nobody.", "Busy"],
          ["Node", "The payment is in a block: the order is kept as paid.", "Tx.wait"],
        ],
      },
      {
        label: "A reload",
        summary: "The next visit waits for the hash the last one kept.",
        demo: {
          api: "payOnce(order, call)",
          moves: [
            ["decode", "storage", "Pending", "0xa1…7e"],
            ["Node", "0xa1…7e", "Payment", "Paid"],
            ["store", "paid", "Kept", "paid"],
          ],
        },
        names: ["Restore", "Receipt", "Keep"],
        steps: [
          ["Program", "The page finds a pending payment for this order.", "Tx.fromJson"],
          ["Node", "It waits for its receipt. The wallet is not opened.", "Tx.wait"],
          ["Program", "Later visits show that the order is paid.", '"paid"'],
        ],
      },
      {
        label: "No answer",
        summary: "The wallet was asked, and said nothing. Only the person can tell.",
        demo: {
          api: "payOnce(order, call)",
          moves: [
            ["Wallet", "pay 100", "Answer", "none", true],
            ["store", "asked", "Kept", "asked"],
            ["store", "asked", "Next", "Ask the user"],
          ],
        },
        names: ["Ask", "Give up", "Look"],
        steps: [
          ["Wallet", "Its window stays open for two minutes.", "eth_sendTransaction"],
          [
            "Program",
            "The page stops waiting. The window may still be signed, so the mark stays.",
            "Unsure",
          ],
          [
            "Program",
            "The person looks in their wallet, and says whether the payment is there.",
            "Ask the user",
          ],
        ],
      },
    ],
  },
  "guides/transaction-button": {
    question: "Why does the deposit button need one click or two?",
    paths: [
      {
        label: "One click",
        summary: "Submit both calls in one wallet prompt and track the batch ID.",
        demo: {
          api: "Tx.plan → wallet_sendCalls",
          moves: [
            ["Wallet", "capabilities", "Atomic", "true"],
            ["pack", ["approve", "deposit"], "Rows", "1"],
            ["Wallet", "sendCalls", "Batch", "ID 0x7"],
            ["Wallet", "status 0x7", "Batch", "0xa1…7e"],
            ["Node", "0xa1…7e", "Batch", "Done"],
          ],
        },
        names: ["Check", "Group", "Submit", "Poll", "Receipt"],
        steps: [
          [
            "Wallet",
            "`wallet_getCapabilities` reports support for atomic batches.",
            "wallet_getCapabilities",
          ],
          ["Program", "`Tx.plan` gives one row: `approve + deposit`.", "approve + deposit"],
          [
            "Wallet",
            "On click, confirm the chain and return a batch ID from `wallet_sendCalls`.",
            "wallet_sendCalls",
          ],
          [
            "Program",
            "Save `pending`. `Tx.wait` gets hashes via `wallet_getCallsStatus`.",
            "wallet_getCallsStatus",
          ],
          [
            "Node",
            "Return the successful receipt so the button can mark the row `done`.",
            "Batch receipt",
          ],
        ],
      },
      {
        label: "Two clicks",
        summary: "Wait for the approval to land before enabling the deposit button.",
        demo: {
          api: "Tx.plan → Tx.submit × 2",
          moves: [
            ["queue", ["approve", "deposit"], "Rows", "2"],
            ["Wallet", "approve", "Approval", "0xa1…7e"],
            ["Node", "0xa1…7e", "Approval", "Done"],
            ["Wallet", "deposit", "Deposit", "0xd8…4b"],
            ["Node", "0xd8…4b", "Deposit", "Done"],
          ],
        },
        names: ["Plan", "Approve", "Wait", "Deposit", "Mined"],
        steps: [
          [
            "Program",
            "Without atomic batches, `Tx.plan` gives `approve` and `deposit` rows.",
            "Two rows",
          ],
          [
            "Wallet",
            "The first click submits only the approval with `eth_sendTransaction`.",
            "Approve tokens",
          ],
          [
            "Node",
            "The approval’s successful receipt unlocks the deposit button.",
            "Approval mined",
          ],
          [
            "Wallet",
            "The second click submits the deposit and returns its hash.",
            "Submit deposit",
          ],
          [
            "Program",
            "Wait for the deposit receipt before marking the second row `done`.",
            "Deposit mined",
          ],
        ],
      },
      {
        label: "Unknown batch",
        summary: "Recover a saved batch after a reload without asking for another signature.",
        demo: {
          api: "Tx.wait(handle)",
          moves: [
            ["decode", "storage", "Batch", "ID 0x7"],
            ["Wallet", "status 0x7", "Status", "Unknown", true],
            ["store", "ID 0x7", "Next", "Ask the user"],
          ],
        },
        names: ["Restore", "Lookup", "Pending"],
        steps: [
          [
            "Program",
            "After a reload, the page reads this account’s pending batch from storage.",
            "Restore pending",
          ],
          [
            "Wallet",
            "The wallet cannot identify the batch. `Tx.wait` fails with `TxLost`.",
            "TxLost",
          ],
          [
            "Program",
            "Keep the pending data. Sign again only when the user says it is not in their wallet.",
            "Ask the user",
          ],
        ],
      },
    ],
  },
  "guides/transactions": {
    family: "guide",
    question: "When can the script return both transaction hashes?",
    paths: [
      {
        label: "Both mined",
        summary:
          "Approve 100 USDC and deposit it with consecutive nonces. Both receipts are ready on the first check.",
        names: ["Simulate", "Approve", "Deposit", "Wait", "Hashes"],
        steps: [
          [
            "Node",
            "Quote fees and simulate `approve` then `deposit` for 100 USDC.",
            "Simulate both calls",
          ],
          [
            "Signer",
            "The pending nonce is `7`. Sign the approval locally and broadcast it to get the first hash.",
            "Approval · nonce 7",
          ],
          [
            "Signer",
            "As soon as the node accepts the approval, sign the deposit with nonce `8` and broadcast it.",
            "Deposit · nonce 8",
          ],
          [
            "Node",
            "Both `eth_getTransactionReceipt` checks show success on the first try.",
            "Two receipts",
          ],
          [
            "Program",
            "`deposit` returns the two hashes in call order. No block watch starts.",
            "Ordered hashes",
          ],
        ],
      },
      {
        label: "Still pending",
        summary: "Start after both broadcasts. Only the deposit needs another receipt check.",
        names: ["Check", "Pending", "Watch", "Mined", "Hashes"],
        steps: [
          [
            "Program",
            "After both broadcasts, `Tx.wait` checks both hashes for receipts.",
            "Check both hashes",
          ],
          [
            "Node",
            "The approval has a receipt. The deposit still returns `null`.",
            "Deposit pending",
          ],
          [
            "Program",
            "Watch new heads and check whether the deposit’s nonce was taken.",
            "Watch new heads",
          ],
          [
            "Node",
            "Block 106 includes the deposit. Check its hash again to get the successful receipt.",
            "Deposit mined",
          ],
          [
            "Program",
            "Return both hashes, approval first. Neither transaction was resent.",
            "Both hashes",
          ],
        ],
      },
      {
        label: "Over the limit",
        summary:
          "Try to deposit 100 USDC into a vault capped at 80. The simulation stops both signatures.",
        names: ["Limit", "Revert", "Reason"],
        steps: [
          [
            "Node",
            "`eth_simulateV1` runs the approval, then finds the deposit exceeds the cap.",
            "Deposit exceeds cap",
          ],
          [
            "Program",
            "`TxReverted` carries the vault’s `ERC4626ExceededMaxDeposit` reason.",
            "TxReverted",
          ],
          [
            "Program",
            "Read `reason.max` to show the 80 USDC limit. Neither transaction was signed.",
            "Show reason.max",
          ],
        ],
      },
    ],
  },
  "guides/wallet-selection": {
    family: "exchange",
    question: "Which wallet does the picker ask, and when?",
    paths: [
      {
        label: "Connect",
        summary: "Pick a wallet and approve access. The app shows the first account and its chain.",
        exchange: {
          peer: "Wallet",
          moves: [
            [0, "local", "WalletPicker", "Listening…"],
            [1.2, "push", "← Providers", "A + B"],
            [3, "local", "Pick wallet", "→ Wallet B"],
            [4.4, "local", "Connecting", "Wallet B"],
            [6, "send", "Accounts? →", "Wallet B"],
            [7.5, "remote", "Share Alice?", "✓ Approve"],
            [9, "receive", "← Alice", "0xf39F…2266"],
            [10.4, "send", "Chain ID? →", "Wallet B"],
            [11.7, "receive", "← Chain ID", "0x1"],
            [13.3, "decode", "Connected", "Alice · 1"],
          ],
          slots: [
            ["Picker", [0, "Listening"], [2.6, "A or B"], [4, "Wallet B"]],
            ["Account", [10.3, "0xf39F…2266"]],
            ["Chain", [13, "1"]],
          ],
        },
        names: ["Discover", "Connect", "Accounts", "Chain", "Listen"],
        steps: [
          [
            "Program",
            "`Wallets.browser` listens for announcements before requesting providers.",
            "Discover wallets",
          ],
          ["Program", "A click sets `connecting` with the chosen wallet’s ID.", "Connecting"],
          [
            "Wallet",
            "Only the chosen wallet prompts for `eth_requestAccounts`.",
            "eth_requestAccounts",
          ],
          ["Wallet", "Return the approved accounts, then answer `eth_chainId`.", "eth_chainId"],
          [
            "Program",
            "`Connection` listens to that provider and shows the account and chain.",
            "Listen for changes",
          ],
        ],
      },
      {
        label: "Refuse",
        summary:
          "Decline account access in the wallet. The picker returns to its disconnected state.",
        exchange: {
          peer: "Wallet",
          moves: [
            [0, "local", "Pick wallet", "Wallet B"],
            [1.4, "send", "Accounts? →", "Wallet B"],
            [3, "remote", "Share Alice?", "× Decline"],
            [4.6, "reject", "← Rejected", "Error 4001"],
            [6, "skip", "Connection", "SignerRejected"],
            [7.5, "local", "Pick again", "A or B"],
          ],
          slots: [
            ["App state", [0, "disconnected"], [1, "connecting"], [6, "disconnected"]],
            ["Access", [0, "None"], [4.6, "Declined"]],
          ],
        },
        names: ["Connect", "Decline", "Handle"],
        steps: [
          ["Program", "A click starts `Connection.connect(wallet)`.", "Connection.connect"],
          ["Wallet", "The user declines the request for accounts.", "Prompt declined"],
          ["Program", "Restore the previous state and report `SignerRejected`.", "SignerRejected"],
        ],
      },
      {
        label: "Change account",
        summary:
          "Switch accounts in a connected wallet. The picker updates without a second prompt.",
        exchange: {
          peer: "Wallet",
          moves: [
            [0, "remote", "Switch to", "Bob"],
            [1.25, "push", "← New list", "0x7099…79C8"],
            [3, "local", "Connection", "Alice → Bob"],
            [4.5, "local", "useConnection", "accounts[0]"],
            [6, "decode", "Checksum", "0x7099…79C8"],
            [7.5, "local", "Bob · 1", "0x7099…79C8"],
          ],
          slots: [
            ["In wallet", [0, "Alice"], [1, "Bob"]],
            ["In picker", [0, "Alice"], [7, "Bob"]],
            ["Prompts", [0, "0"]],
          ],
        },
        names: ["Event", "Update", "Display"],
        steps: [
          [
            "Provider",
            "`accountsChanged` carries the new account list without another request.",
            "accountsChanged",
          ],
          [
            "Program",
            "`Connection.changes` gives `useConnection` the new state.",
            "Connection.changes",
          ],
          [
            "Program",
            "The picker shows `Address.checksum(connection.accounts[0])`.",
            "Address.checksum",
          ],
        ],
      },
    ],
  },
  "guides/wallets": {
    question: "What does the provider receive when you sign in?",
    paths: [
      {
        label: "On OP Mainnet",
        summary: "Sign in when the wallet is already on OP Mainnet.",
        demo: {
          api: "signIn → personal_sign",
          moves: [
            ["Wallet", "accounts?", "Account", "0xf39f…2266"],
            ["Wallet", "eth_chainId", "Chain", "0xa"],
            ["pack", ["0x5369…65", "0xf39f…2266"], "Sign", "Ready"],
            ["Wallet", "personal_sign", "Sign", "0xa3…1b"],
          ],
        },
        names: ["Accounts", "Chain", "Sign", "Return"],
        steps: [
          [
            "Wallet",
            "`eth_requestAccounts` prompts for access and returns the chosen accounts.",
            "eth_requestAccounts",
          ],
          ["Provider", "`eth_chainId` returns `0xa`, so no switch is needed.", "OP Mainnet: 0xa"],
          [
            "Program",
            "`personal_sign` takes the bytes of “Sign in to Example”, then the account.",
            "personal_sign",
          ],
          ["Wallet", "Return the signature. The app’s node receives no request.", "Signed message"],
        ],
      },
      {
        label: "Add the chain",
        summary: "Add OP Mainnet to the wallet and switch to it before signing.",
        demo: {
          api: "signIn → wallet_addEthereumChain",
          moves: [
            ["Wallet", "eth_chainId", "Chain", "0x1"],
            ["Wallet", "switch 0xa", "OP", "Unknown", true],
            ["Wallet", "add OP", "OP", "Added"],
            ["Wallet", "switch 0xa", "Chain", "0xa"],
            ["Wallet", "personal_sign", "Signature", "0xa3…1b"],
          ],
        },
        names: ["Mismatch", "Unknown", "Add", "Switch", "Sign"],
        steps: [
          [
            "Wallet",
            "After account access, `eth_chainId` reports another chain.",
            "Different chain",
          ],
          ["Provider", "A switch to `0xa` fails with `UnrecognizedChain`.", "UnrecognizedChain"],
          [
            "Program",
            "Call `wallet_addEthereumChain` with the OP Mainnet settings.",
            "wallet_addEthereumChain",
          ],
          [
            "Program",
            "Ask `wallet_switchEthereumChain` again before requesting a signature.",
            "Switch to 0xa",
          ],
          ["Wallet", "`personal_sign` returns the signature on approval.", "Signature returned"],
        ],
      },
      {
        label: "Decline",
        summary: "Close the account prompt and end sign-in without a signature.",
        demo: {
          api: "signIn → UserRejectedRequest",
          moves: [
            ["Wallet", "accounts?", "Reply", "4001", true],
            ["decode", "4001", "Error", "Rejected", true],
            ["store", "Rejected", "Account", "undefined"],
          ],
        },
        names: ["Cancel", "Reject", "Recover"],
        steps: [
          ["Wallet", "The user closes the account prompt.", "Prompt closed"],
          [
            "Provider",
            "Error `4001` becomes an `RpcError` with reason `UserRejectedRequest`.",
            "UserRejectedRequest",
          ],
          [
            "Program",
            "`signIn` returns `undefined` without switching chains or signing.",
            "Return undefined",
          ],
        ],
      },
    ],
  },
  "guides/batch-from-a-key": {
    question: "How does one key send two calls in one transaction?",
    paths: [
      {
        label: "First batch",
        summary: "Delegate and deposit in one transaction, with one signature for each.",
        demo: {
          api: "Tx.send([approve, deposit])",
          moves: [
            ["Node", "code of account", "Account", "0x"],
            ["pack", ["approve", "deposit"], "Batch", "executeBatch"],
            ["Node", "gas × 2", "Batch", "Both pass"],
            ["sign", ["simple7702", "nonce 8"], "Batch", "Authorized"],
            ["Node", "0x04…, nonce 7", "Account", "0xef0100e6ca…"],
            ["Node", "receipt", "Receipts", "1"],
          ],
        },
        names: ["Code", "Encode", "Estimate", "Sign", "Send", "Receipt"],
        steps: [
          ["Node", "Say that the account runs no code: it has to delegate.", "eth_getCode"],
          [
            "Program",
            "Write both calls as the data of one call of the account to itself.",
            "executeBatch",
          ],
          [
            "Node",
            "Run the calls as the account will, with an authorization and without: a node that ignores it gives the same gas twice.",
            "Two estimates",
          ],
          [
            "Signer",
            "Sign the authorization for the nonce after the transaction’s, then the transaction.",
            "2 signatures",
          ],
          [
            "Node",
            "Take one transaction, which delegates and then runs both calls.",
            "Type eip7702",
          ],
          ["Program", "Receive one receipt for the two calls.", "1 receipt"],
        ],
      },
      {
        label: "Next batches",
        summary: "The account runs the contract already: a transaction to itself is enough.",
        demo: {
          api: "Tx.send([approve, deposit])",
          moves: [
            ["Node", "code of account", "Code", "0xef0100e6ca…"],
            ["pack", ["approve", "deposit"], "Batch", "executeBatch"],
            ["Node", "0x02…, nonce 9", "Batch", "0x4f…85"],
            ["Node", "receipt", "Receipts", "1"],
          ],
        },
        names: ["Code", "Encode", "Send", "Receipt"],
        steps: [
          ["Node", "Say that the account runs the contract of the batch.", "eth_getCode"],
          ["Program", "Write both calls as one call of the account to itself.", "executeBatch"],
          ["Node", "Take a transaction like any other, with no authorization.", "Type eip1559"],
          ["Program", "Receive one receipt.", "1 receipt"],
        ],
      },
      {
        label: "Another contract",
        summary: "The account runs something else: it is not replaced.",
        demo: {
          api: "Tx.send([approve, deposit])",
          moves: [
            ["Node", "code of account", "Code", "0xef010063c0…"],
            ["test", ["0x63c0…", "0xe6ca…"], "Batch", "Refused", true],
            ["Node", "approve", "Receipts", "1"],
            ["Node", "deposit", "Receipts", "2"],
          ],
        },
        names: ["Code", "Compare", "First", "Second"],
        steps: [
          ["Node", "Say that the account runs another contract.", "eth_getCode"],
          [
            "Program",
            'Leave it in place. With `batch: "atomic"`, fail here with `Tx.Unsupported`.',
            "Not replaced",
          ],
          ["Node", "Take the approval as a transaction of its own.", "1 of 2"],
          ["Node", "Take the deposit, after the approval is in a block.", "2 of 2"],
        ],
      },
    ],
  },
  "guides/your-own-account": {
    question: "How does a second key spend from an account, and stop at a limit?",
    paths: [
      {
        label: "The owner allows it",
        summary: "One transaction: the account runs the contract, and the bot has a limit.",
        demo: {
          api: "Tx.send([limit, ether for gas])",
          moves: [
            ["Node", "code of account", "Account", "0x"],
            ["pack", ["limit 100 USDC", "0.01 ETH"], "Batch", "execute"],
            ["Node", "run both calls", "Batch", "Both pass"],
            ["sign", ["BotAccount", "nonce 8"], "Batch", "Authorized"],
            ["Node", "0x04…, nonce 7", "Account", "0xef0100ef58…"],
          ],
        },
        names: ["Code", "Encode", "Estimate", "Sign", "Send"],
        steps: [
          ["Node", "Say that the account runs no code: it has to delegate.", "eth_getCode"],
          ["Program", "Write both calls as one call of the account to itself.", "execute"],
          ["Node", "Run the calls as an account that has the code of your contract.", "Estimate"],
          [
            "Signer",
            "Sign the authorization for your contract, then the transaction.",
            "2 signatures",
          ],
          [
            "Node",
            "Delegate, set the limit and give the bot ether, in one transaction.",
            "Type eip7702",
          ],
        ],
      },
      {
        label: "The bot pays",
        summary: "A transaction of the bot, which moves tokens of the owner.",
        demo: {
          api: "BotAccount(owner).spend(USDC, shop, 5 USDC)",
          moves: [
            ["Node", "code of owner", "Owner", "0xef0100ef58…"],
            ["Node", "spend, as the bot", "Limit", "5 ≤ 100"],
            ["sign", ["bot’s key", "nonce 0"], "Payment", "Signed"],
            ["Node", "0x02…", "Limit", "95 left"],
          ],
        },
        names: ["Code", "Check", "Sign", "Pay"],
        steps: [
          ["Node", "Say that the owner still runs a contract.", "eth_getCode"],
          ["Node", "Run `spend` as the bot: 5 USDC is under the limit.", "eth_estimateGas"],
          ["Signer", "Sign with the key of the bot. The owner signs nothing.", "1 signature"],
          ["Node", "Move 5 USDC from the owner to the shop, and count them.", "Transfer"],
        ],
      },
      {
        label: "Over the limit",
        summary: "The contract says no before anything is signed.",
        demo: {
          api: "BotAccount(owner).spend(USDC, shop, 200 USDC)",
          moves: [
            ["Node", "code of owner", "Owner", "0xef0100ef58…"],
            ["Node", "spend, as the bot", "Revert", "OverTheLimit"],
            ["test", ["200 USDC", "95 left"], "Payment", "Refused", true],
          ],
        },
        names: ["Code", "Check", "Refuse"],
        steps: [
          ["Node", "Say that the owner still runs a contract.", "eth_getCode"],
          ["Node", "Run `spend` as the bot. It reverts.", "OverTheLimit(left)"],
          [
            "Program",
            "Give the reason, with what is left for today. Nothing was sent.",
            "TxReverted",
          ],
        ],
      },
    ],
  },
  "guides/seed-phrases": {
    question: "How do twelve words become two accounts that send?",
    paths: [
      {
        label: "Two accounts",
        summary: "Check the phrase, derive two keys, and send from each account.",
        demo: {
          api: "Mnemonic.signer → Tx.send",
          moves: [
            ["test", ["12 words", "checksum"], "Phrase", "Checked"],
            ["hash", "2048 rounds", "Derived", "64-byte seed"],
            ["hash", ["path(0)", "path(1)"], "Derived", "2 accounts"],
            ["Node", "0xf39f… sends", "Receipt", "Mined #105"],
            ["Node", "0x7099… sends", "Receipt", "Mined #106"],
          ],
        },
        names: ["Check", "Seed", "Derive", "First", "Second"],
        steps: [
          ["Program", "Look up each word in the list and compare the checksum.", "Mnemonic.make"],
          ["Program", "Make the seed once, when the layer is built.", "BIP-39 seed"],
          ["Program", "Derive a key and its address at each path.", "BIP-32 keys"],
          [
            "Signer",
            "With no `from`, the key of the first account signs and the node mines it.",
            "Default: first",
          ],
          ["Signer", "`from` picks the second account, with a nonce of its own.", "from: second"],
        ],
      },
      {
        label: "Mistyped word",
        summary: "Stop at the phrase, before any key is derived.",
        demo: {
          api: "Mnemonic.make → MnemonicError",
          moves: [
            ["test", "12 words", "Count", "12 ✓"],
            ["test", ["word 3", "English list"], "Word", "Not in it", true],
            ["store", "word 3 of 12", "Failure", "UnknownWord", true],
          ],
        },
        names: ["Count", "Look up", "Fail"],
        steps: [
          ["Program", "Count the words: 12, 15, 18, 21 or 24.", "Word count"],
          ["Program", "Look each one up. The third is not in the English list.", "Look up words"],
          ["Program", "Fail with the place of the word, and never the word itself.", "UnknownWord"],
        ],
      },
    ],
  },
  "guides/inside-a-safe": {
    question: "How does a payment get from one owner to the next?",
    paths: [
      {
        label: "The next owner",
        summary: "Alice submits. Bob opens the page a day later, and finds the payment.",
        demo: {
          api: "Safe.waiting(safe)",
          moves: [
            ["Wallet", "sendTransactions", "Payment", "1 of 2"],
            ["queue", ["#41"], "Queue", "1 waits"],
            ["Node", "nonce, owners", "Payment", "Needs bob"],
            ["Node", "ExecutionSuccess", "Payment", "Paid"],
          ],
        },
        names: ["Submit", "Queue", "Compare", "Paid"],
        steps: [
          ["Wallet", "Alice signs. Safe{Wallet} puts it in the queue.", "sendTransactions"],
          ["Service", "The page in bob's browser reads the queue.", "Safe.waiting"],
          ["Node", "It asks the Safe who owns it, and what still counts.", "Read the Safe"],
          ["Node", "Bob signed and executed it. The Safe says so.", "Safe.changes"],
        ],
      },
      {
        label: "Pay",
        summary: "Submit in the Safe, show who signs, then give the receipt.",
        demo: {
          api: "Tx.submit(calls)",
          moves: [
            ["Wallet", "getSafeInfo", "Account", "0x5afe…5afe"],
            ["Wallet", "sendTransactions", "Payment", "1 of 2"],
            ["Wallet", "getTxBySafeTxHash", "Payment", "Executed"],
            ["Node", "receipt 0x3c…07", "Payment", "Paid"],
          ],
        },
        names: ["Open", "Submit", "Follow", "Paid"],
        steps: [
          ["Wallet", "The page opens, and `reconnect` connects the Safe around it.", "getSafeInfo"],
          ["Wallet", "The owner signs. The page shows who has not.", "sendTransactions"],
          [
            "Wallet",
            "A day later, the second owner has signed and executed it.",
            "getTxBySafeTxHash",
          ],
          ["Node", "`Tx.wait` reads the receipt of the real transaction.", "Read the receipt"],
        ],
      },
    ],
  },
  "guides/send-from-a-safe": {
    question: "What happens between a submit and the receipt, with two owners?",
    paths: [
      {
        label: "Two owners",
        summary: "One signs and leaves it, the other signs and executes.",
        demo: {
          api: "Tx.submit(calls)",
          moves: [
            ["sign", "alice", "Payroll", "1 of 2"],
            ["Queue", "put 0x9f…e1", "Payroll", "Waiting"],
            ["sign", "bob", "Payroll", "2 of 2"],
            ["Node", "execTransaction", "Hash", "0x3c…07"],
            ["Node", "receipt 0x3c…07", "Payroll", "Paid"],
          ],
        },
        names: ["Sign", "Leave", "Second", "Execute", "Paid"],
        steps: [
          ["Signer", "Your program signs as the first owner.", "Tx.submit"],
          ["Service", "Keep it for the others. No gas was paid.", "SafeQueue.put"],
          ["Signer", "A day later, the second owner finds it, and signs.", "Safe{Wallet}"],
          ["Node", "That owner executes it, and pays the gas.", "execTransaction"],
          ["Node", "`Tx.wait` finds the transaction, and gives its receipt.", "Read the receipt"],
        ],
      },
      {
        label: "The same nonce",
        summary: "Replace a payment that waits with a right one.",
        demo: {
          api: "Tx.fields({ nonce: 42 })",
          moves: [
            ["queue", ["#41", "#42"], "Queue", "2 wait"],
            ["sign", "#42 again", "Queue", "2 at #42"],
            ["Node", "execute the new one", "Nonce 42", "Used"],
            ["store", "Replaced", "The old one", "Never runs"],
          ],
        },
        names: ["Waiting", "Replace", "Execute", "Replaced"],
        steps: [
          ["Service", "A payment with a wrong amount waits at 42.", "Safe.waiting"],
          ["Signer", "Submit the right one with the same nonce.", "Tx.fields"],
          ["Node", "The owners execute the right one first.", "execTransaction"],
          ["Program", "The wrong one can never run.", "Replaced"],
        ],
      },
    ],
  },
} satisfies Record<string, Trace>;
