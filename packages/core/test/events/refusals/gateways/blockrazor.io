// a gateway with words of its own for its limit on blocks: not read, so the range is halved
// recorded from https://eth.blockrazor.xyz on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x194c0d8","toBlock":"0x194d460","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"log query range must not exceed 25 blocks"}}
