// a transaction its node refuses, as Geth does: no tip
// recorded from MetaMask/13.61.1 on 2026-12-24
>> {"method":"eth_sendTransaction","params":[{"from":"0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266","to":"0x70997970c51812dc3a010c7d01b50e0d17dc79c8","value":"0x1"}]}
<< {"error":{"code":-32603,"message":"RPC 0x2105 Infura eth_sendRawTransaction: transaction gas price below minimum: gas tip cap 0, minimum needed 1"}}
