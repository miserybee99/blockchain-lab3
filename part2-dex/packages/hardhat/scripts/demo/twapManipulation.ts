// Demo 4 — spot price vs TWAP under manipulation.
//
// An attacker swaps X ETH into the pool to crash the BAL/ETH spot price and keeps it there for `hold`
// seconds at the end of a 30-minute TWAP window; then an arbitrageur trades the price back to the
// market (40 BAL/ETH). We report how far each price moved and what the manipulation cost the attacker
// (ETH spent minus the market value of the BAL received — the arbitrageur captures that difference).
//   yarn demo:twap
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
  increaseTime,
} from "./common.js";
import type { TwapOracle } from "../../types/ethers-contracts/index.js";

const PERIOD = 1800;
const MARKET = 40; // BAL per ETH

const { balloons, dexV2, others } = await deployPools({ withV1: false });
const [attacker, arb] = others;
const dexAddr = await dexV2.getAddress();
await (await balloons.transfer(arb.address, E(600))).wait();
await (await balloons.connect(arb).approve(dexAddr, ethers.MaxUint256)).wait();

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

async function scenario(ethIn: bigint, hold: number) {
  const snap = await snapshot();
  const oracle = (await (
    await ethers.getContractFactory("TwapOracle")
  ).deploy(dexAddr, PERIOD)) as unknown as TwapOracle;
  await oracle.waitForDeployment();

  await increaseTime(PERIOD - hold - 2);
  // 1) attacker pushes the price
  const balBefore = await balloons.balanceOf(attacker.address);
  await (await dexV2.connect(attacker).ethToToken(0, (await latestTimestamp()) + 600, { value: ethIn })).wait();
  const balGot = (await balloons.balanceOf(attacker.address)) - balBefore;
  const spot = Number(await dexV2.spotPriceTokenPerEth()) / 1e18;

  // 2) the manipulated price survives `hold` seconds
  if (hold > 1) await increaseTime(hold - 1);

  // 3) arbitrageur restores the market price by selling BAL for ETH
  const rEth = await dexV2.reserveEth();
  const rTok = await dexV2.reserveToken();
  const targetEth = sqrt((rEth * rTok) / BigInt(MARKET));
  if (rEth > targetEth) {
    const ethOut = rEth - targetEth;
    const tokenIn = (rTok * ethOut * 1000n) / ((rEth - ethOut) * 997n) + 1n;
    await (await dexV2.connect(arb).tokenToEth(tokenIn, 0, (await latestTimestamp()) + 600)).wait();
  }

  // 4) close the TWAP window
  await oracle.update();
  const twap = Number(await oracle.priceTokenPerEthAverage()) / 1e18;
  const cost = Number(ethIn) / 1e18 - Number(balGot) / 1e18 / MARKET;
  await revert(snap);
  return { spot, twap, cost };
}

console.log(
  `\nPool ${fmt(POOL_ETH, 0)} ETH / ${fmt(POOL_BAL, 0)} BAL (market ${MARKET} BAL/ETH), TWAP window ${PERIOD / 60} min.\n`,
);
const rows: (string | number)[][] = [];
for (const eth of ["5", "20"]) {
  for (const hold of [1, 12, 60, 300, 900]) {
    const s = await scenario(E(eth), hold);
    rows.push([
      eth,
      hold === 1 ? "1 s (same block)" : `${hold} s`,
      s.spot.toFixed(2),
      pct((s.spot / MARKET - 1) * 100),
      s.twap.toFixed(3),
      pct((s.twap / MARKET - 1) * 100),
      s.cost.toFixed(4),
    ]);
  }
}
table(["attack ETH", "price held", "spot", "spot move", "TWAP", "TWAP move", "attacker cost ETH"], rows);
console.log("\nTo move a 30-min TWAP by 1/n of the spot move, the price must be held ~1/n of the window,");
console.log("paying the arbitrage loss every block — a single-block (flash-loan) attack barely moves it.");
