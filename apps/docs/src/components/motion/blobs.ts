import type { Trace } from "./trace.ts";

// The scenes of blobs: the guide, and the pages of `Blob`.
export const blobs = {
  "guides/blobs": {
    question: "What happens to the data of a blob?",
    paths: [
      {
        label: "Post",
        summary: "Write the data as a blob, prove it, and send it beside a transaction.",
        demo: {
          api: "Tx.send(call, { fields: { sidecar } })",
          moves: [
            ["pack", ["32 bytes", "0x80", "zeros"], "Blob", "131,072 bytes"],
            ["hash", "131,072 bytes", "Sidecar", "128 proofs"],
            ["Node", "gas, fees, blob price", "Sidecar", "2 × blob price"],
            ["sign", "0x01ab…3f", "Signed", "0x03…"],
            ["Node", "0x03…, and the blob", "Signed", "1 receipt"],
          ],
        },
        names: ["Write", "Prove", "Price", "Sign", "Send"],
        steps: [
          [
            "Program",
            "Write the data as numbers of 32 bytes, with a zero in front.",
            "Blob.fromBytes",
          ],
          [
            "Program",
            "Compute a commitment and 128 proofs, with the KZG library you provide.",
            "Blob.sidecar",
          ],
          ["Node", "Give the gas, the fees, and what a blob costs now.", "eth_blobBaseFee"],
          ["Signer", "Sign the transaction, which holds the name of the blob.", "1 signature"],
          [
            "Node",
            "Take the transaction with the blob and its proofs beside it.",
            "eth_sendRawTransaction",
          ],
        ],
      },
      {
        label: "Read back",
        summary: "Find the name of the blob on chain, and the data in a beacon node.",
        demo: {
          api: "Blob.ofTransaction(hash)",
          moves: [
            ["Node", "transaction 0x9c…e1", "Name", "0x01ab…3f"],
            ["Beacon", "blob 0x01ab…3f", "Blob", "131,072 bytes"],
            ["decode", "131,072 bytes", "Data", "32 bytes"],
          ],
        },
        names: ["Name", "Fetch", "Read"],
        steps: [
          ["Node", "Give the transaction, with the name of its blob.", "eth_getTransactionByHash"],
          ["Service", "The beacon node gives the blob, for 18 days.", "GET beacon/blobs/{slot}"],
          ["Program", "Take the data out of the blob.", "Blob.toBytes"],
        ],
      },
    ],
  },
  "reference/blob": {
    question: "Where is a blob, once it is sent?",
    paths: [
      {
        label: "Beside",
        summary: "The transaction goes in a block. The blob goes to the beacon nodes.",
        demo: {
          api: "Tx.send → Blob.ofTransaction",
          moves: [
            ["pack", ["transaction", "blob", "proofs"], "Sent", "0x03…"],
            ["Node", "0x03…", "On chain", "0x01ab…3f"],
            ["Beacon", "blob 0x01ab…3f", "Blob", "131,072 bytes"],
          ],
        },
        names: ["Join", "Mine", "Read"],
        steps: [
          ["Program", "Put the blob and its proofs beside the signed transaction.", "The sidecar"],
          ["Node", "Mine the transaction. It holds the name of the blob.", "Type eip4844"],
          ["Service", "A beacon node keeps the blob for 18 days.", "Blob.Source"],
        ],
      },
    ],
  },
  "reference/blob/from-bytes": {
    question: "How do bytes become blobs?",
    paths: [
      {
        label: "One blob",
        summary: "The data, a byte that ends it, and zeros.",
        demo: {
          api: "Blob.fromBytes(bytes)",
          moves: [
            ["pack", ["40 bytes", "0x80"], "Data", "41 bytes"],
            ["pack", ["00 + 31 bytes", "00 + 10 bytes"], "Numbers", "2 of 4,096"],
            ["pack", ["2 numbers", "4,094 zeros"], "Blobs", "1"],
          ],
        },
        names: ["End", "Split", "Fill"],
        steps: [
          ["Program", "Add `0x80` after the data, which says where it ends.", "End: 0x80"],
          ["Program", "Write 31 bytes at a time, each after a zero.", "Numbers of 32 bytes"],
          ["Program", "Fill the rest of the blob with zeros.", "131,072 bytes"],
        ],
      },
      {
        label: "Several",
        summary: "Data that is longer than a blob goes on in the next one.",
        demo: {
          api: "Blob.fromBytes(bytes)",
          moves: [
            ["pack", ["200,000 bytes", "0x80"], "Data", "200,001 bytes"],
            ["pack", ["126,976 bytes", "73,025 bytes"], "Blobs", "2"],
          ],
        },
        names: ["End", "Split"],
        steps: [
          ["Program", "Add the byte that ends the data.", "End: 0x80"],
          ["Program", "Put 126,976 bytes in each blob, until none is left.", "2 blobs"],
        ],
      },
      {
        label: "And back",
        summary: "Find the end in the last blob, and take the data before it.",
        demo: {
          api: "Blob.toBytes(blobs)",
          moves: [
            ["decode", "2 blobs", "Data", "253,952 bytes"],
            ["test", ["last byte set", "0x80"], "Data", "Ends here"],
            ["decode", "253,952 bytes", "Data", "200,000 bytes"],
          ],
        },
        names: ["Join", "End", "Cut"],
        steps: [
          ["Program", "Join the 31 bytes of each number of each blob.", "31 of 32 bytes"],
          ["Program", "Find the last byte that is not a zero: it has to be `0x80`.", "End: 0x80"],
          ["Program", "Give what comes before it.", "The data"],
        ],
      },
    ],
  },
  "reference/blob/sidecar": {
    question: "What proves a blob?",
    paths: [
      {
        label: "Proven",
        summary: "A commitment stands for the blob. A proof goes with each part of it.",
        demo: {
          api: "Blob.sidecar([blob])",
          moves: [
            ["hash", "131,072 bytes", "Commitment", "0x87b9…d746"],
            ["execute", ["blob", "128 parts"], "Proofs", "128"],
            ["hash", "0x87b9…d746", "Name", "0x01ab…3f"],
          ],
        },
        names: ["Commit", "Prove", "Name"],
        steps: [
          ["Program", "Ask the KZG library for the commitment to the blob.", "48 bytes"],
          ["Program", "Ask it for the proof of each of the 128 parts.", "128 × 48 bytes"],
          [
            "Program",
            "Hash the commitment: it is the name of the blob on chain.",
            "versionedHashes",
          ],
        ],
      },
      {
        label: "Refused",
        summary: "A library that gives one proof for the blob is told so, before a node is.",
        demo: {
          api: "Blob.sidecar([blob])",
          moves: [
            ["execute", ["blob", "old library"], "Proofs", "1"],
            ["test", ["1 proof", "128"], "Sidecar", "Kzg", true],
          ],
        },
        names: ["Prove", "Count"],
        steps: [
          ["Program", "The library gives one proof, as before Osaka.", "1 proof"],
          ["Program", 'Fail with `Blob.Error` `"Kzg"`: no node takes it.', "Blob.Error"],
        ],
      },
    ],
  },
  "reference/blob/kzg": {
    question: "When is the KZG library loaded?",
    paths: [
      {
        label: "Loaded",
        summary: "Once, with the layer. Every blob after it uses the same library.",
        demo: {
          api: "Blob.kzg(load)",
          moves: [
            ["execute", ["c-kzg", "its setup"], "Library", "Loaded"],
            ["execute", ["commitment", "blob 1"], "Proven", "1"],
            ["execute", ["proofs", "blob 2"], "Proven", "2"],
          ],
        },
        names: ["Load", "First", "Second"],
        steps: [
          ["Program", "Run `load` when the layer is built.", "About a second"],
          ["Program", "Prove the first blob with it.", "Blob.sidecar"],
          ["Program", "Prove the next one: nothing is loaded again.", "The same library"],
        ],
      },
    ],
  },
  "reference/blob/of-transaction": {
    question: "How are the blobs of a transaction found?",
    paths: [
      {
        label: "Beacon node",
        summary: "The names from your node, the blobs from a beacon node.",
        demo: {
          api: "Blob.ofTransaction(hash)",
          moves: [
            ["Node", "transaction 0x9c…e1", "Names", "0x01ab…3f"],
            ["Node", "block 0x5d…07", "Slot", "1,786,824,023 s"],
            ["Beacon", "genesis, spec", "Slot", "15,000,000"],
            ["Beacon", "blob 0x01ab…3f", "Blobs", "1"],
          ],
        },
        names: ["Names", "Time", "Slot", "Fetch"],
        steps: [
          ["Node", "Give the names of the blobs, and the block.", "eth_getTransactionByHash"],
          ["Node", "Give the time of the block.", "eth_getBlockByHash"],
          ["Service", "Say when the chain began and how long a slot lasts.", "Asked once"],
          ["Service", "Give each blob, by the slot and its name.", "GET beacon/blobs/{slot}"],
        ],
      },
      {
        label: "Too old",
        summary: "After 18 days, a beacon node does not have it any more.",
        demo: {
          api: "Blob.ofTransaction(hash)",
          moves: [
            ["decode", "transaction 0x9c…e1", "Names", "0x01ab…3f"],
            ["Beacon", "blob 0x01ab…3f", "Blobs", "Not found", true],
            ["Store", "blob 0x01ab…3f", "Blobs", "1"],
          ],
        },
        names: ["Names", "Gone", "Archive"],
        steps: [
          ["Program", "Take the names of the blobs out of the transaction.", "blobVersionedHashes"],
          ["Service", 'Answer that it is not there: `Blob.Error` `"NotFound"`.', "NotFound"],
          ["Service", "Ask an archive, as another `Blob.Source`.", "Your own Source"],
        ],
      },
    ],
  },
  "reference/blob/attach": {
    question: "What does a node take, for a transaction with blobs?",
    paths: [
      {
        label: "Attach",
        summary: "Compare the names, then write the blobs beside the transaction.",
        demo: {
          api: "Blob.attach(raw, sidecar)",
          moves: [
            ["decode", "0x03f8…", "Names", "0x01ab…3f"],
            ["test", ["0x01ab…3f", "0x01ab…3f"], "Names", "The same"],
            ["pack", ["transaction", "1", "sidecar"], "Bytes", "0x03fa…"],
          ],
        },
        names: ["Read", "Compare", "Join"],
        steps: [
          ["Program", "Read the names of the blobs in the signed transaction.", "Signed names"],
          ["Program", "Compare them with the names of the sidecar.", "versionedHashes"],
          ["Program", "Write both as one list, with the form of the proofs.", "What a node takes"],
        ],
      },
      {
        label: "Detach",
        summary: "Take the transaction out of what a node is given.",
        demo: {
          api: "Blob.detach(bytes)",
          moves: [
            ["decode", "0x03fa…", "Parts", "5 items"],
            ["pack", ["0x03", "transaction"], "Raw", "0x03f8…"],
            ["pack", ["blobs", "commitments", "proofs"], "Sidecar", "1 blob"],
          ],
        },
        names: ["Read", "Raw", "Blobs"],
        steps: [
          ["Program", "Read the list: the transaction, the form, and the three parts.", "RLP list"],
          [
            "Program",
            "Write the transaction alone. Its hash is the one on chain.",
            "The transaction",
          ],
          ["Program", "Give the rest as a sidecar.", "Blob.Sidecar"],
        ],
      },
    ],
  },
} satisfies Record<string, Trace>;
