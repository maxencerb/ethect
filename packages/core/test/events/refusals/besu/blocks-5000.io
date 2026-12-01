// a range wider than the node was started to read (--rpc-max-logs-range): the limit is the data of the error
// not recorded: written from the source of Besu, its main branch on 2026-11-30: EthGetLogs.java and RpcErrorType.java
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x0","toBlock":"latest","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32005,"message":"Requested range exceeds maximum RPC range limit","data":"5000"}}
