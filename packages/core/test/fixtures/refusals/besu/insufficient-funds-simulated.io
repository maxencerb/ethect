// eth_simulateV1 of a transfer from an account that holds nothing
// recorded from besu/v26.11.3/linux-aarch_64/openjdk-java-25 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_simulateV1","params":[{"blockStateCalls":[{"calls":[{"from":"0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A","to":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","value":"0xde0b6b3a7640000","data":"0x"},{"from":"0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A","to":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","value":"0xde0b6b3a7640000","data":"0x"}]}]},"latest"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-38014,"message":"transfer value 0xde0b6b3a7640000 exceeds transaction sender account balance 0x0 for sender 0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a"}}
