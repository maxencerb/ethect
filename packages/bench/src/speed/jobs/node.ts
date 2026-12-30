/** What asks a node: one that answers from memory, with no latency (`../rpc/node.ts`). */
import { Address, Call, Erc20, Ev, Tx } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { Layer } from "effect";
import * as Ethers from "ethers";
import * as Ox from "ox";
import { erc20Abi, parseAbiItem } from "viem";
import { ethers, layers, runtimeOf, signer, viem, viemWallet } from "../rpc/clients.ts";
import { fixtures } from "../rpc/node.ts";
import { address, type Job } from "./job.ts";

const OWNER = Address.makeUnsafe(address(1));
const TO = Address.makeUnsafe(address(2));
const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const owners = Array.from({ length: 100 }, (_, index) => Address.makeUnsafe(address(index)));

const ethect = await runtimeOf(layers.provider);
const http = await runtimeOf(layers.http);
const sending = await runtimeOf(Layer.merge(layers.provider, signer));
const wallet = viemWallet();

const abi = ["function balanceOf(address owner) view returns (uint256)"];
const token = new Ethers.Contract(USDC, abi, ethers.provider).getFunction("balanceOf");
const transfer = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);
const transfers = new Ethers.Interface([
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
const oxTransfer = Ox.AbiEvent.from(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);
/** The three tokens that the logs of the node are of. */
const tokens = [
  Address.makeUnsafe("0xdAC17F958D2ee523a2206206994597C13D831ec7"),
  USDC,
  Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2"),
];
const range = { fromBlock: 0x1960118n, toBlock: 0x1960181n };

const lower = (value: unknown) => String(value ?? "-").toLowerCase();
const amounts = (list: ReadonlyArray<any>) => list.map(String).join();

/** What every library says of a block and its transactions. */
const blockOf = (block: any) =>
  [
    block.number,
    block.gasUsed,
    block.timestamp,
    ...(block.prefetchedTransactions ?? block.transactions).map((tx: any) =>
      [tx.hash, lower(tx.from), lower(tx.to), tx.nonce, tx.gasLimit ?? tx.gas, tx.value].join(),
    ),
  ].join("\n");
const receiptOf = (receipt: any) =>
  [
    receipt.transactionHash ?? receipt.hash,
    receipt.blockNumber,
    receipt.gasUsed,
    receipt.logs.map((log: any) => [lower(log.address), log.topics, log.data].join()).join(";"),
  ].join("|");
const transfersOf = (list: ReadonlyArray<any>) =>
  list
    .map((each) => {
      const { from, to, value } = each.args ?? each;
      return `${lower(from)} ${lower(to)} ${value}`;
    })
    .join("\n");

export const node: Readonly<Record<string, Job>> = {
  "balance-http": {
    title: "read a balance over HTTP",
    contenders: {
      ethect: () => http.runPromise(Eth.getBalance(OWNER, "latest")),
      viem: () => viem.http.getBalance({ address: OWNER }),
      ethers: () => ethers.http.getBalance(OWNER),
    },
    same: String,
  },
  read: {
    title: "read a contract",
    contenders: {
      ethect: () => ethect.runPromise(Erc20(USDC).balanceOf(OWNER)),
      viem: () =>
        viem.provider.readContract({
          address: USDC,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [OWNER],
        }),
      ethers: () => token(OWNER),
    },
    same: String,
  },
  multicall: {
    title: "read 100 balances in one call",
    contenders: {
      ethect: () =>
        ethect.runPromise(Call.all(owners.map((owner) => Erc20(USDC).balanceOf(owner)))),
      viem: () =>
        viem.provider.multicall({
          contracts: owners.map(
            (owner) =>
              ({
                address: USDC,
                abi: erc20Abi,
                functionName: "balanceOf",
                args: [owner],
              }) as const,
          ),
          allowFailure: false,
          batchSize: 0,
        }),
    },
    same: amounts,
  },
  block: {
    title: "read a block of 295 transactions",
    contenders: {
      ethect: () => ethect.runPromise(Eth.getBlockByNumber("latest", true)),
      viem: () => viem.provider.getBlock({ includeTransactions: true }),
      ethers: () => ethers.provider.getBlock("latest", true),
      ox: () => Ox.Block.fromRpc(fixtures.block),
    },
    same: blockOf,
  },
  logs: {
    title: "read and decode 5,000 transfers",
    contenders: {
      ethect: () => ethect.runPromise(Ev.logs(Erc20.Transfer, { address: tokens, ...range })),
      viem: () => viem.provider.getLogs({ address: tokens, event: transfer, ...range }),
      ethers: async () => {
        const logs = await ethers.provider.getLogs({
          address: tokens,
          topics: [transfers.getEvent("Transfer")!.topicHash],
          ...range,
        });
        return logs.map((log) => transfers.parseLog(log));
      },
      ox: () =>
        fixtures.logs.map((log) => Ox.AbiEvent.decode(oxTransfer, Ox.Log.fromRpc(log) as never)),
    },
    same: transfersOf,
  },
  send: {
    title: "prepare, sign and send ether",
    contenders: {
      ethect: () => sending.runPromise(Tx.submit({ to: TO, value: 1n })),
      viem: () => wallet.sendTransaction({ to: TO, value: 1n }),
      ethers: () => ethers.wallet.sendTransaction({ to: TO, value: 1n }),
    },
    same: (sent) => String((sent.hashes?.[0] ?? sent.hash ?? sent).length),
  },
  wait: {
    title: "wait for a transaction already mined",
    contenders: {
      ethect: () => ethect.runPromise(Tx.wait(fixtures.receipt.transactionHash)),
      viem: () =>
        viem.provider.waitForTransactionReceipt({ hash: fixtures.receipt.transactionHash }),
      ethers: () => ethers.provider.waitForTransaction(fixtures.receipt.transactionHash),
    },
    same: receiptOf,
  },
};
