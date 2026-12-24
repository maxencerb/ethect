// eth_simulateV1 of a transfer from an account that holds nothing
// recorded from Nethermind/v2.2.2+be201120-f/linux-arm64/dotnet10.0.14 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_simulateV1","params":[{"blockStateCalls":[{"calls":[{"from":"0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A","to":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","value":"0xde0b6b3a7640000","data":"0x"},{"from":"0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A","to":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","value":"0xde0b6b3a7640000","data":"0x"}]}]},"latest"]}
<< {"jsonrpc":"2.0","error":{"code":-38014,"message":"Insufficient funds to pay for gas fees and value for a transaction"},"id":1}
