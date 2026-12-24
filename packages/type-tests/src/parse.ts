/** Contracts from signatures and from a JSON ABI, as an application declares and uses them. */
import {
  Abi,
  type AbiError,
  type Address,
  Call,
  Contract,
  type Err,
  type Ev,
  Fn,
  type Hex,
  type Revert,
  type Transport,
} from "@ethect/core";
import { Effect } from "effect";
import { expectType, type Same } from "./assert.js";

declare const SEAPORT: Address.Address;
declare const NFT: Address.Address;
declare const user: Address.Address;
declare const data: Hex.Hex;

/** What any read can fail with, beyond the errors of its contract. */
type ReadError = Revert.Revert | AbiError.AbiError | Transport.Error;
/** What a function returns. */
type Returned<D> = D extends Fn.Data<infer A, any, any> ? A : never;

// --- Seaport, from its signatures: structs that hold structs --------------------
export const Seaport = Abi.parse([
  "constructor(address conduitController)",
  "struct AdditionalRecipient { uint256 amount; address recipient; }",
  "struct AdvancedOrder { OrderParameters parameters; uint120 numerator; uint120 denominator; bytes signature; bytes extraData; }",
  "struct BasicOrderParameters { address considerationToken; uint256 considerationIdentifier; uint256 considerationAmount; address offerer; address zone; address offerToken; uint256 offerIdentifier; uint256 offerAmount; uint8 basicOrderType; uint256 startTime; uint256 endTime; bytes32 zoneHash; uint256 salt; bytes32 offererConduitKey; bytes32 fulfillerConduitKey; uint256 totalOriginalAdditionalRecipients; AdditionalRecipient[] additionalRecipients; bytes signature; }",
  "struct ConsiderationItem { uint8 itemType; address token; uint256 identifierOrCriteria; uint256 startAmount; uint256 endAmount; address recipient; }",
  "struct CriteriaResolver { uint256 orderIndex; uint8 side; uint256 index; uint256 identifier; bytes32[] criteriaProof; }",
  "struct Execution { ReceivedItem item; address offerer; bytes32 conduitKey; }",
  "struct Fulfillment { FulfillmentComponent[] offerComponents; FulfillmentComponent[] considerationComponents; }",
  "struct FulfillmentComponent { uint256 orderIndex; uint256 itemIndex; }",
  "struct OfferItem { uint8 itemType; address token; uint256 identifierOrCriteria; uint256 startAmount; uint256 endAmount; }",
  "struct Order { OrderParameters parameters; bytes signature; }",
  "struct OrderComponents { address offerer; address zone; OfferItem[] offer; ConsiderationItem[] consideration; uint8 orderType; uint256 startTime; uint256 endTime; bytes32 zoneHash; uint256 salt; bytes32 conduitKey; uint256 counter; }",
  "struct OrderParameters { address offerer; address zone; OfferItem[] offer; ConsiderationItem[] consideration; uint8 orderType; uint256 startTime; uint256 endTime; bytes32 zoneHash; uint256 salt; bytes32 conduitKey; uint256 totalOriginalConsiderationItems; }",
  "struct OrderStatus { bool isValidated; bool isCancelled; uint120 numerator; uint120 denominator; }",
  "struct ReceivedItem { uint8 itemType; address token; uint256 identifier; uint256 amount; address recipient; }",
  "struct SpentItem { uint8 itemType; address token; uint256 identifier; uint256 amount; }",
  "function cancel(OrderComponents[] orders) external returns (bool cancelled)",
  "function fulfillBasicOrder(BasicOrderParameters parameters) external payable returns (bool fulfilled)",
  "function fulfillBasicOrder_efficient_6GL6yc(BasicOrderParameters parameters) external payable returns (bool fulfilled)",
  "function fulfillOrder(Order order, bytes32 fulfillerConduitKey) external payable returns (bool fulfilled)",
  "function fulfillAdvancedOrder(AdvancedOrder advancedOrder, CriteriaResolver[] criteriaResolvers, bytes32 fulfillerConduitKey, address recipient) external payable returns (bool fulfilled)",
  "function fulfillAvailableOrders(Order[] orders, FulfillmentComponent[][] offerFulfillments, FulfillmentComponent[][] considerationFulfillments, bytes32 fulfillerConduitKey, uint256 maximumFulfilled) external payable returns (bool[] availableOrders, Execution[] executions)",
  "function fulfillAvailableAdvancedOrders(AdvancedOrder[] advancedOrders, CriteriaResolver[] criteriaResolvers, FulfillmentComponent[][] offerFulfillments, FulfillmentComponent[][] considerationFulfillments, bytes32 fulfillerConduitKey, address recipient, uint256 maximumFulfilled) external payable returns (bool[] availableOrders, Execution[] executions)",
  "function getContractOffererNonce(address contractOfferer) external view returns (uint256 nonce)",
  "function getOrderHash(OrderComponents order) external view returns (bytes32 orderHash)",
  "function getOrderStatus(bytes32 orderHash) external view returns (bool isValidated, bool isCancelled, uint256 totalFilled, uint256 totalSize)",
  "function getCounter(address offerer) external view returns (uint256 counter)",
  "function incrementCounter() external returns (uint256 newCounter)",
  "function information() external view returns (string version, bytes32 domainSeparator, address conduitController)",
  "function name() external view returns (string contractName)",
  "function matchAdvancedOrders(AdvancedOrder[] orders, CriteriaResolver[] criteriaResolvers, Fulfillment[] fulfillments) external payable returns (Execution[] executions)",
  "function matchOrders(Order[] orders, Fulfillment[] fulfillments) external payable returns (Execution[] executions)",
  "function validate(Order[] orders) external returns (bool validated)",
  "event CounterIncremented(uint256 newCounter, address offerer)",
  "event OrderCancelled(bytes32 orderHash, address offerer, address zone)",
  "event OrderFulfilled(bytes32 orderHash, address offerer, address zone, address recipient, SpentItem[] offer, ReceivedItem[] consideration)",
  "event OrdersMatched(bytes32[] orderHashes)",
  "event OrderValidated(bytes32 orderHash, address offerer, address zone)",
  "error BadFraction()",
  "error BadReturnValueFromERC20OnTransfer(address token, address from, address to, uint amount)",
  "error ConsiderationNotMet(uint orderIndex, uint considerationAmount, uint shortfallAmount)",
  "error InvalidTime(uint256 startTime, uint256 endTime)",
  "error OrderAlreadyFilled(bytes32 orderHash)",
]);

type OfferItem = {
  readonly itemType: number;
  readonly token: Address.Address;
  readonly identifierOrCriteria: bigint;
  readonly startAmount: bigint;
  readonly endAmount: bigint;
};
type ConsiderationItem = OfferItem & { readonly recipient: Address.Address };
type OrderParameters = {
  readonly offerer: Address.Address;
  readonly zone: Address.Address;
  readonly offer: ReadonlyArray<OfferItem>;
  readonly consideration: ReadonlyArray<ConsiderationItem>;
  readonly orderType: number;
  readonly startTime: bigint;
  readonly endTime: bigint;
  readonly zoneHash: Hex.Hex;
  readonly salt: bigint;
  readonly conduitKey: Hex.Hex;
  readonly totalOriginalConsiderationItems: bigint;
};
type AdvancedOrder = {
  readonly parameters: OrderParameters;
  readonly numerator: bigint;
  readonly denominator: bigint;
  readonly signature: Hex.Hex;
  readonly extraData: Hex.Hex;
};
type CriteriaResolver = {
  readonly orderIndex: bigint;
  readonly side: number;
  readonly index: bigint;
  readonly identifier: bigint;
  readonly criteriaProof: ReadonlyArray<Hex.Hex>;
};
type ReceivedItem = {
  readonly itemType: number;
  readonly token: Address.Address;
  readonly identifier: bigint;
  readonly amount: bigint;
  readonly recipient: Address.Address;
};
type Execution = {
  readonly item: ReceivedItem;
  readonly offerer: Address.Address;
  readonly conduitKey: Hex.Hex;
};
type FulfillmentComponent = { readonly orderIndex: bigint; readonly itemIndex: bigint };

// a struct is an object of its members, also three structs deep
type Fulfill = Parameters<typeof Seaport.fulfillAdvancedOrder>;
expectType<Same<Fulfill[0], AdvancedOrder>>();
expectType<Same<Fulfill[0]["parameters"]["consideration"][number], ConsiderationItem>>();
expectType<Same<Fulfill[1], ReadonlyArray<CriteriaResolver>>>();
expectType<Same<Fulfill[2], Hex.Hex>>();
expectType<Same<Fulfill[3], Address.Address>>();
// a payable function takes no value: the value is the call's
expectType<Same<Fulfill["length"], 4>>();

// a list of lists of structs
type Available = Parameters<typeof Seaport.fulfillAvailableOrders>;
expectType<Same<Available[1], ReadonlyArray<ReadonlyArray<FulfillmentComponent>>>>();

// what a function returns: one value, or several by name
const matched = { to: SEAPORT, data: Seaport.matchOrders([], []) };
expectType<Same<Returned<ReturnType<typeof Seaport.getCounter>>, bigint>>();
expectType<
  Same<
    Returned<ReturnType<typeof Seaport.information>>,
    {
      readonly version: string;
      readonly domainSeparator: Hex.Hex;
      readonly conduitController: Address.Address;
    }
  >
>();

// every error of the contract is a failure of every function, and a write is not read
type SeaportErrors = Contract.Errors<typeof Seaport>;
type SeaportError = InstanceType<SeaportErrors[keyof SeaportErrors]>;
expectType<Same<typeof matched.data, Fn.Data<ReadonlyArray<Execution>, SeaportError, "payable">>>();
expectType<
  Same<
    SeaportError["_tag"],
    | "BadFraction"
    | "BadReturnValueFromERC20OnTransfer"
    | "ConsiderationNotMet"
    | "InvalidTime"
    | "OrderAlreadyFilled"
  >
>();
const counter = Seaport(SEAPORT).getCounter(user);
expectType<Same<Effect.Error<typeof counter>, SeaportError | ReadError>>();
export const caught = counter.pipe(
  Effect.catchTag("InvalidTime", (error) => Effect.succeed(error.endTime)),
);
expectType<Same<InstanceType<typeof Seaport.ConsiderationNotMet>["shortfallAmount"], bigint>>();
// @ts-expect-error a write is sent, not read
export const notRead = () => Call.all([matched]);
// @ts-expect-error nor run: it is no effect
export const notRun: Effect.Effect<unknown, unknown, unknown> = Seaport(SEAPORT).matchOrders(
  [],
  [],
);
// @ts-expect-error an order is an object of its fields
export const notAnOrder = () => Seaport.fulfillOrder([], data);

// an event is a class of its fields
type Fulfilled = InstanceType<typeof Seaport.OrderFulfilled>;
expectType<Same<Fulfilled["consideration"], ReadonlyArray<ReceivedItem>>>();
expectType<Same<Fulfilled["log"], Ev.Log>>();
expectType<Same<Fulfilled["_tag"], "OrderFulfilled">>();

// --- an overloaded name, from a JSON ABI ----------------------------------------
const from = { name: "from", type: "address" } as const;
const to = { name: "to", type: "address" } as const;
const tokenId = { name: "tokenId", type: "uint256" } as const;

export const Erc721 = Abi.fromJson([
  {
    type: "function",
    name: "ownerOf",
    stateMutability: "view",
    inputs: [tokenId],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "safeTransferFrom",
    stateMutability: "nonpayable",
    inputs: [from, to, tokenId],
    outputs: [],
  },
  {
    type: "function",
    name: "safeTransferFrom",
    stateMutability: "nonpayable",
    inputs: [from, to, tokenId, { name: "data", type: "bytes" }],
    outputs: [],
  },
  {
    type: "event",
    name: "Transfer",
    anonymous: false,
    inputs: [
      { ...from, indexed: true },
      { ...to, indexed: true },
      { ...tokenId, indexed: true },
    ],
  },
  { type: "error", name: "ERC721NonexistentToken", inputs: [tokenId] },
]);
type NonexistentToken = InstanceType<typeof Erc721.ERC721NonexistentToken>;

// the name takes each of the two argument lists
type Transfer = Parameters<typeof Erc721.safeTransferFrom>;
expectType<
  Same<
    Transfer,
    [Address.Address, Address.Address, bigint] | [Address.Address, Address.Address, bigint, Hex.Hex]
  >
>();
export const without = Erc721.safeTransferFrom(user, user, 1n);
export const withData = Erc721.safeTransferFrom(user, user, 1n, data);
expectType<Same<typeof without, Fn.Data<void, NonexistentToken, "nonpayable">>>();
expectType<Same<typeof withData, Fn.Data<void, NonexistentToken, "nonpayable">>>();
// @ts-expect-error no function of that name takes two arguments
export const tooFew = () => Erc721.safeTransferFrom(user, user);
// @ts-expect-error nor a number for the token
export const notAToken = () => Erc721.safeTransferFrom(user, user, 1);

// each function is under its signature, and takes its own arguments
const three = Erc721["safeTransferFrom(address,address,uint256)"];
expectType<Same<Parameters<typeof three>, [Address.Address, Address.Address, bigint]>>();
expectType<
  Same<
    (typeof Erc721)["safeTransferFrom(address,address,uint256,bytes)"],
    Fn.Fn<
      "safeTransferFrom",
      [Address.Address, Address.Address, bigint, Hex.Hex],
      void,
      NonexistentToken,
      "nonpayable"
    >
  >
>();
expectType<
  Same<
    keyof Contract.Functions<typeof Erc721>,
    | "ownerOf"
    | "safeTransferFrom"
    | "safeTransferFrom(address,address,uint256)"
    | "safeTransferFrom(address,address,uint256,bytes)"
  >
>();
// the name itself is no function: it has no signature of its own
expectType<Same<typeof Erc721.safeTransferFrom.signature, undefined>>();
// @ts-expect-error so what it returned is not decoded by hand: one of its functions is
export const notOne = () => Fn.decode(Erc721.safeTransferFrom, data);

// a declared error is a typed failure, and an indexed field can be filtered on
const owner = Erc721.ownerOf(1n);
expectType<Same<typeof owner, Fn.Data<Address.Address, NonexistentToken, "view">>>();
expectType<Same<NonexistentToken["tokenId"], bigint>>();
expectType<
  Same<
    typeof Erc721.Transfer.indexed,
    {
      readonly from: Abi.Indexed<Address.Address>;
      readonly to: Abi.Indexed<Address.Address>;
      readonly tokenId: Abi.Indexed<bigint>;
    }
  >
>();

// --- one function ---------------------------------------------------------------
const balanceOf = Fn.parse("function balanceOf(address owner) view returns (uint256)");
expectType<Same<typeof balanceOf, Fn.Fn<"balanceOf", [Address.Address], bigint, never, "view">>>();
const fill = Fn.parse("function fill(Order order) payable returns (bool)", {
  structs: ["struct Order { address maker; uint256 amount; }"],
});
expectType<
  Same<Parameters<typeof fill>, [{ readonly maker: Address.Address; readonly amount: bigint }]>
>();

// --- a signature that does not parse --------------------------------------------
// what the function takes in its place is the message: no signature satisfies it
type Refused<Signatures extends ReadonlyArray<string>> = Parameters<
  typeof Abi.parse<Signatures>
>[0][number];
expectType<
  Same<
    Refused<["function transfer(adress to, uint256 amount)"]>,
    "adress is not a type: it is no Solidity type, and no struct of that name is declared"
  >
>();
expectType<Same<Refused<["function transfer(address to"]>, "A parenthesis is not closed">>();
expectType<
  Same<
    Refused<["function transfer(address to) vew"]>,
    "vew is not expected after the parameters of a function"
  >
>();
// one that parses is left as it is
expectType<
  Same<
    Refused<["function decimals() view returns (uint8)"]>,
    "function decimals() view returns (uint8)"
  >
>();
// @ts-expect-error adress is not a type
export const typo = () => Abi.parse(["function transfer(adress to, uint256 amount)"]);
// @ts-expect-error a struct that is not declared is not a type
export const undeclared = () => Abi.parse(["function fill(Order order)"]);
// @ts-expect-error an event is not a function
export const notAFunction = () => Fn.parse("event Transfer(address indexed from)");

// --- the budgets ----------------------------------------------------------------
// an array of 32 items or fewer is a tuple, and a longer one a list of any length
const lists = Abi.parse(["function take(uint8[3] three, uint8[32] many, uint8[33] more)"]);
type Lists = Parameters<typeof lists.take>;
expectType<Same<Lists[0], readonly [number, number, number]>>();
expectType<Same<Lists[1]["length"], 32>>();
expectType<Same<Lists[2], ReadonlyArray<number>>>();

// five levels, in a JSON ABI: a list of structs of tuples of lists of structs
const nested = Abi.fromJson([
  {
    type: "function",
    name: "deep",
    stateMutability: "pure",
    inputs: [
      {
        name: "one",
        type: "tuple[]",
        components: [
          {
            name: "two",
            type: "tuple",
            components: [
              { type: "bool" },
              {
                type: "tuple[2]",
                components: [
                  {
                    name: "four",
                    type: "tuple",
                    components: [
                      {
                        name: "five",
                        type: "tuple",
                        components: [{ name: "leaf", type: "int24" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
    outputs: [],
  },
]);
type Four = { readonly four: { readonly five: { readonly leaf: number } } };
expectType<
  Same<
    Parameters<typeof nested.deep>,
    [ReadonlyArray<{ readonly two: readonly [boolean, readonly [Four, Four]] }>]
  >
>();

// --- an ABI that is only known when the program runs ----------------------------
declare const loaded: ReadonlyArray<unknown>;
const Loose = Abi.fromJson(loaded);
const anything = Loose["anything"];
// each key is any of the four kinds: `Fn.is` says it is a function, which takes any arguments
export const called = Fn.is(anything) ? anything(1n, "two", [3]) : undefined;
expectType<
  Same<typeof called, Fn.Data<unknown, InstanceType<Err.Any>, Fn.Mutability> | undefined>
>();
// @ts-expect-error until it is known to be a function, it may be an event or an error
export const unknownKind = () => anything?.(1n);
// @ts-expect-error nor is it known to only read
export const notKnownToRead = () => called && Call.all([{ to: NFT, data: called }]);
