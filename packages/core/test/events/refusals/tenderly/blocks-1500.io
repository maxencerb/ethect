// a gateway that says its limit in the data of its error, with no access key
// recorded from https://mainnet.gateway.tenderly.co on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x1","toBlock":"latest","address":"0xdac17f958d2ee523a2206206994597c13d831ec7","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"id":1,"jsonrpc":"2.0","error":{"code":-32602,"message":"invalid params","data":"Block range too large: maximum 1500 blocks without an access key. Try [0x1, 0x5dd], or use an access key for larger ranges."}}
