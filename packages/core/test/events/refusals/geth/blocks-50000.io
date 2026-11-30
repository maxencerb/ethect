// every Transfer of the chain, asked through a gateway in front of Geth: its words, with a colon and a code of the gateway
// recorded from Geth/v1.17.10-stable-1df30b18/linux-amd64/go1.25.14 on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x0","toBlock":"latest","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"jsonrpc":"2.0","error":{"code":-32701,"message":"exceed maximum block range: 50000"},"id":1}
