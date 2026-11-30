// every Transfer of one token since the first block: more blocks than the node reads at once
// recorded from erigon/3.8.2-8a3f3b2c/linux-amd64/go1.27.4 on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x1","toBlock":"latest","address":"0xdac17f958d2ee523a2206206994597c13d831ec7","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"id":1,"jsonrpc":"2.0","error":{"code":-32602,"message":"query block range exceeds server limit, narrow your filter: 1000"}}
