// a range it reads, with more logs than it gives at once (JsonRpc.MaxLogsPerResponse): it has no limit on blocks
// not recorded: written from the source of Nethermind 2.4.0: eth_getLogs in Nethermind.JsonRpc/Modules/Eth/EthRpcModule.cs
>> {"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x194d078","toBlock":"0x194d460","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32005,"message":"Too many logs requested. Max logs per response is 20000."}}
