// a transaction its node refuses, as Geth does: more than the account holds
// recorded from MetaMask/13.61.1 on 2026-12-24
>> {"method":"eth_sendTransaction","params":[{"from":"0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266","to":"0x70997970c51812dc3a010c7d01b50e0d17dc79c8","value":"0x1"}]}
<< {"error":{"code":-32603,"message":"RPC 0x2105 Infura eth_sendRawTransaction: insufficient funds for gas * price + value: balance 1000000000000000000, tx cost 2000420000000000000, overshot 1000420000000000000"}}
