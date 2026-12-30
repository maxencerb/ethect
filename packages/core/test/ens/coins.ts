import type { Hex } from "../../src/index.ts";

interface Coin {
  readonly coinType: bigint;
  /** The address as a wallet of the chain shows it. */
  readonly text: string;
  /** The bytes a resolver keeps for it. */
  readonly onchain: Hex.Hex;
}

/** The test vectors of ENSIP-9, but for Ethereum's: https://docs.ens.domains/ensip/9#tests */
export const coins: ReadonlyArray<Coin> = [
  {
    coinType: 0n,
    text: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
    onchain: "0x76a91462e907b15cbf27d5425399ebf6f0fb50ebb88f1888ac",
  },
  {
    coinType: 0n,
    text: "3Ai1JZ8pdJb2ksieUV8FsxSNVJCpoPi8W6",
    onchain: "0xa91462e907b15cbf27d5425399ebf6f0fb50ebb88f1887",
  },
  {
    coinType: 0n,
    text: "BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4",
    onchain: "0x0014751e76e8199196d454941c45d1b3a323f1433bd6",
  },
  {
    coinType: 2n,
    text: "LaMT348PWRnrqeeWArpwQPbuanpXDZGEUz",
    onchain: "0x76a914a5f4d12ce3685781b227c1f39548ddef429e978388ac",
  },
  {
    coinType: 2n,
    text: "MQMcJhpWHYVeQArcZR3sBgyPZxxRtnH441",
    onchain: "0xa914b48297bff5dadecc5f36145cec6a5f20d57c8f9b87",
  },
  {
    coinType: 2n,
    text: "ltc1qdp7p2rpx4a2f80h7a4crvppczgg4egmv5c78w8",
    onchain: "0x0014687c150c26af5493befeed7036043812115ca36c",
  },
  {
    coinType: 3n,
    text: "DBXu2kgc3xtvCUWFcxFE3r9hEYgmuaaCyD",
    onchain: "0x76a9144620b70031f0e9437e374a2100934fba4911046088ac",
  },
  {
    coinType: 3n,
    text: "AF8ekvSf6eiSBRspJjnfzK6d1EM6pnPq3G",
    onchain: "0xa914f8f5d99a9fc21aa676e74d15e7b8134557615bda87",
  },
  {
    coinType: 22n,
    text: "MHxgS2XMXjeJ4if2PRRbWYcdwZPWfdwaDT",
    onchain: "0x76a9146e5bb7226a337fe8307b4192ae5c3fab9fa9edf588ac",
  },
  {
    coinType: 137n,
    text: "0x5aaEB6053f3e94c9b9a09f33669435E7ef1bEAeD",
    onchain: "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed",
  },
  {
    coinType: 144n,
    text: "rf1BiGeXwwQoi8Z2ueFYTEXSwuJYfV2Jpn",
    onchain: "0x004b4e9c06f24296074f7bc48f92a97916c6dc5ea9",
  },
  {
    coinType: 144n,
    text: "X7qvLs7gSnNoKvZzNWUT2e8st17QPY64PPe7zriLNuJszeg",
    onchain: "0x05444b4e9c06f24296074f7bc48f92a97916c6dc5ea9000000000000000000",
  },
  {
    coinType: 145n,
    text: "1BpEi6DfDAUFd7GtittLSdBeYJvcoaVggu",
    onchain: "0x76a91476a04053bda0a88bda5177b86a15c3b29f55987388ac",
  },
  {
    coinType: 145n,
    text: "bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a",
    onchain: "0x76a91476a04053bda0a88bda5177b86a15c3b29f55987388ac",
  },
  {
    coinType: 145n,
    text: "3CWFddi6m4ndiGyKqzYvsFYagqDLPVMTzC",
    onchain: "0xa91476a04053bda0a88bda5177b86a15c3b29f55987387",
  },
  {
    coinType: 145n,
    text: "bitcoincash:ppm2qsznhks23z7629mms6s4cwef74vcwvn0h829pq",
    onchain: "0xa91476a04053bda0a88bda5177b86a15c3b29f55987387",
  },
  {
    coinType: 714n,
    text: "bnb1grpf0955h0ykzq3ar5nmum7y6gdfl6lxfn46h2",
    onchain: "0x40c2979694bbc961023d1d27be6fc4d21a9febe6",
  },
];
