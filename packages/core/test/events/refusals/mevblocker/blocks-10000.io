// every Transfer of one token since the first block, through a relay that says how many blocks were asked for
// recorded from https://rpc.mevblocker.io on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x1","toBlock":"latest","address":"0xdac17f958d2ee523a2206206994597c13d831ec7","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"range 26697270 exceeds limit of 10000"}}
