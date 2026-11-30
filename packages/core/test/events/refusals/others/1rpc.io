// a gateway whose words hold two numbers, the first of which is not its limit: not read
// recorded from https://1rpc.io/eth on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x1","toBlock":"latest","address":"0xdac17f958d2ee523a2206206994597c13d831ec7","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"jsonrpc":"2.0","error":{"code":-32602,"message":"eth_getLogs is limited to 0 - 50 blocks range"},"id":1}
