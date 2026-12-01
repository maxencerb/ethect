// every Transfer of the last 100000 blocks: a range it reads, with more logs than it gives at once
// recorded from reth/v2.11.0-b9abbcc/x86_64-unknown-linux-gnu on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x1934dc1","toBlock":"0x194d460","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"query exceeds max results 20000, retry with the range 26430913-26430956"}}
