// every Transfer of one token since the first block, on the free plan of a gateway
// recorded from https://eth.drpc.org on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x1","toBlock":"latest","address":"0xdac17f958d2ee523a2206206994597c13d831ec7","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"id":1,"jsonrpc":"2.0","error":{"message":"ranges over 100 blocks are not supported on free plan","code":35}}
