// a client that says how many blocks were asked for before it says its limit: not read
// recorded from nitro/v3.13.0-rc.9+b72783f-20261116T155937Z/linux-arm64/go1.27.3 on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x1","toBlock":"latest","address":"0xdac17f958d2ee523a2206206994597c13d831ec7","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"query spans 528963820 blocks (1 to 528963820), but only 10000000 are allowed for this request; narrow the block range"}}
