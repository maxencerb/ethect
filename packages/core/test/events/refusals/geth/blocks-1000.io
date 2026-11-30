// a range wider than the node was started to read (--rpc.rangelimit)
// not recorded: written from the source of Geth v1.17.10: Filter.Logs in eth/filters/filter.go
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x0","toBlock":"latest","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"exceed maximum block range 1000"}}
