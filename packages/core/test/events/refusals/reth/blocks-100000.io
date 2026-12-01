// every Transfer of the chain: more blocks than the node reads at once
// recorded from reth/v2.11.0-b9abbcc/x86_64-unknown-linux-gnu on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x0","toBlock":"latest","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"query exceeds max block range 100000"}}
