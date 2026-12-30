import type { Trace } from "./trace.ts";

export const guides = {
  "guides/deploy": {
    question: "How does a bytecode become a contract at an address?",
    paths: [
      {
        label: "Plain",
        summary: "Send the bytecode and its argument, and read the address in the receipt.",
        demo: {
          api: "deploySavings(1000n)",
          moves: [
            ["pack", ["bytecode", "cap 1000"], "Data", "init code"],
            ["Node", "run constructor", "Data", "accepted"],
            ["Node", "send, no to", "Receipt", "0x5fbd…0aa3"],
            ["decode", "receipt", "Savings", "0x5fbd…0aa3"],
          ],
        },
        names: ["Encode", "Try", "Send", "Address"],
        steps: [
          [
            "Program",
            "Write the argument after the bytecode: `bytecode ‖ abi(cap)`.",
            "Bytecode + argument",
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
          api: 'pay(TO, "1.5")',
          moves: [
            ["Node", "USDC × 2", "Balance", "1500000n"],
            ["pack", ["1.5", "× 10⁶"], "Amount", "1500000n"],
            ["Node", "send 1500000", "Transfer", "Mined"],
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
            "`Amount.format` writes `1.5` back, once the transfer is in a block.",
            "Show 1.5 USDC",
          ],
        ],
      },
      {
        label: "Too many digits",
        summary: "Try a nine-decimal amount and see why the transfer stops before signing.",
        demo: {
          api: 'pay(TO, "1.123456789")',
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
            "`Amount.parse` fails with an `AmountError` whose reason is `TooManyDecimals`. Nothing is rounded or sent.",
            "Amount rejected",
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
          api: "pay(friend, 1_000_000n) → Effect.runPromise",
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
            "`pay(friend, 1_000_000n)` and `Effect.provide(Script)` describe work only.",
            "pay(friend, 1_000_000n)",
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
        summary: "Look up a missing NFT, and give nothing for that error alone.",
        demo: {
          api: "ownerOf(20_000n) → catchTag",
          moves: [
            ["Node", "ownerOf(20000)", "Revert", "0xdf2d…42", true],
            ["decode", "0xdf2d…42", "Error", "No token"],
            ["store", "No token", "Owner", "undefined"],
          ],
        },
        names: ["Read", "Decode", "Recover"],
        steps: [
          [
            "Node",
            "`eth_call` on `ownerOf(20_000n)` gives revert data: there is no such token.",
            "ownerOf(20_000n)",
          ],
          [
            "Program",
            "The first four bytes name the error, among those the contract declares.",
            "4 bytes → an error",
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
        summary: "Find that a token is not yours before anything is signed.",
        demo: {
          api: "Tx.send → catchReason",
          moves: [
            ["Node", "estimate #1", "Estimate", "Revert", true],
            ["decode", "TxReverted", "Reason", "Not owner"],
            ["store", "Not owner", "Page", "Not yours"],
          ],
        },
        names: ["Estimate", "Reason", "Handle"],
        steps: [
          [
            "Node",
            "`eth_estimateGas` finds the revert in `transferFrom(me, to, 1n)`.",
            "eth_estimateGas",
          ],
          [
            "Program",
            "`TxReverted` has `TransferFromIncorrectOwner` as its `reason`.",
            "TxReverted.reason",
          ],
          [
            "Program",
            "`catchReason` gives “Token 1 is not yours”. Nothing was sent.",
            "Token 1 is not yours",
          ],
        ],
      },
      {
        label: "Mined revert",
        summary: "Replay a failed transfer to recover the reason missing from its receipt.",
        demo: {
          api: "Tx.send → TxReverted.reason",
          moves: [
            ["Wallet", "send #1", "Hash", "0xa1…7e"],
            ["Node", "0xa1…7e", "Block", "#105 ✕", true],
            ["Node", "replay #104", "Reason", "0xa114…00", true],
            ["decode", "0xa114…00", "Reason", "Not owner"],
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
  "guides/events": {
    family: "guide",
    question: "Where do the `Transfer` events of a token come from?",
    paths: [
      {
        label: "History",
        summary: "Search the last blocks for transfers and decode them in order.",
        names: ["Head", "Range", "Fetch", "Decode"],
        steps: [
          ["Node", "`eth_blockNumber` returns the current head, block 2100.", "eth_blockNumber"],
          [
            "Program",
            "`Ev.logs` selects the token and the `Transfer` topic from `head - 9n`.",
            "head − 9",
          ],
          [
            "Node",
            "`eth_getLogs` returns matching logs, in smaller ranges if needed.",
            "eth_getLogs",
          ],
          [
            "Program",
            "Decode `50n` at block 2097 and `100n` at 2100 into `past`, in that order.",
            "Ordered transfers",
          ],
        ],
      },
      {
        label: "Receipt",
        summary: "Follow one transaction hash to the transfers in it.",
        names: ["Hash", "Receipt", "Decode", "Fields"],
        steps: [
          ["Program", "Pass the hash of a transaction to `Tx.wait`.", "Transaction hash"],
          [
            "Node",
            "`eth_getTransactionReceipt` returns the mined transaction’s logs.",
            "Receipt logs",
          ],
          [
            "Program",
            "`Ev.decode` finds each `Transfer` in the logs, in their order. No request.",
            "Transfer × 3",
          ],
          [
            "Program",
            "Read `from`, `to` and `value` of each. `log.address` says which token moved.",
            "from · to · value",
          ],
        ],
      },
      {
        label: "HTTP poll",
        summary: "Install a filter and ask for new transfers on each block.",
        exchange: {
          moves: [
            [0, "send", "Head? →", "latest"],
            [1.45, "receive", "← Head", "#104"],
            [3, "send", "New filter →", "Transfer"],
            [4.5, "receive", "← Filter ID", "0x7"],
            [6, "send", "Backfill →", "#105–106"],
            [7.5, "receive", "← Transfer", "#106 · 5n"],
            [9, "send", "Poll 0x7 →", "Changes?"],
            [10.45, "receive", "← Transfer", "#107 · 8n"],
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
          [
            "Node",
            "`eth_newFilter` installs a filter for the transfers of the token.",
            "eth_newFilter",
          ],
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
        summary:
          "Subscribe to the logs of the token, fill the gap, then deliver each new transfer once.",
        exchange: {
          moves: [
            [0, "send", "Head? →", "latest"],
            [1.5, "receive", "← Head", "#104"],
            [3, "send", "Subscribe →", "Transfer"],
            [4.5, "receive", "← Log feed", "ID 0x7"],
            [6, "send", "Backfill →", "#105–106"],
            [7.5, "receive", "← Transfer", "#106 · 5n"],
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
            '`eth_subscribe("logs", …)` starts pushing transfers over WebSocket.',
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
            [9, "send", "Contract? →", "oracle"],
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
            "`Block.refresh` opens a `newHeads` subscription. The node acknowledges it with ID `0x7`.",
            "Subscribe newHeads",
          ],
          [
            "Program",
            "Once the subscription is open, read the current block. Here the bot starts at block 104.",
            "Read latest head",
          ],
          [
            "Node",
            "Say once, before the first send, that there is a contract at the address of `oracle`.",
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
            "Accept the signed bytes. `Tx.submit` returns without a receipt, and `follow` waits for it.",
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
            [4.4, "local", "Gas limit", "300_000n"],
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
            "Build `set(head.number)` with `gas: 300_000n` and both fee fields.",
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
        label: "The past",
        summary: "Save the deposits one range of blocks at a time, then one block at a time.",
        demo: {
          api: "Ev.pages → save(page)",
          moves: [
            ["store", "20_677_434n", "Cursor", "20677434"],
            ["Node", "eth_getLogs", "Deposits", "47"],
            ["store", "20777433 + 1", "Cursor", "20777434"],
          ],
        },
        names: ["Cursor", "Fetch", "Save"],
        steps: [
          [
            "Program",
            "Start `Ev.pages` at `fromBlock` when nothing was saved, and after the last page otherwise.",
            "Block 20,677,434",
          ],
          [
            "Node",
            "Return the vault’s deposit logs, over as many blocks as the node accepts, and the hash of the last one.",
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
          api: "Ev.pages → save(page)",
          moves: [
            ["fork", ["103", "104a", "104b"], "Tip", "104b"],
            ["select", ["103", "104a"], "Ancestor", "103"],
            ["test", ["104a", "104b"], "Deposits", "0", true],
            ["store", "104b · 3 logs", "Deposits", "3"],
          ],
        },
        names: ["Reorg", "Ancestor", "Trim", "Replace"],
        steps: [
          ["Chain", "A short reorg replaces blocks that were saved.", "Blocks replaced"],
          [
            "Program",
            "`Ev.pages` finds the common ancestor and starts again after it.",
            "Common ancestor",
          ],
          ["Program", "`save` deletes the deposits from `page.fromBlock` on.", "Trim old deposits"],
          ["Program", "Save the replacement events, and where the page ends.", "Save replacements"],
        ],
      },
      {
        label: "Restart",
        summary: "Go on after the last saved page that is still on the chain.",
        demo: {
          api: "Ev.pages → after: ends",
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
    question: "What happens between a click on Pay and the answer of the wallet?",
    paths: [
      {
        label: "Pay",
        summary: "Write the order down, open the window, and pay with a passkey.",
        demo: {
          api: "Tx.sendOnce → window",
          moves: [
            ["store", "order-7", "Kept", "asked"],
            ["test", ["window.open", "in the click"], "Window", "Open"],
            ["Wallet", "0.001 ETH", "Payment", "0xa1…7e"],
            ["store", "0xa1…7e", "Kept", "0xa1…7e"],
            ["Node", "0xa1…7e", "Payment", "Paid"],
          ],
        },
        names: ["Keep", "Open", "Approve", "Keep it", "Receipt"],
        steps: [
          ["Program", "Write under the order that the wallet is about to be asked.", "order-7"],
          [
            "Program",
            "Open the window of the wallet, while the click still counts.",
            "window.open",
          ],
          ["Wallet", "The person approves with their passkey.", "eth_sendTransaction"],
          ["Program", "Keep the hash under the order.", "Tx.toJson"],
          ["Node", "Wait until it is in a block.", "Tx.wait"],
        ],
      },
      {
        label: "Blocked",
        summary:
          "The browser refuses the window. One more click opens it, and the payment goes on.",
        demo: {
          api: "CoinbaseWallet.blocked → open",
          moves: [
            ["test", ["window.open", "a click"], "Window", "Blocked", true],
            ["wait", "PopupButton", "Window", "Open"],
            ["Wallet", "0.001 ETH", "Payment", "0xa1…7e"],
          ],
        },
        names: ["Refused", "Click", "Approve"],
        steps: [
          ["Program", "The last click was too long ago for the browser.", "Popup blocked"],
          [
            "Program",
            "`PopupButton` shows the request. The click on it runs `open`.",
            "blocked.open",
          ],
          ["Wallet", "The person approves the same payment.", "eth_sendTransaction"],
        ],
      },
      {
        label: "Reloaded",
        summary: "The page is reloaded while the window asks. It looks before it asks again.",
        demo: {
          api: "Tx.sendOnce, once more",
          moves: [
            ["Wallet", "0.001 ETH", "Answer", "none", true],
            ["decode", "order-7", "Kept", "asked"],
            ["test", ["asked", "a hash"], "This click", "TxLost", true],
            ["store", "forget", "Kept", "nothing"],
          ],
        },
        names: ["Reload", "Read", "Stop", "Look"],
        steps: [
          [
            "Wallet",
            "The window stays, and the person can still approve. The page that asked is gone.",
            "eth_sendTransaction",
          ],
          ["Program", "The next click finds that the wallet was asked for this order.", "order-7"],
          ["Program", "It opens no window: the payment may be sent.", "TxLost"],
          [
            "Program",
            "The person looked, and it is not there: `forget` frees the order.",
            "forget(order)",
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
          api: "Effect.all → balance × 2",
          moves: [
            ["pack", ["USDC · ETH", "USDC · Base"], "USDC", "2 reads"],
            ["both", "balanceOf + chainId", "Replies", "3 · 7"],
            ["test", ["1", "8453"], "Chain IDs", "Right"],
            ["pack", ["ethereum: 3", "base: 7"], "USDC", "{ 3, 7 }"],
          ],
        },
        names: ["Group", "Read", "Chains", "Return"],
        steps: [
          [
            "Program",
            "Run both `balanceOf(owner)` reads together, one per USDC address.",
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
            "`Effect.all` gives both under the names it was given.",
            "{ ethereum, base }",
          ],
        ],
      },
      {
        label: "Send on Base",
        summary: "Switch the wallet to Base before requesting a payment.",
        demo: {
          api: "Transport.on(base) → Tx.send",
          moves: [
            ["store", "1500000n", "Target", "Base"],
            ["Wallet", "switch 1→8453", "Wallet", "Base"],
            ["Wallet", "eth_chainId", "Wallet", "8453"],
            ["Wallet", "send 1.5 USDC", "Payment", "0x9f…1a"],
            ["Base", "0x9f…1a", "Payment", "Mined"],
          ],
        },
        names: ["Select", "Switch", "Verify", "Submit", "Receipt"],
        steps: [
          [
            "Program",
            "`Transport.on(base)` targets the transfer of 1.5 USDC, `1_500_000n` units.",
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
  "guides/ens-lookup": {
    question: "How does the field turn a name into an account?",
    paths: [
      {
        label: "Mainnet",
        summary: "Resolve `vitalik.eth` through the ENS resolver on Ethereum.",
        demo: {
          api: 'Ens.lookup("Vitalik.ETH")',
          moves: [
            ["decode", "Vitalik.ETH", "Name", "vitalik.eth"],
            ["Mainnet", "vitalik.eth", "Record", "0xd8dA…6045"],
            ["decode", "0xd8dA…6045", "Account", "vitalik.eth"],
          ],
        },
        names: ["Name", "Resolve", "Account"],
        steps: [
          [
            "Program",
            "`Ens.lookup` normalises `Vitalik.ETH` to `vitalik.eth` locally.",
            "vitalik.eth",
          ],
          [
            "Node",
            "One `eth_call` asks the Universal Resolver on mainnet for the address.",
            "Universal Resolver",
          ],
          [
            "Program",
            "The account is that address, with the name that was typed.",
            "Account found",
          ],
        ],
      },
      {
        label: "Gateway",
        summary: "Ask a gateway for an offchain record, then verify its answer onchain.",
        demo: {
          api: 'Ens.lookup("jesse.base.eth")',
          moves: [
            ["Node", "jesse.base.eth", "Lookup", "Offchain"],
            ["Gateway", "GET record", "Answer", "0xab…42"],
            ["Node", "verify 0xab…42", "Answer", "Verified"],
            ["decode", "Verified", "Account", "jesse.base.eth"],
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
          api: "Ens.lookup → Option.none()",
          moves: [
            ["Node", "addr(node)", "Record", "0x"],
            ["decode", "0x", "Option", "None"],
            ["store", "None", "Shown", "No address"],
          ],
        },
        names: ["Empty", "Decode", "Return"],
        steps: [
          ["Node", "The resolver returns an empty address record.", "Empty record"],
          [
            "Program",
            "`Ens.lookup` succeeds with `Option.none()` rather than failing.",
            "Option.none()",
          ],
          ["Program", "`profile` returns “This name has no address”.", "No address"],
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
            "Wait for each receipt outside the lock, and give a line for each payment.",
            "20 lines",
          ],
        ],
      },
      {
        label: "Nonce too low",
        summary: "Look for what took the nonce before signing the transfer again.",
        demo: {
          api: "Signer.Nonces.serial → retry",
          moves: [
            ["Node", "nonce 7", "Attempt", "Too low", true],
            ["Node", "find 0xa1…7e", "Lookup", "null"],
            ["Node", "what is at 7?", "Lookup", "0x4b…c3"],
            ["Node", "retry nonce 8", "Attempt", "0xd8…4b"],
          ],
        },
        names: ["Conflict", "Lookup", "Other", "Refresh"],
        steps: [
          ["Node", "Reject a submission because its nonce is too low.", "Nonce too low"],
          [
            "Signer",
            "Ask `eth_getTransactionByHash` in case this transaction already arrived.",
            "eth_getTransactionByHash",
          ],
          [
            "Node",
            "Show a block with another transaction of the account at this nonce.",
            "Another transaction",
          ],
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
          api: "Tx.simulate(calls, { from: me })",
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
            "Pack `approve` and `deposit` for 100 USDC with `from: me`.",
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
            ["Node", "getCode(me)", "Code", "0x60…80"],
            ["test", ["0x60…80", "0x"], "Trial", "Dropped", true],
            ["Node", "simulate × 2", "Result", "2 OK"],
            ["decode", "2 OK", "Result", "2 limits"],
          ],
        },
        names: ["Code", "Discard", "Simulate", "Results"],
        steps: [
          [
            "Node",
            "`eth_getCode` finds code at `me` alongside the trial `eth_call`.",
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
        label: "What moves",
        summary: "Read the balances before the calls and after them, in one request.",
        demo: {
          api: "Tx.preview(calls, { from: me })",
          moves: [
            ["pack", ["approve", "deposit"], "Trial", "2 calls"],
            ["Node", "read · calls · read", "Trial", "before · after"],
            ["decode", "250 → 150", "USDC", "−100"],
            ["decode", "0 → 86.7", "Shares", "+86.7"],
          ],
        },
        names: ["Pack", "Simulate", "Given", "Got"],
        steps: [
          ["Program", "`moves` takes the two calls, and asks for the symbols too.", "2 calls"],
          [
            "Node",
            "One `eth_simulateV1` runs them, between two reads of the balances.",
            "eth_simulateV1",
          ],
          ["Program", "Subtract the two balances of USDC: the person gives 100.", "−100 USDC"],
          [
            "Program",
            "Subtract the two balances of the vault: they get its shares. Nothing was signed.",
            "+86.7 shares",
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
          api: "Connection.page",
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
            "The server shows the cookie’s unverified account as `Reconnecting`.",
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
            "Show `Connected` with the wallet’s current account, even if it changed.",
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
          api: "Connection.page",
          moves: [
            ["decode", "cookie", "Session", "Waiting"],
            ["wait", "2 s", "Wallet", "Missing", true],
            ["store", "Disconnected", "Session", "Offline"],
          ],
        },
        names: ["Restore", "Timeout", "Close"],
        steps: [
          [
            "Program",
            "The cookie names a wallet, so the first render shows `Reconnecting`.",
            "Reconnecting",
          ],
          [
            "Program",
            "No matching wallet announces itself within the default 2 seconds.",
            "2-second timeout",
          ],
          [
            "Program",
            "The page shows `Not connected`. The cookie keeps the wallet, for the next visit.",
            "Disconnected",
          ],
        ],
      },
    ],
  },
  "guides/testing": {
    question: "How does the test know what the user agreed to?",
    paths: [
      {
        label: "Agree",
        summary: "One ether goes from the wallet of the test to Bob.",
        demo: {
          api: "TestWallet → tip(bob)",
          moves: [
            ["Anvil", "10,000 ETH", "Sender", "Alice"],
            ["Wallet", "Bob · 1 ETH", "Tip", "0x9f…1a"],
            ["Anvil", "0x9f…1a", "Tip", "Mined"],
            ["test", ["10,001", "10,001"], "Assert", "Passed"],
          ],
        },
        names: ["Start", "Send", "Mine", "Assert"],
        steps: [
          [
            "Program",
            "Take a node as new, and give `TestWallet` the account of Alice.",
            "Node as new",
          ],
          [
            "Wallet",
            "`approve` says yes. The transaction goes to the node.",
            "eth_sendTransaction",
          ],
          ["Node", "Mine it, and answer with its receipt.", "Mine 1 ether"],
          ["Program", "Bob has 10,001 ether, and `tip` gave “Thank you”.", "Assert balance"],
        ],
      },
      {
        label: "Refuse",
        summary: "The user says no, and nothing reaches the node.",
        demo: {
          api: "TestWallet.make({ …, approve: … })",
          moves: [
            ["store", "false", "Approve", "false"],
            ["Wallet", "Bob · 1 ETH", "Error", "4001", true],
            ["decode", "4001", "Sentence", "Not sent"],
          ],
        },
        names: ["Refuse", "Error", "Say it"],
        steps: [
          ["Program", "`approve` answers `false` to `eth_sendTransaction`.", "Refuse prompts"],
          ["Wallet", "Answer `4001`. The transaction goes nowhere.", "Error 4001"],
          ["Program", "`tip` catches `SignerRejected` and gives “Not sent”.", "SignerRejected"],
        ],
      },
    ],
  },
  "guides/send-errors": {
    question: "How does the button know what to do next?",
    paths: [
      {
        label: "Send again",
        summary: "The wallet refused. Nothing was sent, and the reason has a sentence.",
        demo: {
          api: "Tx.send(call)",
          moves: [
            ["Wallet", "40 USDC", "Answer", "-32603", true],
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
            "Fail with `SignerError`, reason `InsufficientFunds`: the next click may send.",
            "InsufficientFunds",
          ],
        ],
      },
      {
        label: "Wait",
        summary: "It was sent, and the node went away. The next click signs nothing.",
        demo: {
          api: "Tx.send, then Tx.wait(pending)",
          moves: [
            ["Wallet", "40 USDC", "Pending", "0x5e…"],
            ["Node", "0x5e… ?", "Answer", "none", true],
            ["store", "pending", "Button", "Wait"],
            ["Node", "0x5e… ?", "Answer", "in a block"],
          ],
        },
        names: ["Sign", "Cut", "Button", "Again"],
        steps: [
          ["Wallet", "The person says yes, and the wallet gives the hash.", "eth_sendTransaction"],
          [
            "Node",
            "Nobody answers for the receipt: `TxLost`, reason `Unanswered`, with its `pending`.",
            "TxLost · pending",
          ],
          ["Program", "`failed` gives a `Wait`, which keeps the `pending`.", "Next: Wait"],
          [
            "Node",
            "The click runs `Tx.wait(pending)`. The receipt is there: `Paid`.",
            "Tx.wait(pending)",
          ],
        ],
      },
      {
        label: "Look",
        summary: "The wallet never answered. Only the person can tell if it was sent.",
        demo: {
          api: 'Tx.send(call, { timeout: "2 minutes" })',
          moves: [
            ["Wallet", "40 USDC", "Answer", "none", true],
            ["wait", "2 minutes", "Failure", "TxLost"],
            ["test", ["pending", "none"], "Button", "Look"],
          ],
        },
        names: ["Ask", "Give up", "Button"],
        steps: [
          ["Wallet", "The window is open, and nobody answers in it.", "eth_sendTransaction"],
          [
            "Program",
            "The time is over. The window is still there, so a yes may come later.",
            "TxLost · TimedOut",
          ],
          ["Program", "There is no `pending` to wait for: `failed` gives a `Look`.", "Next: Look"],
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
            ["Wallet", "40 USDC + sponsor", "Payment", "Asked"],
            ["Server", "Who pays the gas?", "Sponsor", "You"],
            ["Server", "Sign that you pay", "Sponsor", "Signed"],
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
          ["Wallet", "The person confirms. They pay 40 USDC, and no fee.", "wallet_getCallsStatus"],
        ],
      },
      {
        label: "With a passkey",
        summary: "An account of your app asks the same service, with no wallet between.",
        demo: {
          api: "SmartAccount.sponsored → Tx.send",
          moves: [
            ["pack", "transfer 40", "Operation", "1 call"],
            ["Paymaster", "Sign that you pay", "Sponsor", "Signed"],
            ["sign", "finger or face", "Operation", "Signed"],
            ["Bundler", "Send the operation", "Payment", "40 USDC"],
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
          api: "Tx.estimate → missing",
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
        summary: "Both name the same order, so one asks the wallet and both get its answer.",
        demo: {
          api: "Tx.sendOnce(call, { key })",
          moves: [
            ["store", "asked", "order-1042", "asked"],
            ["Wallet", "40 USDC", "Payment", "0xa1…7e"],
            ["store", "0xa1…7e", "order-1042", "0xa1…7e"],
            ["Node", "0xa1…7e", "Payment", "Paid"],
          ],
        },
        names: ["Claim", "Ask", "Keep", "Receipt"],
        steps: [
          [
            "Program",
            "The first click writes under the key that a wallet is asked. The second one waits for it.",
            "Claim the key",
          ],
          ["Wallet", "The person signs, once.", "eth_sendTransaction"],
          [
            "Program",
            "What was sent takes the place of the mark, before the wait.",
            "Keep the hash",
          ],
          ["Node", "It is in a block. Both clicks say `Paid`.", "Tx.wait"],
        ],
      },
      {
        label: "A reload",
        summary: "The page left while the wallet asked. Only the person can tell.",
        demo: {
          api: "Tx.sendOnce(call, { key })",
          moves: [
            ["decode", "order-1042", "Kept", "asked"],
            ["test", ["asked", "sent"], "Next", "Look", true],
            ["store", "nothing", "Kept", "nothing"],
          ],
        },
        names: ["Read", "Stop", "Forget"],
        steps: [
          ["Program", "The next visit finds the mark under the key, and no hash.", "Read the key"],
          [
            "Program",
            "It asks nobody, and fails with `TxLost`. The window may still be signed.",
            "TxLost · Unanswered",
          ],
          [
            "Program",
            "The person looked, and it is not there: `Tx.forget` frees the key.",
            "Tx.forget",
          ],
        ],
      },
      {
        label: "A server that stops",
        summary: "The signed bytes were kept before they left. They are sent again.",
        demo: {
          api: "Tx.sendOnce, with a key",
          moves: [
            ["sign", "0.01 ETH", "Payment", "nonce 7"],
            ["store", "nonce 7", "payout-1", "nonce 7"],
            ["decode", "payout-1", "Payment", "nonce 7"],
            ["Node", "nonce 7", "Payment", "Paid"],
          ],
        },
        names: ["Sign", "Keep", "Start", "Send"],
        steps: [
          ["Program", "The key signs, and nothing leaves yet.", "Sign"],
          ["Program", "The bytes go in the table. Then the server stops.", "UPDATE payments"],
          ["Program", "The next start finds them, before any new payment.", "SELECT sent"],
          [
            "Node",
            "The same bytes are the same transaction, sent once or twice.",
            "eth_sendRawTransaction",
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
            ["pack", ["approve", "deposit"], "Steps", "1"],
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
          ["Program", "`Tx.plan` gives one step: `approve + deposit`.", "approve + deposit"],
          [
            "Wallet",
            "On click, confirm the chain and return a batch ID from `wallet_sendCalls`.",
            "wallet_sendCalls",
          ],
          [
            "Program",
            "Keep the ID under the key. The wait gets hashes via `wallet_getCallsStatus`.",
            "wallet_getCallsStatus",
          ],
          [
            "Node",
            "Return the successful receipt, so the page can mark the step `done`.",
            "Batch receipt",
          ],
        ],
      },
      {
        label: "Two clicks",
        summary: "Wait for the approval to land before enabling the deposit button.",
        demo: {
          api: "Tx.plan → Tx.sendOnce × 2",
          moves: [
            ["queue", ["approve", "deposit"], "Steps", "2"],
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
            "Without atomic batches, `Tx.plan` gives `approve` and `deposit` steps.",
            "Two steps",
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
            "Wait for the deposit receipt before marking the second step `done`.",
            "Deposit mined",
          ],
        ],
      },
      {
        label: "After a reload",
        summary: "A step that was made is done at once. The other one is still to sign.",
        demo: {
          api: "Tx.sendOnce(calls, { key })",
          moves: [
            ["decode", "key 1", "Approval", "0xa1…7e"],
            ["Node", "0xa1…7e", "Approval", "Done"],
            ["decode", "key 2", "Deposit", "nothing"],
            ["Wallet", "deposit", "Deposit", "0xd8…4b"],
          ],
        },
        names: ["Read", "Receipt", "Read", "Sign"],
        steps: [
          [
            "Program",
            "The first click finds the approval of the last visit under its key.",
            "Read the key",
          ],
          ["Node", "It is in a block: the step is done, and nothing is signed.", "Approval mined"],
          ["Program", "Nothing is under the key of the deposit.", "Read the key"],
          ["Wallet", "The second click asks for it, once.", "Submit deposit"],
        ],
      },
    ],
  },
  "guides/transactions": {
    family: "guide",
    question: "When does a send of two calls return?",
    paths: [
      {
        label: "Both mined",
        summary:
          "Approve 100 USDC and deposit it with consecutive nonces. Both receipts are ready on the first check.",
        names: ["Simulate", "Approve", "Deposit", "Wait", "Receipts"],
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
            "`Tx.send` returns the two receipts in call order. No block watch starts.",
            "Ordered receipts",
          ],
        ],
      },
      {
        label: "Still pending",
        summary: "Start after both broadcasts. Only the deposit needs another receipt check.",
        names: ["Check", "Pending", "Watch", "Mined", "Receipts"],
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
            "Return both receipts, approval first. Neither transaction was resent.",
            "Both receipts",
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
          ["Program", "A click sets `Connecting` with the chosen wallet’s ID.", "Connecting"],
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
            ["App state", [0, "Disconnected"], [1, "Connecting"], [6, "Disconnected"]],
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
  "rpc/guides/wallets": {
    question: "What does the wallet receive when a page asks what it may do?",
    paths: [
      {
        label: "Connected",
        summary: "Ask a wallet that already shares an account with the page.",
        demo: {
          api: "allowed → wallet_getPermissions",
          moves: [
            ["Wallet", "wallet_getPermissions", "Answer", "1 permission"],
            ["decode", "parentCapability", "Allowed", "eth_accounts"],
          ],
        },
        names: ["Ask", "Read"],
        steps: [
          [
            "Provider",
            "`request` gets `wallet_getPermissions`. No prompt opens.",
            "wallet_getPermissions",
          ],
          [
            "Program",
            "`parentCapability` names the method that the page may call.",
            "eth_accounts",
          ],
        ],
      },
      {
        label: "Not connected",
        summary: "Ask a wallet that has not met the page yet.",
        demo: {
          api: "allowed → wallet_getPermissions",
          moves: [
            ["Wallet", "wallet_getPermissions", "Answer", "[]"],
            ["decode", "[]", "Allowed", "none"],
          ],
        },
        names: ["Ask", "Read"],
        steps: [
          ["Provider", "The wallet answers an empty list.", "wallet_getPermissions"],
          ["Program", "The page may do nothing yet, and that is no failure.", "Empty list"],
        ],
      },
      {
        label: "No such method",
        summary: "Ask a wallet that does not have the method.",
        demo: {
          api: "allowed → UnsupportedMethod",
          moves: [
            ["Wallet", "wallet_getPermissions", "Reply", "4200", true],
            ["decode", "4200", "Error", "Unsupported", true],
          ],
        },
        names: ["Ask", "Fail"],
        steps: [
          ["Wallet", "The wallet refuses with the code `4200`.", "4200"],
          [
            "Program",
            "The code becomes an `RpcError` with the reason `UnsupportedMethod`.",
            "UnsupportedMethod",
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
            'Leave it in place. With `batch: "atomic"`, fail here with `TxUnsupported`.',
            "Not replaced",
          ],
          ["Node", "Take the approval as a transaction of its own.", "1 of 2"],
          ["Node", "Take the deposit, after the approval is in a block.", "2 of 2"],
        ],
      },
    ],
  },
  "guides/your-own-account": {
    question: "What does a contract of your own change in a transaction?",
    paths: [
      {
        label: "The first payment",
        summary: "One transaction: the account runs your contract, and pays two people.",
        demo: {
          api: "Tx.send([ada, bob])",
          moves: [
            ["Node", "code of account", "Account", "0x"],
            ["pack", ["1 to Ada", "1 to Bob"], "Batch", "execute"],
            ["Node", "run both calls", "Batch", "Both pass"],
            ["sign", ["MyAccount", "nonce 8"], "Batch", "Authorized"],
            ["Node", "0x04…, nonce 7", "Account", "0xef0100c18d…"],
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
          ["Node", "Delegate and pay both, in one transaction.", "Type eip7702"],
        ],
      },
      {
        label: "The next one",
        summary: "The account runs the contract already: one signature, and no authorization.",
        demo: {
          api: "Tx.send([ada, bob])",
          moves: [
            ["Node", "code of account", "Account", "0xef0100c18d…"],
            ["pack", ["1 to Ada", "1 to Bob"], "Batch", "execute"],
            ["sign", ["owner", "nonce 9"], "Batch", "Signed"],
            ["Node", "0x02…", "Batch", "Both paid"],
          ],
        },
        names: ["Code", "Encode", "Sign", "Send"],
        steps: [
          ["Node", "Say that the account runs your contract.", "eth_getCode"],
          ["Program", "Write both calls as one call of the account to itself.", "execute"],
          ["Signer", "Sign the transaction, and nothing else.", "1 signature"],
          ["Node", "Pay both, or nobody.", "Type eip1559"],
        ],
      },
    ],
  },
  "guides/bot-key": {
    question: "What can the key of the bot do?",
    paths: [
      {
        label: "Under the limit",
        summary: "A transaction of the bot, which moves tokens of the owner up to a limit.",
        demo: {
          api: "BotAccount(owner).spend(USDC, shop, 5 USDC)",
          moves: [
            ["Node", "code of owner", "Owner", "0xef0100…"],
            ["Node", "spend, as the bot", "Limit", "5 ≤ 12"],
            ["sign", ["bot’s key", "nonce 0"], "Payment", "Signed"],
            ["Node", "0x02…", "Limit", "7 left"],
          ],
        },
        names: ["Code", "Check", "Sign", "Pay"],
        steps: [
          ["Node", "Say that the owner still runs a contract.", "eth_getCode"],
          [
            "Node",
            "Run `spend` as the bot. Over the limit it reverts, and nothing is sent.",
            "eth_estimateGas",
          ],
          ["Signer", "Sign with the key of the bot. The owner signs nothing.", "1 signature"],
          ["Node", "Move 5 USDC from the owner to the shop, and count them.", "Transfer"],
        ],
      },
      {
        label: "Over the limit",
        summary: "The contract refuses while the transaction is tried, so nothing leaves.",
        demo: {
          api: "BotAccount(owner).spend(USDC, shop, 5 USDC)",
          moves: [
            ["Node", "code of owner", "Owner", "0xef0100…"],
            ["Node", "spend, as the bot", "Limit", "5 > 2", true],
            ["decode", "0x…", "Error", "OverTheLimit", true],
          ],
        },
        names: ["Code", "Check", "Fail"],
        steps: [
          ["Node", "Say that the owner still runs a contract.", "eth_getCode"],
          ["Node", "Run `spend` as the bot: it reverts.", "eth_estimateGas"],
          ["Program", "Fail with the error of the contract, and what is left.", "2 left"],
        ],
      },
    ],
  },
  "guides/keys": {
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
        summary: "Submit in the Safe, then show who signs until it is paid.",
        demo: {
          api: "Tx.submit(calls)",
          moves: [
            ["Wallet", "getSafeInfo", "Account", "0x5afe…5afe"],
            ["Wallet", "sendTransactions", "Payment", "1 of 2"],
            ["Wallet", "getTxBySafeTxHash", "Payment", "2 of 2"],
            ["Wallet", "getTxBySafeTxHash", "Payment", "Paid"],
          ],
        },
        names: ["Open", "Submit", "Follow", "Paid"],
        steps: [
          ["Wallet", "The page opens, and is connected to the Safe around it.", "getSafeInfo"],
          ["Wallet", "The owner signs. The page shows who has not.", "sendTransactions"],
          ["Wallet", "A day later, the second owner has signed.", "getTxBySafeTxHash"],
          ["Wallet", "It is executed. The page says so, and stops asking.", "SafeApp.changes"],
        ],
      },
    ],
  },
  "guides/send-from-a-safe": {
    question: "How does a payment go from the first owner to the receipt?",
    paths: [
      {
        label: "Two owners",
        summary: "One signs and proposes, the other signs, and somebody executes.",
        demo: {
          api: "Safe.propose(signed)",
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
          ["Signer", "Your program signs as the first owner.", "Safe.sign"],
          ["Service", "Keep it for the others. No gas was paid.", "Safe.propose"],
          ["Signer", "A day later, the second owner reads it, and signs.", "Safe.sign"],
          ["Node", "Somebody executes it, and pays the gas.", "Safe.execute"],
          ["Node", "`Tx.wait` gives the receipt.", "Read the receipt"],
        ],
      },
      {
        label: "Take it back",
        summary: "An empty transaction with the same number runs in its place.",
        demo: {
          api: "Safe.rejection(payment)",
          moves: [
            ["queue", ["#41", "#42"], "Queue", "2 wait"],
            ["sign", "#42, empty", "Queue", "2 at #42"],
            ["Node", "execute the empty one", "Nonce 42", "Used"],
            ["store", "Replaced", "The payment", "Never runs"],
          ],
        },
        names: ["Waiting", "Reject", "Execute", "Replaced"],
        steps: [
          ["Service", "A payment with a wrong amount waits at 42.", "Safe.waiting"],
          ["Signer", "The owners sign an empty one with the same number.", "Safe.rejection"],
          ["Node", "Somebody executes the empty one.", "Safe.execute"],
          ["Program", "The payment can never run.", "Replaced"],
        ],
      },
    ],
  },
} satisfies Record<string, Trace>;
