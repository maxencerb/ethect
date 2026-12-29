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
  "walletconnect/guides/connect": {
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
  "walletconnect/guides/wallet": {
    question: "What does your wallet do between a scan and a hash?",
    paths: [
      {
        label: "Connect",
        summary: "The user scans the code of an app, and says yes.",
        demo: {
          app: "Wallet",
          api: "Wallet.pair",
          moves: [
            ["decode", "wc:7f3a…", "App", "7f3a…"],
            ["Relay", "7f3a…", "App", "Example"],
            ["wait", "Connect?", "User", "Yes"],
            ["store", "session", "Session", "Kept"],
            ["Relay", "1 · 8453", "App", "Connected"],
          ],
        },
        names: ["Scan", "Propose", "Ask", "Keep", "Approve"],
        steps: [
          ["Program", "Read the key in the code. Its hash names a mailbox.", "Wallet.pair"],
          ["Service", "Give the proposal the app left there.", "wc_sessionPropose"],
          ["Program", "Show the app, and ask.", "Wallet.run"],
          ["Program", "Agree on a key, and write the session.", "proposal.approve"],
          ["Service", "Tell the app its accounts, chains and methods.", "wc_sessionSettle"],
        ],
      },
      {
        label: "Send",
        summary: "The app asks for a transaction. It is done once.",
        demo: {
          app: "Wallet",
          api: "Wallet.answer(request)",
          moves: [
            ["Relay", "sealed", "Request", "transfer"],
            ["wait", "transfer?", "Request", "Yes"],
            ["store", "transfer", "Request", "Begun"],
            ["Node", "signed bytes", "Hash", "0x9f…1a"],
            ["store", "0x9f…1a", "Request", "Done"],
            ["Relay", "0x9f…1a", "App", "Told"],
          ],
        },
        names: ["Ask", "Confirm", "Begin", "Send", "Write", "Tell"],
        steps: [
          ["Service", "Bring what the app asks. It is checked and read.", "wc_sessionRequest"],
          ["Program", "Show what gets signed, and ask.", "request.ask"],
          ["Program", "Write that it begins.", "KeyValueStore"],
          ["Node", "Take the transaction your signer signed.", "eth_sendRawTransaction"],
          ["Program", "Write the hash, before anybody is told.", "KeyValueStore"],
          ["Service", "Tell the app.", "irn_publish"],
        ],
      },
      {
        label: "Closed meanwhile",
        summary:
          "The phone closes the wallet as it sends. The app is told to look, and nothing is sent twice.",
        demo: {
          app: "Wallet",
          api: "the next start",
          moves: [
            ["store", "transfer", "State", "Begun"],
            ["wait", "closed", "Hash", "Unknown", true],
            ["store", "transfer", "State", "Begun"],
            ["Relay", "-32603", "App", "Look first", true],
          ],
        },
        names: ["Begin", "Close", "Read", "Tell"],
        steps: [
          ["Program", "Write that it begins, then send.", "KeyValueStore"],
          ["Program", "The phone closes the wallet. Nobody knows what was sent.", "Closed"],
          ["Program", "At the next start, find a request that was begun.", "KeyValueStore"],
          ["Service", "Tell the app that it may have been sent.", "Not sent again"],
        ],
      },
    ],
  },
  "walletconnect/wallet": {
    question: "What does a wallet find when it opens?",
    paths: [
      {
        label: "A question",
        summary: "An app asked while the wallet was closed.",
        demo: {
          app: "Wallet",
          api: "Wallet.requests",
          moves: [
            ["store", "sessions", "Sessions", "1"],
            ["Relay", "a81d…", "Mailbox", "1 message"],
            ["decode", "sealed", "Ask", "Message"],
          ],
        },
        names: ["Read", "Listen", "Show"],
        steps: [
          ["Program", "Read the sessions in the store.", "KeyValueStore"],
          ["Service", "Give what came while the wallet was closed.", "irn_subscribe"],
          ["Program", "Check it, read it, and show it.", "Wallet.requests"],
        ],
      },
      {
        label: "An answer to send",
        summary: "The user said yes, and the network was gone.",
        demo: {
          app: "Wallet",
          api: "Wallet.layer",
          moves: [
            ["store", "requests", "Done", "0x9f…1a"],
            ["Relay", "0x9f…1a", "App", "Told"],
          ],
        },
        names: ["Read", "Tell"],
        steps: [
          ["Program", "Find a request that is done, with its answer.", "KeyValueStore"],
          ["Service", "Bring the answer to the app. Nothing is signed.", "irn_publish"],
        ],
      },
    ],
  },
  "walletconnect/wallet/proposal": {
    question: "What does an app get of what a wallet has?",
    paths: [
      {
        label: "In common",
        summary: "The session is the part of the offer that the app asked for.",
        demo: {
          app: "Wallet",
          api: "proposal.approve",
          moves: [
            ["test", ["asked 1 · 10", "has 1 · 8453"], "Chains", "1"],
            ["hash", "shared key", "Mailbox", "a81d…"],
            ["Relay", "settle", "Mailbox", "a81d…"],
            ["Relay", "public key", "App", "Connected"],
          ],
        },
        names: ["Compare", "Agree", "Settle", "Answer"],
        steps: [
          ["Program", "Keep the chains and methods both sides have.", "Wallet.Offer"],
          [
            "Program",
            "Make the key both sides share. Its hash names the mailbox of the session.",
            "X25519",
          ],
          ["Service", "Leave what is approved in the new mailbox.", "wc_sessionSettle"],
          ["Service", "Give the app the key that opens it.", "wc_sessionPropose"],
        ],
      },
      {
        label: "Nothing in common",
        summary: "The app wants a chain the wallet does not have.",
        demo: {
          app: "Wallet",
          api: "proposal.approve",
          moves: [
            ["test", ["asked 10", "has 1 · 8453"], "Chains", "None", true],
            ["Relay", "5100", "App", "Refused", true],
          ],
        },
        names: ["Compare", "Refuse"],
        steps: [
          ["Program", "Find no chain that both sides have.", "Unsupported"],
          ["Service", "Tell the app why.", "5100"],
        ],
      },
    ],
  },
  "walletconnect/wallet/request": {
    question: "What stands between a question and a signature?",
    paths: [
      {
        label: "Answered",
        summary: "Checked, shown, begun, done, told.",
        demo: {
          app: "Wallet",
          api: "request.answerWith(work)",
          moves: [
            ["test", ["account", "chain", "method"], "Request", "Allowed"],
            ["store", "0x4869", "Request", "Begun"],
            ["sign", "Hi", "Signature", "0x5c1e…1b"],
            ["store", "0x5c1e…1b", "Request", "Done"],
            ["Relay", "sealed", "App", "Told"],
          ],
        },
        names: ["Check", "Begin", "Work", "Write", "Tell"],
        steps: [
          ["Program", "Look at the session again: the user may have changed it.", "Session"],
          ["Program", "Write that the work begins.", "KeyValueStore"],
          ["Signer", "Sign what was shown.", "Wallet.handle"],
          ["Program", "Write the answer.", "KeyValueStore"],
          ["Service", "Tell the app, again if the network is away.", "irn_publish"],
        ],
      },
      {
        label: "Not of the session",
        summary: "An app asks for another account. Nobody sees the question.",
        demo: {
          app: "Wallet",
          api: "wc_sessionRequest",
          moves: [
            ["test", "0x7099…79c8", "Allowed", "No", true],
            ["Relay", "4100", "App", "Refused", true],
          ],
        },
        names: ["Check", "Refuse"],
        steps: [
          ["Program", "Look for the account in the session.", "Session"],
          ["Service", "Tell the app that it is not allowed.", "4100"],
        ],
      },
      {
        label: "Too late",
        summary: "The user says yes after the app stopped waiting.",
        demo: {
          app: "Wallet",
          api: "Wallet.answer(request)",
          moves: [
            ["wait", "time is over", "App", "Gone"],
            ["test", "expiresAt", "In time", "No", true],
          ],
        },
        names: ["Wait", "Check"],
        steps: [
          ["Program", "The question stays on the screen, and the time goes by.", "request.over"],
          ["Program", "Sign nothing: the app may have asked again.", "Nothing is signed"],
        ],
      },
    ],
  },
  "walletconnect/wallet/session": {
    question: "How does an app follow the account the user picks?",
    paths: [
      {
        label: "Another account",
        summary: "The wallet changes the session, and the app hears it.",
        demo: {
          app: "Wallet",
          api: "session.update",
          moves: [
            ["store", "0x7099…79c8", "Session", "Kept"],
            ["Relay", "update", "App", "0x7099…79c8"],
            ["Relay", "event", "Page", "accountsChanged"],
          ],
        },
        names: ["Keep", "Update", "Tell"],
        steps: [
          ["Program", "Write the session. The wallet goes by it from now on.", "KeyValueStore"],
          ["Service", "Bring the app all the accounts again.", "wc_sessionUpdate"],
          ["Service", "Say that the account changed.", "wc_sessionEvent"],
        ],
      },
      {
        label: "Disconnected",
        summary: "The user disconnects an app from the wallet.",
        demo: {
          app: "Wallet",
          api: "session.disconnect",
          moves: [
            ["store", "session", "Session", "Forgotten"],
            ["Relay", "delete", "App", "Disconnected"],
          ],
        },
        names: ["Forget", "Tell"],
        steps: [
          ["Program", "Forget the session, and every request of that app.", "KeyValueStore"],
          ["Service", "Tell the app, now or at the next start.", "wc_sessionDelete"],
        ],
      },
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
          [
            "Service",
            "Listen to that session. What the wallet said meanwhile comes first.",
            "irn_subscribe",
          ],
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
  "walletconnect/apps": {
    question: "What does each app have of its own?",
    paths: [
      {
        label: "Connect",
        summary: "The user picks Rainbow: the code and the session are those of Rainbow.",
        demo: {
          api: "Connection.connect(rainbow)",
          moves: [
            ["store", "me.rainbow", "Sessions", "0"],
            ["pack", "wc:7f3a…", "Rainbow", "Code"],
            ["Wallet", "connect?", "Account", "0xf39f…2266"],
            ["store", "me.rainbow", "Sessions", "1"],
          ],
        },
        names: ["Look", "Show", "Approve", "Keep"],
        steps: [
          ["Program", "Look for a session made for Rainbow, and find none.", "eth_requestAccounts"],
          ["Program", "Show a code, and the link that opens Rainbow on it.", "shows: Code"],
          ["Wallet", "The user scans it with Rainbow, and approves.", "wc_sessionSettle"],
          ["Program", "Keep the session with the app that was picked.", "Connected"],
        ],
      },
      {
        label: "Pay",
        summary: "The phone has the request: the page has the link that opens Rainbow on it.",
        demo: {
          api: "Tx.send",
          moves: [
            ["Relay", "transfer", "Request", "Waits"],
            ["pack", "rnbwapp.com/wc", "Rainbow", "Link"],
            ["Wallet", "transfer?", "Hash", "0x9f…1a"],
            ["pack", "undefined", "Rainbow", "None"],
          ],
        },
        names: ["Ask", "Show", "Approve", "Hide"],
        steps: [
          ["Service", "Carry the request to the phone.", "wc_sessionRequest"],
          ["Program", "Show the link that opens Rainbow on this request.", "shows: App"],
          ["Wallet", "The user approves, and the phone answers.", "eth_sendTransaction"],
          ["Program", "Show nothing any more.", "0x9f…1a"],
        ],
      },
      {
        label: "Another app",
        summary: "The code of Rainbow is scanned with another wallet.",
        demo: {
          api: "Connection.connect(rainbow)",
          moves: [
            ["pack", "wc:7f3a…", "Rainbow", "Code"],
            ["Wallet", "connect?", "Peer", "Other wallet"],
            ["test", ["Other wallet", "Rainbow"], "Name", "Other wallet"],
          ],
        },
        names: ["Show", "Approve", "Name"],
        steps: [
          ["Program", "Show the code of Rainbow.", "shows: Code"],
          ["Wallet", "The user scans it with another wallet, and approves.", "wc_sessionSettle"],
          ["Program", "Give the entry the name and the icon of that wallet.", "Wallets.changes"],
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
  "walletconnect/directory": {
    question: "When does a picker load hundreds of wallets?",
    paths: [
      {
        label: "All wallets",
        summary: "The list is short until the user asks for all wallets.",
        demo: {
          api: "Wallets.more",
          moves: [
            ["pack", "Wallets.get", "Wallets", "9"],
            ["Server", "page=1", "Wallets", "101"],
            ["Server", "page=6", "Wallets", "571"],
          ],
        },
        names: ["Open", "Load", "Finish"],
        steps: [
          ["Program", "List the wallets of the site, and load nothing.", "Wallets.get"],
          ["Service", "Give the first hundred: the list has them at once.", "GET /v3/wallets"],
          ["Service", "Give the last ones: the list is whole.", "GET /v3/wallets"],
        ],
      },
      {
        label: "Next visit",
        summary: "The user connected a wallet of the directory last time.",
        demo: {
          api: "Connection.reconnect",
          moves: [
            ["store", "localStorage", "Sessions", "1"],
            ["pack", "com.example", "Wallets", "10"],
            ["decode", "session", "Account", "0xf39f…2266"],
          ],
        },
        names: ["Look", "List", "Connect"],
        steps: [
          ["Program", "Find the wallet in the store, with its session.", "Wallets.get"],
          ["Program", "List it, and load nothing.", "Wallets.changes"],
          ["Program", "Connect with its accounts and its chain.", "Connected"],
        ],
      },
      {
        label: "Offline",
        summary: "The network goes away while the wallets load.",
        demo: {
          api: "Wallets.more",
          moves: [
            ["Server", "page=2", "Wallets", "201"],
            ["Server", "page=3", "Failure", "Unreachable", true],
            ["Server", "page=3", "Wallets", "301"],
          ],
        },
        names: ["Load", "Fail", "Retry"],
        steps: [
          ["Service", "Give the second hundred.", "GET /v3/wallets"],
          ["Service", "Give no answer. The list keeps what it has.", "Wallets.Error"],
          ["Program", "Run it again: it goes on with the third hundred.", "Wallets.more"],
        ],
      },
    ],
  },
  "walletconnect/server": {
    question: "What happens to a message whose reader is away?",
    paths: [
      {
        label: "Kept",
        summary: "The app publishes while the wallet is closed.",
        demo: {
          api: "RelayServer.layer",
          moves: [
            ["Relay", "irn_publish", "Waits", "1 message"],
            ["Relay", "irn_subscribe", "Wallet", "Has it"],
            ["Relay", "read", "Waits", "Nothing"],
          ],
        },
        names: ["Keep", "Give", "Forget"],
        steps: [
          ["Service", "Keep the message for the time it asks for.", "irn_publish"],
          ["Service", "Give it to the wallet that follows the topic.", "irn_subscription"],
          ["Service", "Forget it once the wallet says that it read it.", "result: true"],
        ],
      },
      {
        label: "Not read",
        summary: "The wallet is closed before it read what it was given.",
        demo: {
          api: "RelayServer.layer",
          moves: [
            ["Relay", "message", "Wallet", "Closed", true],
            ["Relay", "irn_subscribe", "Wallet", "Has it"],
            ["Relay", "read", "Waits", "Nothing"],
          ],
        },
        names: ["Give", "Again", "Forget"],
        steps: [
          [
            "Service",
            "Give the message. The socket closes, so it waits again.",
            "irn_subscription",
          ],
          ["Service", "Give it to the next socket of the same wallet.", "irn_subscription"],
          ["Service", "Forget it once the wallet says that it read it.", "result: true"],
        ],
      },
      {
        label: "Refused",
        summary: "A client comes with a token for another relay.",
        demo: {
          api: "RelayServer.layer",
          moves: [
            ["sign", "wss://other…", "Token", "eyJ…"],
            ["Relay", "eyJ…", "Socket", "3000", true],
          ],
        },
        names: ["Sign", "Refuse"],
        steps: [
          ["Program", "A client signs a token for each relay it goes to.", "Ed25519"],
          ["Service", "Read which relay it names. It is not this one.", "Invalid audience"],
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
