// the same, where the wallet compares the transaction with its chain as it signs: it is not sent
// not recorded: written from the source of Uniswap Extension, main at 675b2c959: dappRequests/saga.ts
>> {"method":"eth_sendTransaction","params":[{"from":"0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266","to":"0x70997970c51812dc3a010c7d01b50e0d17dc79c8","value":"0x1","chainId":"0x2105"}]}
<< {"error":{"code":-32603,"message":"Mismatched chainId - expected active chain: 1, received: 8453"}}
