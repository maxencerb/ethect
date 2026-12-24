// every Transfer of one token since the first block, on a public endpoint of Base
// recorded from https://rpc.baseazul.dev on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x1","toBlock":"latest","address":"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"block range exceeds limit of 1000 blocks (use explicit hex block numbers when spanning tags)"}}
