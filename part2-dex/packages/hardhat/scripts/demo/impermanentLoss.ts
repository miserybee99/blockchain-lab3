// Demo 3 — impermanent loss of a liquidity provider, measured on-chain against DEXv2.
//
// The deployer is the (only) LP of a 10 ETH / 400 BAL pool. The "market" price of ETH then changes by a
// factor r; an arbitrageur trades against the pool until the pool price matches the market. The LP then
// withdraws everything and we compare with simply holding the original 10 ETH + 400 BAL.
//   yarn demo:il
import {
  ethers,
  E,
  fmt,
  pct,
  table,
  POOL_ETH,
  POOL_BAL,
  deployPools,
  snapshot,
  revert,
  latestTimestamp,
} from "./common.js";

const { deployer, balloons, dexV2, others } = await deployPools({ withV1: false });
const arb = others[0];
const dexAddr = await dexV2.getAddress();
await (await balloons.transfer(arb.address, E(600))).wait(); // arbitrageur inventory: all BAL not in the pool
await (await balloons.connect(arb).approve(dexAddr, ethers.MaxUint256)).wait();

const P0 = Number(POOL_BAL) / Number(POOL_ETH); // 40 BAL per ETH
const sqrt = (v: bigint) => {
  if (v < 2n) return v;
  let x = v,
    y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + v / x) / 2n;
  }
  return x;
};

async function scenario(r: number) {
  const snap = await snapshot();
  const deadline = (await latestTimestamp()) + 600;
  const pNew = P0 * r; // new market price, BAL per ETH
  const k = POOL_ETH * POOL_BAL;
  // reserves that put the pool price at pNew (ignoring the fee)
  const targetEth = sqrt((k * 1000n) / BigInt(Math.round(pNew * 1000)));

  if (r > 1) {
    // ETH became more valuable → arbitrageur buys ETH from the pool with BAL
    const ethOut = POOL_ETH - targetEth;
    // BAL needed to receive ethOut (inverse of price(), rounded up)
    const tokenIn = (POOL_BAL * ethOut * 1000n) / ((POOL_ETH - ethOut) * 997n) + 1n;
    await (await dexV2.connect(arb).tokenToEth(tokenIn, 0, deadline)).wait();
  } else if (r < 1) {
    const ethIn = ((targetEth - POOL_ETH) * 1000n) / 997n;
    await (await dexV2.connect(arb).ethToToken(0, deadline, { value: ethIn })).wait();
  }

  const shares = await dexV2.balanceOf(deployer.address);
  const tx = await dexV2.removeLiquidity(shares, 0, 0, deadline);
  const ev = (await tx.wait())!.logs.map(l => dexV2.interface.parseLog(l)).find(l => l?.name === "LiquidityRemoved")!;
  const tokOut = ev.args.tokensOutput as bigint;
  const ethOut = ev.args.ethOutput as bigint;

  // value everything in BAL at the new market price
  const lpValue = Number(ethOut) * pNew + Number(tokOut);
  const holdValue = Number(POOL_ETH) * pNew + Number(POOL_BAL);
  const measured = (lpValue / holdValue - 1) * 100;
  const theory = ((2 * Math.sqrt(r)) / (1 + r) - 1) * 100;
  await revert(snap);
  return { pNew, ethOut, tokOut, lpValue, holdValue, measured, theory };
}

console.log(
  `\nLP deposits ${fmt(POOL_ETH, 0)} ETH + ${fmt(POOL_BAL, 0)} BAL at ${P0} BAL/ETH; values below are in BAL.\n`,
);
const rows: (string | number)[][] = [];
for (const r of [0.25, 0.5, 0.8, 1, 1.25, 2, 4]) {
  const s = await scenario(r);
  rows.push([
    `×${r}`,
    s.pNew.toFixed(1),
    `${fmt(s.ethOut, 3)} / ${fmt(s.tokOut, 1)}`,
    (s.lpValue / 1e18).toFixed(2),
    (s.holdValue / 1e18).toFixed(2),
    pct(s.measured),
    pct(s.theory),
  ]);
}
table(["ETH price", "BAL/ETH", "LP gets ETH / BAL", "LP value", "HODL value", "IL measured", "IL theory"], rows);
console.log(
  "\nIL theory = 2·sqrt(r)/(1+r) − 1. Measured IL is slightly smaller because the arbitrage trade paid a 0.3% fee into the pool.",
);
