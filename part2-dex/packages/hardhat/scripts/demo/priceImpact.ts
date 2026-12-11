// Demo 1 — price impact (slippage) of the x*y=k curve with a 0.3% fee.
//   yarn demo:price-impact
import { E, fmt, pct, table, POOL_ETH, POOL_BAL, deployPools } from "./common.js";

const { dexV2 } = await deployPools();
const spot = Number(POOL_BAL) / Number(POOL_ETH); // 40 BAL per ETH

console.log(`\nPool: ${fmt(POOL_ETH, 0)} ETH / ${fmt(POOL_BAL, 0)} BAL  →  spot price ${spot} BAL/ETH, fee 0.3%\n`);

const rows: (string | number)[][] = [];
for (const ethIn of ["0.01", "0.1", "0.5", "1", "2", "5", "10", "20"]) {
  const out = await dexV2.price(E(ethIn), POOL_ETH, POOL_BAL);
  const outNoFee = (E(ethIn) * POOL_BAL) / (POOL_ETH + E(ethIn));
  const effective = Number(out) / Number(E(ethIn));
  const impact = (1 - effective / spot) * 100;
  rows.push([
    ethIn,
    pct((Number(E(ethIn)) / Number(POOL_ETH)) * 100, 1),
    fmt(out),
    fmt(outNoFee),
    effective.toFixed(4),
    pct(impact),
  ]);
}
table(["ETH in", "% of pool", "BAL out", "BAL out (no fee)", "avg price", "price impact"], rows);
console.log("\nPrice impact = 1 - (average execution price / spot price); it includes the 0.3% fee.");
