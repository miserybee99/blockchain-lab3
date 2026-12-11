import { artifacts, deployScript } from "../rocketh/deploy.js";

export default deployScript(
  async env => {
    const diceGame = env.get("DiceGame");
    const diceGameAddress = diceGame.address;

    const riggedRoll = await env.deploy("RiggedRoll", {
      account: env.namedAccounts.deployer,
      artifact: artifacts.RiggedRoll,
      args: [diceGameAddress],
    });

    // Put the wallet address you use in the frontend here so it can call withdraw().
    // Leave empty to keep the deployer as owner.
    const FRONTEND_ADDRESS = "0xfc909A6122E4B018F78B1FA43524FB6210d61786";
    if (FRONTEND_ADDRESS) {
      try {
        await env.execute(riggedRoll, {
          functionName: "transferOwnership",
          args: [FRONTEND_ADDRESS as `0x${string}`],
          account: env.namedAccounts.deployer,
        });
      } catch (err) {
        console.log(err);
      }
    }
  },
  { tags: ["RiggedRoll"] },
);
