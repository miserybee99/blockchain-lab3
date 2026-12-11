# Blockchain Lab 03 — SpeedRunEthereum Challenges 0–5

Individual part of Lab 03: complete challenges 0–5 on [speedrunethereum.com](https://speedrunethereum.com/).
Each folder is a standalone [Scaffold-ETH 2](https://scaffoldeth.io) project (Hardhat flavor) created with
`npx create-eth@2.1.0 -e challenge-<name> -s hardhat`.

| # | Challenge | Folder | Main contract(s) | Local tests |
|---|-----------|--------|------------------|-------------|
| 0 | Tokenization (NFT) | [`challenge-tokenization`](./challenge-tokenization) | `YourCollectible.sol` | 3/3 ✅ |
| 1 | Crowdfunding | [`challenge-crowdfunding`](./challenge-crowdfunding) | `CrowdFund.sol` | 13/13 ✅ |
| 2 | Token Vendor | [`challenge-token-vendor`](./challenge-token-vendor) | `YourToken.sol`, `Vendor.sol` | 13/13 ✅ |
| 3 | Dice Game | [`challenge-dice-game`](./challenge-dice-game) | `RiggedRoll.sol` | 8/8 ✅ |
| 4 | Build a DEX | [`challenge-dex`](./challenge-dex) | `DEX.sol` | 12/12 ✅ |
| 5 | Oracles | [`challenge-oracles`](./challenge-oracles) | `WhitelistOracle.sol`, `StakingOracle.sol`, `OptimisticOracle.sol` | 81/81 ✅ |

## Deployments (Sepolia)

| # | Challenge | Live app (Vercel) | Contract (Etherscan) |
|---|-----------|-------------------|----------------------|
| 0 | Tokenization | _TBD_ | _TBD_ (`YourCollectible`) |
| 1 | Crowdfunding | _TBD_ | _TBD_ (`CrowdFund`) |
| 2 | Token Vendor | _TBD_ | _TBD_ (`Vendor`) |
| 3 | Dice Game | _TBD_ | _TBD_ (`RiggedRoll`) |
| 4 | DEX | _TBD_ | _TBD_ (`DEX`) |
| 5 | Oracles | _TBD_ | _TBD_ |

## What was implemented

- **0 – Tokenization**: ERC-721 collectible (`ERC721Enumerable` + `ERC721URIStorage`), mint / transfer via UI.
- **1 – Crowdfunding**: `contribute()` with balance tracking + `Contribution` event, `withdraw()` using
  checks-effects-interactions, `execute()` state machine (deadline + 1 ETH threshold → `FundingRecipient.complete()`
  or open withdrawals), `timeLeft()`, `receive()`, and the `notCompleted` side-quest modifier.
- **2 – Token Vendor**: GLD ERC-20 (1000 minted), `buyTokens()` at 100 GLD/ETH, owner-only `withdraw()`,
  `sellTokens()` using the `approve` → `transferFrom` pattern; buy/sell UI and event pages enabled.
- **3 – Dice Game**: `RiggedRoll` recomputes `keccak256(blockhash(n-1), diceGame, nonce) % 16` in the same
  transaction and only calls `rollTheDice()` when the roll is a winner (0–5); owner-only `withdraw()`.
- **4 – DEX**: constant-product AMM (`x * y = k`, 0.3% fee), `init`, `ethToToken`, `tokenToEth`,
  `deposit` / `withdraw` liquidity with LP shares.
- **5 – Oracles**: whitelist oracle (median of fresh `SimpleOracle` prices), staking oracle (ORA stake,
  bucketed reports, rewards, inactivity penalty, slashing of >10% outliers, exit after waiting period),
  optimistic oracle (assert → propose → dispute → decider settlement, rewards / refunds, state machine).

## Run a challenge locally

```bash
cd challenge-<name>
yarn install
yarn chain     # terminal 1
yarn deploy    # terminal 2
yarn start     # terminal 3 → http://localhost:3000
yarn test      # run the checkpoint tests
```
