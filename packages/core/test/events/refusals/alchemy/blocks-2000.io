// a gateway that reads any range with few logs, and says how many blocks it reads whatever they hold
// not recorded: quoted in https://github.com/ethers-io/ethers.js/issues/4703
>> {"jsonrpc":"2.0","id":43,"method":"eth_getLogs","params":[{"fromBlock":"0x0","toBlock":"latest","topics":["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"]}]}
<< {"jsonrpc":"2.0","id":43,"error":{"code":-32602,"message":"Log response size exceeded. You can make eth_getLogs requests with up to a 2K block range and no limit on the response size, or you can request any block range with a cap of 10K logs in the response. Based on your parameters and the response size limit, this block range should work: [0x0, 0xd043b8]"}}
