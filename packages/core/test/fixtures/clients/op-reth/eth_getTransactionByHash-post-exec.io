// the record of type 0x7d the sequencer adds at the end of a block (Unichain Sepolia): no `nonce`, no `to`, no signature
// recorded from op-reth/v2.12.0-rc.1-1f6ece60/x86_64-linux on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_getTransactionByHash","params":["0x9b54901aa0556182323b5500c836e2018f40f178dc484a0f06922bd6a3ac0d01"]}
<< {"jsonrpc":"2.0","id":1,"result":{"blockHash":"0x2f8aff9af558163c156c17187a8d69e594d387a2ac9a278ca2681babeecd7655","blockNumber":"0x43bccb6","blockTimestamp":"0x6b297a02","from":"0x0000000000000000000000000000000000000000","gas":"0x0","hash":"0x9b54901aa0556182323b5500c836e2018f40f178dc484a0f06922bd6a3ac0d01","input":"0xcc0184043bccb6c5c4028209c4","transactionIndex":"0x3","type":"0x7d","value":"0x0"}}
