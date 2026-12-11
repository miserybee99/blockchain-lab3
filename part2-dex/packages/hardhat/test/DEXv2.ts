//
// Lab 03 — Part 2: tests for the DEXv2 extension (slippage / deadline, ERC-20 LP shares,
// internal reserves, TWAP oracle, reentrancy guard) and v1-vs-v2 attack comparisons.
//
//   yarn test --grep "DEXv2"
//
import { network } from "hardhat";
import { expect } from "chai";
import type {
  Balloons,
  DEX,
  DEXv2,
  TwapOracle,
  ReentrancyAttacker,
  V1WithdrawReentrancy,
} from "../types/ethers-contracts/index.js";

describe("🧪 Part 2: DEXv2 extension", function () {
  let ethers: Awaited<ReturnType<typeof network.create>>["ethers"];

  before(async function () {
    ({ ethers } = await network.create());
  });

  const E = (v: string) => ethers.parseEther(v);
  const POOL_ETH = "10";
  const POOL_BAL = "400"; // spot price: 40 BAL per ETH (deployer keeps 200 of its 1000 BAL)

  async function now() {
    return (await ethers.provider.getBlock("latest"))!.timestamp;
  }
  async function deadline(seconds = 600) {
    return (await now()) + seconds;
  }
  async function increaseTime(seconds: number) {
    await ethers.provider.send("evm_increaseTime", [seconds]);
    await ethers.provider.send("evm_mine", []);
  }

  /** Deploy Balloons + DEX v1 + DEXv2, both pools seeded with the same 10 ETH / 400 BAL */
  async function deployFixture() {
    const [deployer, alice, bob, attacker] = await ethers.getSigners();

    const balloons = (await (await ethers.getContractFactory("Balloons")).deploy()) as unknown as Balloons;
    const tokenAddr = await balloons.getAddress();
    const dexV1 = (await (await ethers.getContractFactory("DEX")).deploy(tokenAddr)) as unknown as DEX;
    const dexV2 = (await (await ethers.getContractFactory("DEXv2")).deploy(tokenAddr)) as unknown as DEXv2;
    const v1Addr = await dexV1.getAddress();
    const v2Addr = await dexV2.getAddress();

    await balloons.approve(v1Addr, E("1000"));
    await balloons.approve(v2Addr, E("1000"));
    await dexV1.init(E(POOL_BAL), { value: E(POOL_ETH) });
    await dexV2.init(E(POOL_BAL), { value: E(POOL_ETH) });

    return { deployer, alice, bob, attacker, balloons, dexV1, dexV2, v1Addr, v2Addr };
  }

  /** Give `who` some BAL by buying it from the v2 pool */
  async function fundBal(f: Awaited<ReturnType<typeof deployFixture>>, who: { address: string }, ethIn: string) {
    const signer = await ethers.getSigner(who.address);
    await f.dexV2.connect(signer).ethToToken(0, await deadline(), { value: E(ethIn) });
  }

  // --------------------------------------------------------------------------------------------
  describe("DEXv2: init + ERC-20 LP shares", function () {
    it("DEXv2: init mints sqrt(x*y) LP tokens and locks MINIMUM_LIQUIDITY at the dead address", async function () {
      const { dexV2, deployer } = await deployFixture();
      const MIN = await dexV2.MINIMUM_LIQUIDITY();
      const expected = BigInt(Math.floor(Math.sqrt(10 * 400) * 1e9)) * 10n ** 9n; // sqrt(10e18 * 400e18)
      const supply = await dexV2.totalSupply();
      expect(supply).to.be.closeTo(expected, 10n ** 9n);
      expect(await dexV2.balanceOf(await dexV2.DEAD())).to.equal(MIN);
      expect(await dexV2.balanceOf(deployer.address)).to.equal(supply - MIN);
      expect(await dexV2.reserveEth()).to.equal(E(POOL_ETH));
      expect(await dexV2.reserveToken()).to.equal(E(POOL_BAL));
      expect(await dexV2.symbol()).to.equal("BAL-LP");
    });

    it("DEXv2: init can only be called once", async function () {
      const { dexV2 } = await deployFixture();
      await expect(dexV2.init(E("1"), { value: E("1") })).to.be.revertedWithCustomError(dexV2, "DexAlreadyInitialized");
    });

    it("DEXv2: init rejects dust pools that could not cover MINIMUM_LIQUIDITY", async function () {
      const balloons = (await (await ethers.getContractFactory("Balloons")).deploy()) as unknown as Balloons;
      const dex = (await (
        await ethers.getContractFactory("DEXv2")
      ).deploy(await balloons.getAddress())) as unknown as DEXv2;
      await balloons.approve(await dex.getAddress(), 1000n);
      await expect(dex.init(1000n, { value: 1000n })).to.be.revertedWithCustomError(
        dex,
        "InsufficientInitialLiquidity",
      );
    });

    it("DEXv2: swaps revert before the pool is initialized", async function () {
      const balloons = (await (await ethers.getContractFactory("Balloons")).deploy()) as unknown as Balloons;
      const dex = (await (
        await ethers.getContractFactory("DEXv2")
      ).deploy(await balloons.getAddress())) as unknown as DEXv2;
      await expect(dex.ethToToken(0, await deadline(), { value: E("1") })).to.be.revertedWithCustomError(
        dex,
        "DexNotInitialized",
      );
    });

    it("DEXv2: LP shares are transferable — the new holder can redeem them", async function () {
      const { dexV2, deployer, bob } = await deployFixture();
      const shares = (await dexV2.balanceOf(deployer.address)) / 4n;
      await dexV2.transfer(bob.address, shares);
      expect(await dexV2.getLiquidity(bob.address)).to.equal(shares);

      const ethBefore = await ethers.provider.getBalance(bob.address);
      const tx = await dexV2.connect(bob).removeLiquidity(shares, 0, 0, await deadline());
      const rc = await tx.wait();
      const gas = rc!.gasUsed * rc!.gasPrice;
      const ethAfter = await ethers.provider.getBalance(bob.address);

      const supplyBefore = (await dexV2.totalSupply()) + shares;
      const expectedEth = (shares * E(POOL_ETH)) / supplyBefore;
      expect(ethAfter - ethBefore + gas).to.equal(expectedEth);
      expect(await dexV2.balanceOf(bob.address)).to.equal(0n);
    });
  });

  // --------------------------------------------------------------------------------------------
  describe("DEXv2: swaps with slippage + deadline protection", function () {
    it("DEXv2: price() is identical to the Part 1 DEX (same curve, same 0.3% fee)", async function () {
      const { dexV1, dexV2 } = await deployFixture();
      for (const [x, xr, yr] of [
        [E("1"), E("10"), E("400")],
        [E("0.123"), E("7"), E("3")],
        [123456789n, E("1000"), E("1")],
      ]) {
        expect(await dexV2.price(x, xr, yr)).to.equal(await dexV1.price(x, xr, yr));
      }
    });

    it("DEXv2: ethToToken pays exactly the quote and updates reserves", async function () {
      const { dexV2, alice } = await deployFixture();
      const quote = await dexV2.getEthToTokenQuote(E("1"));
      await expect(dexV2.connect(alice).ethToToken(quote, await deadline(), { value: E("1") }))
        .to.emit(dexV2, "EthToTokenSwap")
        .withArgs(alice.address, quote, E("1"));
      expect(await dexV2.reserveEth()).to.equal(E("11"));
      expect(await dexV2.reserveToken()).to.equal(E(POOL_BAL) - quote);
    });

    it("DEXv2: ethToToken reverts with SlippageExceeded when output < minTokensOut", async function () {
      const { dexV2, alice } = await deployFixture();
      const quote = await dexV2.getEthToTokenQuote(E("1"));
      await expect(dexV2.connect(alice).ethToToken(quote + 1n, await deadline(), { value: E("1") }))
        .to.be.revertedWithCustomError(dexV2, "SlippageExceeded")
        .withArgs(quote, quote + 1n);
    });

    it("DEXv2: swaps revert with Expired after the deadline", async function () {
      const { dexV2, alice } = await deployFixture();
      const past = (await now()) - 1;
      await expect(dexV2.connect(alice).ethToToken(0, past, { value: E("1") })).to.be.revertedWithCustomError(
        dexV2,
        "Expired",
      );
      await expect(dexV2.connect(alice).tokenToEth(E("1"), 0, past)).to.be.revertedWithCustomError(dexV2, "Expired");
    });

    it("DEXv2: tokenToEth respects minEthOut and pays the quote", async function () {
      const f = await deployFixture();
      await fundBal(f, f.alice, "1");
      const bal = await f.balloons.balanceOf(f.alice.address);
      await f.balloons.connect(f.alice).approve(f.v2Addr, bal);
      const quote = await f.dexV2.getTokenToEthQuote(bal);

      await expect(f.dexV2.connect(f.alice).tokenToEth(bal, quote + 1n, await deadline()))
        .to.be.revertedWithCustomError(f.dexV2, "SlippageExceeded")
        .withArgs(quote, quote + 1n);

      await expect(f.dexV2.connect(f.alice).tokenToEth(bal, quote, await deadline()))
        .to.emit(f.dexV2, "TokenToEthSwap")
        .withArgs(f.alice.address, bal, quote);
    });

    it("DEXv2: k = reserveEth * reserveToken never decreases across many swaps (fees accrue to LPs)", async function () {
      const f = await deployFixture();
      await f.balloons.approve(f.v2Addr, E("1000"));
      let k = (await f.dexV2.reserveEth()) * (await f.dexV2.reserveToken());
      for (let i = 0; i < 6; i++) {
        if (i % 2 === 0) await f.dexV2.ethToToken(0, await deadline(), { value: E(String(0.5 + i)) });
        else await f.dexV2.tokenToEth(E(String(10 * i)), 0, await deadline());
        const k2 = (await f.dexV2.reserveEth()) * (await f.dexV2.reserveToken());
        expect(k2).to.be.gte(k);
        k = k2;
      }
    });
  });

  // --------------------------------------------------------------------------------------------
  describe("DEXv2: add / remove liquidity with bounds", function () {
    it("DEXv2: addLiquidity pulls tokens at the pool ratio and mints proportional shares", async function () {
      const { dexV2, deployer } = await deployFixture();
      const supply = await dexV2.totalSupply();
      const before = await dexV2.balanceOf(deployer.address);
      await expect(dexV2.addLiquidity(E("100"), 0, await deadline(), { value: E("1") })).to.emit(
        dexV2,
        "LiquidityProvided",
      );
      expect((await dexV2.balanceOf(deployer.address)) - before).to.equal(supply / 10n); // 1 ETH = 10% of pool
      expect(await dexV2.reserveToken()).to.equal(E("440") + 1n);
    });

    it("DEXv2: addLiquidity reverts with ExcessiveTokenDeposit if the ratio moved past maxTokens", async function () {
      const { dexV2 } = await deployFixture();
      await expect(dexV2.addLiquidity(E("39"), 0, await deadline(), { value: E("1") }))
        .to.be.revertedWithCustomError(dexV2, "ExcessiveTokenDeposit")
        .withArgs(E("40") + 1n, E("39"));
    });

    it("DEXv2: removeLiquidity enforces minEth / minTokens and share ownership", async function () {
      const { dexV2, deployer, bob } = await deployFixture();
      const shares = (await dexV2.balanceOf(deployer.address)) / 2n;
      await expect(dexV2.removeLiquidity(shares, E("100"), 0, await deadline())).to.be.revertedWithCustomError(
        dexV2,
        "SlippageExceeded",
      );
      await expect(dexV2.connect(bob).removeLiquidity(shares, 0, 0, await deadline())).to.be.revertedWithCustomError(
        dexV2,
        "ERC20InsufficientBalance",
      );
      await expect(dexV2.removeLiquidity(0, 0, 0, await deadline())).to.be.revertedWithCustomError(
        dexV2,
        "InvalidLiquidityAmount",
      );
      await expect(dexV2.removeLiquidity(shares, 0, 0, await deadline())).to.emit(dexV2, "LiquidityRemoved");
    });
  });

  // --------------------------------------------------------------------------------------------
  describe("DEXv2: attacks — v1 vs v2", function () {
    it("DEXv2: sandwich attack — v1 victim silently receives less, v2 victim is protected by minTokensOut", async function () {
      const victimEth = E("1");
      const frontEth = E("3");
      const tolerance = 50n; // 0.5% slippage tolerance, in basis points

      for (const dexName of ["v1", "v2"] as const) {
        const g = await deployFixture();
        const [victim, attacker] = [g.alice, g.attacker];
        const v1 = g.dexV1.connect(attacker);
        const v2 = g.dexV2.connect(attacker);
        // the victim computes minOut from the price it sees *before* the attack
        const fairQuote = await g.dexV1.price(victimEth, E(POOL_ETH), E(POOL_BAL));
        const minOut = (fairQuote * (10_000n - tolerance)) / 10_000n;

        // 1) attacker front-runs: buys BAL, pushing the price up
        if (dexName === "v1") await v1.ethToToken({ value: frontEth });
        else await v2.ethToToken(0, await deadline(), { value: frontEth });

        // 2) victim's swap executes at the worse price
        if (dexName === "v1") {
          const before = await g.balloons.balanceOf(victim.address);
          await g.dexV1.connect(victim).ethToToken({ value: victimEth });
          const got = (await g.balloons.balanceOf(victim.address)) - before;
          expect(got).to.be.lt(minOut); // v1 has no way to say "not below minOut"
        } else {
          await expect(
            g.dexV2.connect(victim).ethToToken(minOut, await deadline(), { value: victimEth }),
          ).to.be.revertedWithCustomError(g.dexV2, "SlippageExceeded");
        }
      }
    });

    it("DEXv2: donating tokens to the contract moves the v1 price but not the v2 price", async function () {
      const f = await deployFixture();
      const q1 = await f.dexV1.price(
        E("1"),
        await ethers.provider.getBalance(f.v1Addr),
        await f.balloons.balanceOf(f.v1Addr),
      );
      const q2 = await f.dexV2.getEthToTokenQuote(E("1"));
      expect(q1).to.equal(q2);

      await f.balloons.transfer(f.v1Addr, E("100"));
      await f.balloons.transfer(f.v2Addr, E("100"));

      const q1After = await f.dexV1.price(
        E("1"),
        await ethers.provider.getBalance(f.v1Addr),
        await f.balloons.balanceOf(f.v1Addr),
      );
      expect(q1After).to.be.gt(q1); // v1 reads balanceOf -> price moved
      expect(await f.dexV2.getEthToTokenQuote(E("1"))).to.equal(q2); // v2 uses internal reserves
    });

    it("DEXv2: re-entering tokenToEth from the ETH callback is blocked by ReentrancyGuard", async function () {
      const f = await deployFixture();
      const attacker = (await (
        await ethers.getContractFactory("ReentrancyAttacker")
      ).deploy(f.v2Addr, await f.balloons.getAddress())) as unknown as ReentrancyAttacker;
      await f.balloons.transfer(await attacker.getAddress(), E("40")); // deployer still holds 200 BAL

      await attacker.attack(E("10"));
      expect(await attacker.reentrySucceeded()).to.equal(false);
      const data = await attacker.reentryRevertData();
      const selector = f.dexV2.interface.getError("ReentrancyGuardReentrantCall")!.selector;
      expect(data.slice(0, 10)).to.equal(selector);
    });
  });

  describe("DEXv2: Part 1 DEX (v1) cross-function reentrancy", function () {
    it("DEXv2: re-entering v1 ethToToken from withdraw's ETH callback buys BAL at a stale, too-cheap price", async function () {
      const balloons = (await (await ethers.getContractFactory("Balloons")).deploy()) as unknown as Balloons;
      const tokenAddr = await balloons.getAddress();
      const dex = (await (await ethers.getContractFactory("DEX")).deploy(tokenAddr)) as unknown as DEX;
      const dexAddr = await dex.getAddress();
      await balloons.approve(dexAddr, E("400"));
      await dex.init(E("400"), { value: E("10") });

      const results: bigint[] = [];
      for (const reenter of [false, true]) {
        const snap = await ethers.provider.send("evm_snapshot", []);
        const atk = (await (
          await ethers.getContractFactory("V1WithdrawReentrancy")
        ).deploy(dexAddr, tokenAddr)) as unknown as V1WithdrawReentrancy;
        await balloons.transfer(await atk.getAddress(), E("401"));
        await atk.provide({ value: E("10") });
        const [deployer] = await ethers.getSigners();
        await deployer.sendTransaction({ to: await atk.getAddress(), value: E("1") }); // ETH for the swap
        await atk.attack(E("1"), reenter);
        results.push(await balloons.balanceOf(await atk.getAddress()));
        await ethers.provider.send("evm_revert", [snap]);
      }
      const [honest, reentered] = results;
      // during the callback the pool shows 10 ETH / 800 BAL instead of 10 ETH / 400 BAL → ~2x the BAL
      expect(reentered - honest).to.be.closeTo(await dex.price(E("1"), E("10"), E("400")), E("0.01"));
    });
  });

  // --------------------------------------------------------------------------------------------
  describe("DEXv2: TWAP oracle", function () {
    async function deployOracle(dexAddr: string, period: number) {
      return (await (await ethers.getContractFactory("TwapOracle")).deploy(dexAddr, period)) as unknown as TwapOracle;
    }

    it("DEXv2: update() reverts until a full period has passed, consult reverts before the first update", async function () {
      const f = await deployFixture();
      const oracle = await deployOracle(f.v2Addr, 3600);
      await expect(oracle.consultEthToToken(E("1"))).to.be.revertedWithCustomError(oracle, "OracleNotReady");
      await expect(oracle.update()).to.be.revertedWithCustomError(oracle, "PeriodNotElapsed");
      await increaseTime(3600);
      await expect(oracle.update()).to.emit(oracle, "OracleUpdated");
      expect(await oracle.consultEthToToken(E("1"))).to.equal(E("40"));
    });

    it("DEXv2: TWAP equals the time-weighted mean of the spot prices in the window", async function () {
      const f = await deployFixture();
      const oracle = await deployOracle(f.v2Addr, 3600);
      // 1800 s at 40 BAL/ETH, then a swap moves the price, which holds for the next 1800 s
      await increaseTime(1799); // + 1 s for the swap transaction itself
      await f.dexV2.ethToToken(0, await deadline(), { value: E("5") });
      const spotAfter = await f.dexV2.spotPriceTokenPerEth();
      await increaseTime(1799);
      await oracle.update();
      const expected = (E("40") * 1800n + spotAfter * 1800n) / 3600n;
      expect(await oracle.priceTokenPerEthAverage()).to.be.closeTo(expected, E("0.1"));
    });

    it("DEXv2: a one-block price manipulation moves the spot price a lot but the TWAP very little", async function () {
      const f = await deployFixture();
      const oracle = await deployOracle(f.v2Addr, 3600);
      await increaseTime(3590);

      // attacker dumps 20 ETH into the pool right before the window closes
      await f.dexV2.connect(f.attacker).ethToToken(0, await deadline(), { value: E("20") });
      const spot = await f.dexV2.spotPriceTokenPerEth();
      await increaseTime(9);
      await oracle.update();
      const twap = await oracle.priceTokenPerEthAverage();

      const spotMove = ((E("40") - spot) * 10_000n) / E("40");
      const twapMove = ((E("40") - twap) * 10_000n) / E("40");
      expect(spotMove).to.be.gt(8_000n); // spot price fell by > 80%
      expect(twapMove).to.be.lt(50n); // TWAP moved by < 0.5%
    });
  });
});
