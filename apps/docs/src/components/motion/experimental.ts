import type { Trace } from "./trace.ts";

export const experimental = {
  "guides/frame-transactions": {
    question: "What is left when the second call fails?",
    paths: [
      {
        label: "One by one",
        summary: "A local key sends two transactions. The deposit fails, and the approval stays.",
        demo: {
          api: "Tx.send([approve, deposit])",
          moves: [
            ["sign", ["approve", "deposit"], "Signed", "2"],
            ["Node", "nonce 7: approve", "First", "Mined"],
            ["Node", "nonce 8: deposit", "Second", "Reverted", true],
          ],
        },
        names: ["Sign", "Approve", "Deposit"],
        steps: [
          ["Signer", "Sign two transactions, one for each call.", "Two signatures"],
          ["Node", "The first one is in a block: the vault may spend 1 USDC.", "Approval mined"],
          ["Node", "The second one fails. The approval is not undone.", "Approval stays"],
        ],
      },
      {
        label: "With frames",
        summary: "The same calls in one transaction. The deposit fails, and nothing is approved.",
        demo: {
          api: "Tx.send([approve, deposit])",
          moves: [
            ["pack", ["accept", "approve", "deposit"], "Frames", "3"],
            ["sign", ["3 frames", "nonce 7"], "Signed", "1"],
            ["Node", "nonce 7: 3 frames", "Result", "Rolled back", true],
          ],
        },
        names: ["Frames", "Sign", "Undone"],
        steps: [
          ["Program", "Write one frame that accepts, then one for each call.", "Three frames"],
          ["Signer", "Sign the one transaction that holds them.", "One signature"],
          ["Node", "The deposit fails, and the approval is undone with it.", "Nothing approved"],
        ],
      },
    ],
  },
  "reference/experimental/frame-signer": {
    question: "Can a second transaction be sent at once?",
    paths: [
      {
        label: "First one",
        summary: "Two payments go out as one transaction, and give one hash.",
        demo: {
          api: "Tx.send([payAlice, payBob])",
          moves: [
            ["Node", "eth_simulateV1", "Gas", "2 limits each"],
            ["sign", ["3 frames", "nonce 7"], "Raw", "0x06…"],
            ["Node", "0x06…", "Hash", "0x9f…1a"],
          ],
        },
        names: ["Measure", "Sign", "Send"],
        steps: [
          ["Node", "Run both calls to know what each one uses.", "eth_simulateV1"],
          ["Signer", "Sign one transaction with both calls.", "One signature"],
          ["Node", "Take the transaction, and give its hash.", "eth_sendRawTransaction"],
        ],
      },
      {
        label: "The next one",
        summary: "A node keeps one waiting per account, so the signer waits for its block.",
        demo: {
          api: "Tx.send(payCarol)",
          moves: [
            ["Node", "0x9f…1a", "Before", "Pending"],
            ["push", "Block 106", "Before", "Mined"],
            ["Node", "nonce 8", "Hash", "0x3c…7e"],
          ],
        },
        names: ["Ask", "Wait", "Send"],
        steps: [
          ["Node", "The transaction before is in no block yet.", "Still pending"],
          ["Node", "A new block holds it.", "Block 106"],
          ["Node", "Take the next transaction, with nonce `8`.", "eth_sendRawTransaction"],
        ],
      },
    ],
  },
  "reference/experimental/frame-tx": {
    question: "What does each function add to a transaction?",
    paths: [
      {
        label: "Prepare to submit",
        summary: "Three functions take a payment of 1 USDC from its frames to its hash.",
        demo: {
          api: "FrameTx.prepare → sign → submit",
          moves: [
            ["Node", "transfer(bob, 1000000n)", "Ready", "Nonce 7"],
            ["sign", ["hash 0x9f…1a", "key"], "Proofs", "1"],
            ["Node", "0x06…", "Hash", "0x9f…1a"],
          ],
        },
        names: ["Prepare", "Sign", "Submit"],
        steps: [
          ["Node", "Give the nonce, the fees, and what the call uses.", "FrameTx.prepare"],
          ["Signer", "Sign the hash. It does not change once signed.", "FrameTx.sign"],
          ["Node", "Take the bytes, and give the hash back.", "FrameTx.submit"],
        ],
      },
      {
        label: "Read it back",
        summary: "A transaction of two calls that went together. The second one failed.",
        demo: {
          api: "FrameTx.receipt(hash)",
          moves: [
            ["Node", "0x9f…1a", "Frames", "3"],
            ["Node", "receipt 0x9f…1a", "Statuses", "0x1 0x3 0x0"],
            ["decode", ["0x1", "0x3", "0x0"], "Outcomes", "Rolled back"],
          ],
        },
        names: ["Frames", "Receipt", "Outcome"],
        steps: [
          ["Node", "Say which frames the transaction has.", "eth_getTransactionByHash"],
          ["Node", "Say how each of them ended.", "Its receipt"],
          [
            "Program",
            "Name them: `succeeded`, `rolledBack` and `failed`, each at the place of its frame.",
            "Three outcomes",
          ],
        ],
      },
    ],
  },
  "reference/experimental/frame": {
    question: "Which frames stand when one fails?",
    paths: [
      {
        label: "In a batch",
        summary:
          "The deposit fails. Its approval goes with it, and the transfer after them stands.",
        demo: {
          api: "Frame.batch([approve, deposit])",
          moves: [
            ["execute", "approve(vault, 1000000n)", "Batch", "1 of 2"],
            ["execute", "deposit(1000000n, me)", "Batch", "Undone", true],
            ["execute", "transfer(bob, 5n)", "Transfer", "Stands"],
          ],
        },
        names: ["Approve", "Deposit", "Transfer"],
        steps: [
          ["Chain", "The approval succeeds. It is tied to the deposit.", "Succeeded, for now"],
          ["Chain", "The deposit fails, so the approval is undone.", "Both undone"],
          ["Chain", "The transfer is a `Frame.call`: it runs all the same.", "Transfer stands"],
        ],
      },
      {
        label: "On its own",
        summary: "Two frames of `Frame.call`. The first one fails, and the second one runs.",
        demo: {
          api: "Frame.call(transfer)",
          moves: [
            ["execute", "transfer(alice, 5n)", "First", "Failed", true],
            ["execute", "transfer(bob, 5n)", "Second", "Stands"],
          ],
        },
        names: ["First", "Second"],
        steps: [
          ["Chain", "The first transfer fails. Nothing is tied to it.", "First fails"],
          ["Chain", "The second transfer runs.", "Second stands"],
        ],
      },
    ],
  },
  "reference/experimental/prover": {
    question: "What does a key sign?",
    paths: [
      {
        label: "A private key",
        summary: "The key signs 32 bytes, and the protocol finds its account.",
        demo: {
          api: "Prover.privateKey(key)",
          moves: [
            ["hash", ["frames", "nonce", "fees"], "Hash", "0x9f…1a"],
            ["sign", "0x9f…1a", "Proof", "65 bytes"],
            ["test", ["length", "65"], "Checked", "Yes"],
          ],
        },
        names: ["Hash", "Sign", "Check"],
        steps: [
          ["Program", "Hash all of the transaction but its proofs.", "SHAKE256"],
          ["Signer", "Sign the first 32 bytes of it.", "prove(hash)"],
          ["Program", "The proof has the length that was signed.", "65 bytes"],
        ],
      },
      {
        label: "Another curve",
        summary: "The prover says 40 bytes, and a longer proof. Nothing else differs.",
        demo: {
          api: "FrameTx.sign(transaction)",
          moves: [
            ["hash", ["frames", "nonce", "fees"], "Hash", "40 bytes"],
            ["sign", "40 bytes", "Proof", "6772 bytes"],
            ["test", ["length", "6772"], "Checked", "Yes"],
          ],
        },
        names: ["Hash", "Sign", "Check"],
        steps: [
          ["Program", "Hash all of the transaction but its proofs.", "SHAKE256"],
          ["Signer", "Sign the first 40 bytes of it.", "prove(hash)"],
          ["Program", "The proof has the length that was signed.", "6772 bytes"],
        ],
      },
    ],
  },
} satisfies Record<string, Trace>;
