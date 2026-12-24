// eth_estimateGas of a transfer from an account that holds nothing
// recorded from Nethermind/v2.2.2+be201120-f/linux-arm64/dotnet10.0.14 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_estimateGas","params":[{"from":"0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A","to":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","value":"0xde0b6b3a7640000","data":"0x"}]}
<< {"jsonrpc":"2.0","error":{"code":-32000,"message":"failed with 16777216 gas: insufficient funds for gas * price + value: address 0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A have 0 want 1000000000000000000"},"id":1}
