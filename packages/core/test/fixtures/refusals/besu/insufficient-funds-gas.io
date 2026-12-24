// eth_estimateGas with a fee, from an account that cannot pay the gas
// recorded from besu/v26.11.3/linux-aarch_64/openjdk-java-25 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_estimateGas","params":[{"from":"0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A","to":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","value":"0x0","data":"0x","maxFeePerGas":"0x4a817c800"}]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32004,"message":"Upfront gas cost exceeds account balance"}}
