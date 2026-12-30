// a transaction for Base that its user approves once the page moved to Ethereum: it is not sent
// not recorded: written from the source of Uniswap Extension, main at 675b2c959: dappRequests/saga.ts
>> {"method":"eth_sendTransaction","params":[{"from":"0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266","to":"0x70997970c51812dc3a010c7d01b50e0d17dc79c8","value":"0x1","chainId":"0x2105"}]}
<< {"error":{"code":-32603,"message":"Dapp changed chains while this request was pending - reviewed on: 8453, now connected to: 1"}}
