#!/usr/bin/env bash
# Deploy challenges to Sepolia, one after another.
# Each deploy asks for the password of the encrypted deployer key (set with `yarn generate`).
#
# Usage:
#   ./deploy-sepolia.sh                      # all 6 challenges
#   ./deploy-sepolia.sh dex oracles          # only some of them
set -u
cd "$(dirname "$0")"

CHALLENGES=("$@")
if [ ${#CHALLENGES[@]} -eq 0 ]; then
  CHALLENGES=(tokenization crowdfunding token-vendor dice-game dex oracles)
fi

FAILED=()
for c in "${CHALLENGES[@]}"; do
  echo
  echo "=================================================="
  echo "  Deploying challenge-$c to Sepolia"
  echo "=================================================="
  if (cd "challenge-$c" && yarn deploy --network sepolia); then
    echo "✅ challenge-$c deployed"
  else
    echo "❌ challenge-$c FAILED"
    FAILED+=("$c")
  fi
done

echo
if [ ${#FAILED[@]} -eq 0 ]; then
  echo "🎉 All deployments finished."
else
  echo "⚠️  Failed: ${FAILED[*]}  → rerun: ./deploy-sepolia.sh ${FAILED[*]}"
fi
