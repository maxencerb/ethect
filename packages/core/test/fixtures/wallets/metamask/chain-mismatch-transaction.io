// a transaction for another chain than the network client it is given to
// not recorded: written from the source of MetaMask 13.61.1, which sends one from a page all the same: 4982.090064f962b94df876d2.js
>> {"method":"eth_sendTransaction","params":[{"from":"0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266","to":"0x70997970c51812dc3a010c7d01b50e0d17dc79c8","value":"0x1","chainId":"0x1"}]}
<< {"error":{"code":-32602,"message":"Invalid transaction params: chainId must match the network client, got: 0x1, expected: 0x2105"}}
