// every Transfer of one token since the first block, on the public endpoint of a gateway
// recorded from https://ethereum.public.blockpi.network/v1/rpc/public on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x1","toBlock":"latest","address":"0xdac17f958d2ee523a2206206994597c13d831ec7","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"id":1,"jsonrpc":"2.0","error":{"code":-32602,"message":"eth_getLogs is limited to 5000 block range. Please check the parameter requirements at  https://docs.blockpi.io/documentations/api-reference"}}
