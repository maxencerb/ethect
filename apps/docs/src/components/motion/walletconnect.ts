import type { Trace } from "./trace.ts";

type Path = Trace["paths"][number];

const refused: Path = {
  label: "Refused",
  summary: "The user says no on the phone.",
  demo: {
    api: "WalletConnect.connect → approval",
    moves: [
      ["Relay", "proposal", "Mailbox", "7f3a…"],
      ["Wallet", "connect?", "Answer", "5000", true],
      ["decode", "5000", "Answer", "SignerRejected", true],
    ],
  },
  names: ["Propose", "Refuse", "Fail"],
  steps: [
    ["Program", "Publish the proposal in the mailbox of the code.", "wc_sessionPropose"],
    ["Wallet", "The user refuses. The answer is an error.", "5000"],
    ["Program", "`approval` fails, and the keys are forgotten.", "SignerRejected"],
  ],
};

export const walletconnect = {
  "guides/walletconnect": {
    question: "How does a scanned code become a signer?",
    paths: [
      {
        label: "Connect",
        summary: "Show a code, and wait for the phone that scans it.",
        demo: {
          api: "WalletConnect.connect",
          moves: [
            ["hash", "key 91c2…", "Mailbox", "7f3a…"],
            ["Relay", "proposal", "Mailbox", "7f3a…"],
            ["Wallet", "public key", "Session", "New key"],
            ["Wallet", "1 · 8453", "Account", "0xf39f…2266"],
            ["store", "session", "Session", "Kept"],
          ],
        },
        names: ["Code", "Propose", "Agree", "Settle", "Keep"],
        steps: [
          [
            "Program",
            "Make a key. The code holds it, and its hash names a mailbox.",
            "Make the code",
          ],
          ["Service", "Leave a sealed proposal in that mailbox.", "wc_sessionPropose"],
          ["Wallet", "Scan the code, and answer with a public key.", "The user approves"],
          ["Wallet", "Say which accounts it approved, on which chains.", "wc_sessionSettle"],
          ["Program", "Keep the session in the store, and give it.", "yield* approval"],
        ],
      },
      {
        label: "Sign",
        summary: "Ask the phone for a signature, and read the answer.",
        demo: {
          api: "Signer.signMessage",
          moves: [
            ["pack", ["personal_sign", "Hello"], "Message", "Sealed"],
            ["Relay", "sealed", "Message", "1108"],
            ["Wallet", "Hello", "Signature", "0x5c1e…1b"],
          ],
        },
        names: ["Seal", "Relay", "Sign"],
        steps: [
          ["Program", "Seal the request with the key of the session.", "wc_sessionRequest"],
          ["Service", "Carry what it cannot read, and ask for a notification.", "irn_publish"],
          [
            "Wallet",
            "Show the message. The user signs, and the answer comes back sealed.",
            "personal_sign",
          ],
        ],
      },
      refused,
    ],
  },
  walletconnect: {
    question: "What does an app hear from a phone, and when?",
    paths: [
      {
        label: "Next visit",
        summary: "Find the session of the last visit in the store.",
        demo: {
          api: "WalletConnect.sessions",
          moves: [
            ["store", "localStorage", "Sessions", "1"],
            ["Relay", "a81d…", "Mailbox", "a81d…"],
            ["decode", "session", "Account", "0xf39f…2266"],
          ],
        },
        names: ["Read", "Listen", "Use"],
        steps: [
          ["Program", "Read the sessions kept in the store.", "KeyValueStore"],
          ["Service", "Listen to it. What the wallet said meanwhile comes first.", "irn_subscribe"],
          ["Program", "Give the sessions. The wallet was asked nothing.", "sessions"],
        ],
      },
      {
        label: "A change",
        summary: "Follow the account and the chain the user picks on the phone.",
        demo: {
          api: "session.on → accountsChanged",
          moves: [
            ["announce", "update", "Account", "0x7099…79c8"],
            ["store", "0x7099…79c8", "Session", "Kept"],
            ["decode", "0x7099…79c8", "Event", "accountsChanged"],
          ],
        },
        names: ["Update", "Keep", "Tell"],
        steps: [
          ["Wallet", "Say which accounts are approved from now on.", "wc_sessionUpdate"],
          ["Program", "Write the session to the store.", "KeyValueStore"],
          ["Program", "Tell whoever listens to the provider.", "accountsChanged"],
        ],
      },
    ],
  },
  "walletconnect/connect": {
    question: "What is agreed between the code and the session?",
    paths: [
      {
        label: "Approved",
        summary: "Two keys, one after the other: the one of the code, then the one of the session.",
        demo: {
          api: "WalletConnect.connect",
          moves: [
            ["hash", "key 91c2…", "Mailbox", "7f3a…"],
            ["Relay", "proposal", "Mailbox", "7f3a…"],
            ["Wallet", "public key", "Key", "Shared"],
            ["hash", "shared key", "Mailbox", "a81d…"],
            ["Wallet", "settle", "Accounts", "2"],
          ],
        },
        names: ["Make", "Propose", "Answer", "Derive", "Settle"],
        steps: [
          ["Program", "Make the key of the code, and a key pair for the session.", "uri"],
          ["Service", "Leave the proposal in the mailbox of the code.", "wc_sessionPropose"],
          ["Wallet", "Answer with its own public key.", "The user approves"],
          ["Program", "Derive the key both sides now share, and its mailbox.", "X25519, then HKDF"],
          ["Wallet", "Say what it approved, in that mailbox.", "wc_sessionSettle"],
        ],
      },
      refused,
      {
        label: "No answer",
        summary: "Nobody scans the code in the five minutes it lasts.",
        demo: {
          api: "WalletConnect.connect → approval",
          moves: [
            ["Relay", "proposal", "Mailbox", "7f3a…"],
            ["wait", "5 minutes", "Answer", "None", true],
            ["decode", "None", "Answer", "NoAnswer", true],
          ],
        },
        names: ["Propose", "Wait", "Fail"],
        steps: [
          ["Service", "Leave the proposal in the mailbox of the code.", "wc_sessionPropose"],
          ["Program", "Wait for a wallet.", "5 minutes"],
          ["Program", "`approval` fails: show a new code.", "NoAnswer"],
        ],
      },
    ],
  },
  "walletconnect/session": {
    question: "Which requests reach the phone?",
    paths: [
      {
        label: "Answered here",
        summary: "What the session knows is answered in the page.",
        demo: {
          api: 'session.request("eth_accounts")',
          moves: [
            ["select", ["chain 1", "chain 8453"], "Chain", "chain 1"],
            ["decode", "session", "Accounts", "0xf39F…2266"],
          ],
        },
        names: ["Chain", "Answer"],
        steps: [
          ["Provider", "Take the chain the session is on.", "eth_accounts"],
          ["Provider", "Give the accounts the wallet approved there.", "No message"],
        ],
      },
      {
        label: "Asked of the phone",
        summary: "A transaction goes to the wallet, which signs and sends it.",
        demo: {
          api: "Tx.submit(call)",
          moves: [
            ["test", ["send", "chain 1"], "Approved", "Yes"],
            ["Relay", "sealed", "Message", "1108"],
            ["Wallet", "transfer", "Hash", "0x9f…1a"],
          ],
        },
        names: ["Check", "Relay", "Send"],
        steps: [
          [
            "Provider",
            "Check that the wallet approved the method on this chain.",
            "Approved methods",
          ],
          ["Service", "Carry the sealed request, and ask for a notification.", "wc_sessionRequest"],
          [
            "Wallet",
            "The user approves. The wallet sends, and answers with the hash.",
            "eth_sendTransaction",
          ],
        ],
      },
      {
        label: "App offline",
        summary: "The wallet sends while the app has no network. The answer is not lost.",
        demo: {
          api: "Tx.submit(call)",
          moves: [
            ["Relay", "sealed", "Message", "1108"],
            ["Wallet", "transfer", "Hash", "0x9f…1a"],
            ["wait", "offline", "Answer", "At the relay"],
            ["Relay", "a81d…", "Hash", "0x9f…1a"],
          ],
        },
        names: ["Relay", "Send", "Wait", "Catch up"],
        steps: [
          ["Service", "Carry the sealed request to the phone.", "wc_sessionRequest"],
          ["Wallet", "The user approves, and the wallet sends.", "eth_sendTransaction"],
          ["Program", "The app has no network. The relay keeps the answer.", "15 minutes"],
          ["Service", "Give the answer once the app is back.", "irn_subscribe"],
        ],
      },
      {
        label: "Not approved",
        summary: "A method the wallet did not approve is never sent.",
        demo: {
          api: 'session.request("eth_sign")',
          moves: [
            ["test", ["eth_sign", "chain 1"], "Approved", "No", true],
            ["decode", "No", "Error", "4200", true],
          ],
        },
        names: ["Check", "Fail"],
        steps: [
          ["Provider", "Look for the method among those the wallet approved.", "Approved methods"],
          ["Provider", "Fail, and say which method and which chain.", "4200"],
        ],
      },
    ],
  },
  "walletconnect/wallets": {
    question: "When does a picker show a code?",
    paths: [
      {
        label: "A click",
        summary: "No session yet: the page shows a code, and the click waits.",
        demo: {
          api: "Connection.connect(wallet)",
          moves: [
            ["store", "localStorage", "Sessions", "0"],
            ["pack", "wc:7f3a…", "Code", "wc:7f3a…"],
            ["Wallet", "connect?", "Account", "0xf39f…2266"],
            ["pack", "undefined", "Code", "None"],
          ],
        },
        names: ["Look", "Show", "Approve", "Hide"],
        steps: [
          [
            "Program",
            "Look for a session of an earlier visit, and find none.",
            "eth_requestAccounts",
          ],
          ["Program", "Give the page a code to draw.", "WalletConnect.code"],
          ["Wallet", "The user scans it, and approves.", "wc_sessionSettle"],
          ["Program", "Give no code any more. The click has its accounts.", "Connected"],
        ],
      },
      {
        label: "Next visit",
        summary: "A session is in the store: nothing is shown.",
        demo: {
          api: "Connection.reconnect",
          moves: [
            ["store", "localStorage", "Sessions", "1"],
            ["decode", "session", "Account", "0xf39f…2266"],
          ],
        },
        names: ["Look", "Connect"],
        steps: [
          ["Program", "Find the last session in the store.", "eth_accounts"],
          ["Program", "Connect with its accounts and its chain.", "Connected"],
        ],
      },
    ],
  },
  "walletconnect/relay": {
    question: "Which tab does the relay answer?",
    paths: [
      {
        label: "One tab",
        summary: "Open a socket, listen to a mailbox, and acknowledge what comes.",
        demo: {
          api: "Relay.webSocket",
          moves: [
            ["sign", "identity", "Token", "eyJ…"],
            ["Relay", "eyJ…", "Socket", "Open"],
            ["Relay", "a81d…", "Message", "Sealed"],
          ],
        },
        names: ["Token", "Open", "Listen"],
        steps: [
          ["Program", "Sign a token with the identity kept in the store.", "Ed25519"],
          ["Service", "Open the socket with the token and the project id.", "wss://…?auth=…"],
          ["Service", "Give what waited in the mailbox, then what comes.", "irn_subscribe"],
        ],
      },
      {
        label: "Two tabs",
        summary: "The second tab asks the first one, which has the socket.",
        demo: {
          api: "Relay.acrossTabs",
          moves: [
            ["queue", ["tab 1", "tab 2"], "Socket", "tab 1"],
            ["Relay", "request", "From", "tab 2"],
            ["select", ["tab 1", "tab 2"], "Answer", "tab 2"],
          ],
        },
        names: ["Lock", "Ask", "Answer"],
        steps: [
          ["Program", "The first tab takes a lock, and opens the socket.", "navigator.locks"],
          [
            "Program",
            "The second one asks the first, which publishes the request.",
            "BroadcastChannel",
          ],
          [
            "Program",
            "Every tab hears the answer. The one that asked reads it.",
            "irn_subscription",
          ],
        ],
      },
      {
        label: "A tab closes",
        summary: "The tab with the socket goes, and another takes its place.",
        demo: {
          api: "Relay.acrossTabs → tab closed",
          moves: [
            ["select", ["tab 1", "tab 2"], "Socket", "tab 2"],
            ["Relay", "a81d…", "Mailbox", "a81d…"],
            ["Relay", "kept", "Message", "Again"],
          ],
        },
        names: ["Lock", "Open", "Catch up"],
        steps: [
          ["Program", "The lock is free: the next tab has it.", "navigator.locks"],
          ["Service", "Open a socket, and listen to what the tabs still want.", "irn_subscribe"],
          ["Service", "Give again each message that no tab had read.", "irn_subscription"],
        ],
      },
    ],
  },
} satisfies Record<string, Trace>;
