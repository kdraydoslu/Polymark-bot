const { ethers } = require('ethers');
const axios = require('axios');
const config = require('./config');

const CTF_ADDRESS = '0x4d97dcd97ec945f40cf65f87097cae4c15228eee';
const USDC_ADDRESS = '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174';

const CTF_ABI = [
    "function redeemPositions(address collateralToken, bytes32 parentCollectionId, bytes32 conditionId, uint256[] indexSets) external",
    "function getPayoutDenominator(bytes32 conditionId) external view returns (uint256)"
];

/**
 * Checks for resolved markets in the user's portfolio and redeems winning shares.
 * @returns {Promise<Array>} - List of redeemed market titles
 */
async function redeemWinningPositions() {
    if (!config.PRIVATE_KEY || !config.PROXY_WALLET_ADDRESS) {
        console.error('[Redeem] Private key or Proxy address missing in .env');
        return [];
    }

    try {
        // Handle RPC URL with potential ws prefix
        let rpcUrl = config.POLYGON_RPC_URL;
        if (rpcUrl.startsWith('ws')) {
            rpcUrl = rpcUrl.replace(/^ws(s)?:\/\//, 'http$1://');
        }

        const provider = new ethers.providers.JsonRpcProvider(rpcUrl);
        const wallet = new ethers.Wallet(config.PRIVATE_KEY, provider);
        const ctfContract = new ethers.Contract(CTF_ADDRESS, CTF_ABI, wallet);

        console.log(`[Redeem] Checking positions for ${config.PROXY_WALLET_ADDRESS}...`);
        
        // 1. Fetch current positions from Polymarket Data API with pagination
        let positions = [];
        let offset = 0;
        const limit = 100;
        let hasMore = true;

        while (hasMore) {
            const posUrl = `https://data-api.polymarket.com/positions?user=${config.PROXY_WALLET_ADDRESS}&limit=${limit}&offset=${offset}`;
            const response = await axios.get(posUrl);
            const batch = response.data;
            
            if (Array.isArray(batch) && batch.length > 0) {
                positions = positions.concat(batch);
                if (batch.length < limit) {
                    hasMore = false;
                } else {
                    offset += limit;
                }
            } else {
                hasMore = false;
            }
        }

        if (positions.length === 0) {
            console.log('[Redeem] No open positions found.');
            return [];
        }

        const redeemed = [];
        let skippedNotRedeemable = 0;
        let skippedInvalidCondition = 0;

        for (const pos of positions) {
            // Only check positions with balance
            if (parseFloat(pos.size) <= 0) continue;

            const conditionId = pos.conditionId;
            if (!conditionId) continue;
            if (pos.redeemable === false) {
                skippedNotRedeemable += 1;
                continue;
            }
            if (!/^0x[a-fA-F0-9]{64}$/.test(conditionId)) {
                skippedInvalidCondition += 1;
                console.warn(`[Redeem] Skipping invalid conditionId for ${pos.marketTitle || pos.title || 'Unknown market'}: ${conditionId}`);
                continue;
            }

            try {
                // 2. Check if condition is resolved
                // On CTF, if payoutDenominator > 0, it's resolved
                const denominator = await ctfContract.getPayoutDenominator(conditionId);
                
                if (denominator.gt(0)) {
                    const title = pos.marketTitle || pos.title || 'Unknown market';
                    console.log(`[Redeem] Condition ${conditionId} is resolved. Redeeming shares for: ${title}`);
                    
                    // 3. Redeem
                    // Dynamically calculate indexSets based on outcome count
                    let indexSets = [1, 2]; 
                    try {
                        const gammaRes = await axios.get(`https://gamma-api.polymarket.com/markets?condition_id=${conditionId}`);
                        if (gammaRes.data && gammaRes.data.length > 0) {
                            const outcomes = JSON.parse(gammaRes.data[0].outcomes || "[]");
                            if (outcomes.length > 0) {
                                indexSets = Array.from({ length: outcomes.length }, (_, i) => 1 << i);
                            }
                        }
                    } catch (err) {
                        console.warn(`[Redeem] Could not fetch market outcomes for ${conditionId}, falling back to binary [1, 2].`);
                    }
                    
                    const tx = await ctfContract.redeemPositions(
                        USDC_ADDRESS,
                        ethers.constants.HashZero,
                        conditionId,
                        indexSets
                    );
                    
                    console.log(`[Redeem] Tx sent: ${tx.hash}`);
                    await tx.wait();
                    console.log(`[Redeem] Successfully redeemed: ${title}`);
                    redeemed.push(title);
                }
            } catch (e) {
                if (e.code === 'CALL_EXCEPTION') {
                    console.warn(`[Redeem] Skipping non-redeemable onchain condition for ${pos.marketTitle || pos.title || 'Unknown market'}.`);
                    continue;
                }
                console.error(`[Redeem] Error processing position ${pos.marketTitle || pos.title || 'Unknown market'}:`, e.message);
            }
        }

        console.log(
            `[Redeem] Summary -> redeemed: ${redeemed.length}, skippedNotRedeemable: ${skippedNotRedeemable}, skippedInvalidCondition: ${skippedInvalidCondition}`
        );

        return redeemed;
    } catch (error) {
        console.error('[Redeem] Critical Error:', error.message);
        throw error;
    }
}

module.exports = { redeemWinningPositions };
