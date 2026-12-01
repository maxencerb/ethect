// a range it reads, with more logs than it gives at once (--rpc.logs.maxresults)
// not recorded: written from the source of Erigon 3.9.0: getLogsV3 in rpc/jsonrpc/eth_receipts.go
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x194d078","toBlock":"0x194d460","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"query returns too many logs, narrow your filter: 20000"}}
