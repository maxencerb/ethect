// eth_estimateGas of a transfer of more than the account holds
// recorded from zkSync/v2.0 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_estimateGas","params":[{"from":"0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a","to":"0x70997970c51812dc3a010c7d01b50e0d17dc79c8","value":"0xde0b6b3a7640000"}]}
<< {"jsonrpc":"2.0","error":{"code":3,"message":"insufficient funds for gas + value. balance: 228400000, fee: 0, value: 1000000000000000000","data":"0x"},"id":1}
