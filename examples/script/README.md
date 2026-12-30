# script

Pays everyone in a file from the terminal, in one transaction or not at all. It shows what it would do,
asks, pays, and leaves a file to check. Started twice, it pays once.

```sh
vp install
cd examples/script && vp run dev
```

You need [Foundry](https://getfoundry.sh). `vp install` builds the library. `dev` builds it again
when it has changed, then starts a local chain with an account that holds ether and tokens, and runs
the script on four payments. The password is `test`. Stop it anywhere with Ctrl-C.

```
to,amount,token
alice.eth,2500,USDC
0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65,0.25,ETH
```

A token is `ETH`, `USDC`, `USDT`, `WETH`, or the address of any other. The key comes from a key file of
Foundry, `--keystore <name>`, or from a seed phrase, `--phrase`. The password and the phrase are asked,
and never shown. `--dry-run` stops before the question.

## What to look at

| File                                 | Shows                                                                               |
| ------------------------------------ | ----------------------------------------------------------------------------------- |
| [`src/main.ts`](src/main.ts)         | the whole script: its options, the key, the question, what it says at the end       |
| [`src/file.ts`](src/file.ts)         | the lines of the file, and what is wrong with each                                  |
| [`src/payments.ts`](src/payments.ts) | names to addresses, amounts to units                                                |
| [`src/plan.ts`](src/plan.ts)         | what would happen: totals, each payment tried alone, the gas of the one transaction |
| [`src/pay.ts`](src/pay.ts)           | sign, write down, send, and find out how it ended                                   |
| [`src/record.ts`](src/record.ts)     | the file beside the payroll, whole or absent                                        |

## All or nobody

The account pays everyone itself, in one transaction. EIP-7702 gives it the code of a contract that runs
several calls: the first run signs that too, in the same transaction. If one payment fails, all of them
do.

- **A contract that splits what it is sent** needs an approval for each token first. Those are
  transactions of their own, and a run cut between two leaves one behind.
- **A transaction for each person** pays half of them when the fifth fails.

The code is `Simple7702Account`, of the authors of ERC-4337. It lets only the account itself, or an
ERC-4337 operation the account signed, make it act. The account keeps the code after the payroll:
`Delegation.revoke` takes it away. One payment alone needs none of this, and is a plain transaction.

## It pays once

Before the transaction leaves, `payroll.csv.paid.json` is on the disk, with the signed bytes. A run that
finds this file asks for no key and signs nothing. The same bytes can be sent again and again: they have
one nonce, and are mined once. While it waits, they are sent again every 15 seconds: a node can forget.

| The run is cut                         | The next one                                                           |
| -------------------------------------- | ---------------------------------------------------------------------- |
| before the file is written             | starts from the beginning: nothing was sent                            |
| after it, before the node has it       | sends the same bytes                                                   |
| when the node took it and said nothing | sees that the node has it, and waits for its block                     |
| after its block                        | reads the block, and says what was paid                                |
| by nothing, and another run starts     | one of the two creates the file and pays. The other says so, and stops |

A file that is there and cannot be read stops the run: the payroll may be paid already.

The file ends with the block and the cost of the gas. It says who earns what, so only you can read it.

A transaction can succeed and pay nothing: a token that says yes and moves nothing, or an account whose
code was taken away. A line the chain has no trace of gets a question mark, and the exit code is 1.

## What it leaves out

Read this before you run it with real money.

- **The record goes with the name of the file.** Rename or copy the payroll, or delete its record, and it
  is paid again. Keep the two together, and give each month a file of its own.
- **It does not raise the fees.** They are twice the base fee of the moment. If the network gets more
  expensive than that, the payment waits, for hours perhaps. The same command goes on waiting.
- **One block is enough for it.** Run the command again after 15 minutes, when the block is final: if a
  reorg took the payment back, it sends it again.
- **An account with other code is left alone.** If it runs another EIP-7702 contract already, several
  payments are refused.
- **It knows Ethereum and a local chain.** For another, add it to `chains` in `main.ts`, and its tokens
  in `payments.ts`.

## On mainnet

Make the key once, with `cast wallet import payroll --interactive`. Put the URL of your node in `.env`,
which git ignores, as `RPC_URL`. Without it, a public node sees your payroll.

```sh
vp run @ethect/core#build
node --env-file=.env src/main.ts payroll.csv --keystore payroll --dry-run
node --env-file=.env src/main.ts payroll.csv --keystore payroll
```

Its exit code is 0 when everyone is paid, or when you stopped it at a question by an answer other than
`yes`. Pay yourself a little first, in a file of its own.

## Tests

```sh
vp test
```

They run the script in a process of its own on a local chain, type the password, and kill it: once it
signed, before the node has the transaction and after, and while it waits for a block. They also run it
in two terminals at once, after a reorg, and in a folder it cannot write.
