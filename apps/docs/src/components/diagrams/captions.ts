// One text alternative per diagram. It is the visible `<figcaption>`, and it is all that is
// left of a diagram in the Markdown outputs (`/llms.txt`, `/llms-full.txt`, the `.md` of each
// page), which drop the drawing: each one states the whole mechanism, as a sentence.
export const captions = {
  TwoServices:
    "A program asks two services. Transport is your node: reads, simulations and receipts come from it. Signer is the wallet, or a key: accounts and signatures come from it. A send asks the signer to sign, then the node for the receipt.",
  ThreeLayers:
    "Three layers, each over the one before. Wallets is the list of what is installed. Connection is the one wallet the user clicked, with its accounts and its chain. Signer.connected sends every signature to that wallet.",
  MergedReads:
    "Reads issued together are merged into one eth_call to Multicall3. The node runs them at one block and answers once, and each read gets its own result back.",
  SendPlan:
    "Tx.plan turns the same calls into steps, one per signature. A local key signs them together as two transactions. A wallet that batches takes them as one batch, all or nothing. A wallet that does not is asked once per call, and the second waits for the first to be in a block.",
  IndexerPages:
    "The past comes as pages of several blocks, then one page per block. When a block is replaced, the next page starts at that block and replaces everything after it.",
  NonceLock:
    "Three sends started at once. Each holds the lock only while it takes its nonce, signs and sends, so they leave in order with nonces 7, 8 and 9. All three then wait for their receipts at the same time.",
  ReaderLookup:
    "A read is run with yield*. It looks Call.Reader up by its key in the context of its fiber, where the layer of the transport put it, and the reader asks the node through the Transport. The definition the read was made from imports its types and no reader: a program ships the code that reads only with the layer that gives it.",
  OperationPath:
    "Your program makes one operation of its calls, and the owner signs it. The bundler puts it in a transaction. On the chain, the entry point checks the signature and has your account run the calls. The bundler is paid back by the paymaster, or by the account.",
  AccountCallers:
    "Your account holds its address, its tokens and its limits, and runs the code of your contract. Your key calls execute, which runs a batch, and limit. The key of the bot calls spend, up to its limit. Anyone else is refused by each of them, and can only send ether or tokens.",
  HydratedCard:
    "What the browser asks for a card of four reads, symbol, decimals, allowance and balanceOf, when it starts and at its next read. With nothing sent, it asks the four in one request, then the balance: 5 calls in 2 requests. Hydrated with what Call.recorded gave at latest, it asks the balance alone each time: 2 calls in 2 requests. Rendered at one block hash with Call.recorded and read at that hash, it asks nothing, then at latest the allowance and the balance in one request: 2 calls in 1 request.",
  WithdrawalDays:
    "A withdrawal is started on the L2, then proved and finalised on Ethereum. In December 2026, one from Base can be finalised 5 days after the claim it is proved with, and at least 1 day after the proof. One from OP Mainnet or Unichain can be finalised 7 days after the proof.",
  SealedRelay:
    "The code goes from your app to the phone through its camera, and holds a key: no server sees it. Every message after it goes through the relay, sealed with a key that only your app and the phone have.",
  OneSocket:
    "The first tab opens the one socket to the relay. The other tabs ask it to publish and to listen, and hear every message it hears. When that tab closes, one of them takes its place.",
  OwnWallet:
    "The page of this guide: the list, the code of a wallet, the account. The markup and the styles are yours, and what they show and do is that of the button.",
  WalletDemo:
    "A small page with the button. Yes Wallet says yes to all that it is asked, after a second or two. Phone Wallet shows a code, which scans itself after six seconds. Nope Wallet says no.",
} as const;

export type DiagramName = keyof typeof captions;
