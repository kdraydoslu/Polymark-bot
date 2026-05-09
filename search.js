const axios = require('axios');

/**
 * Search for markets on Polymarket using Gamma API
 * @param {string} query - The search query
 * @param {number} limit - Max results per type
 * @returns {Promise<Array>} - List of formatted market objects
 */
async function searchMarkets(query, limit = 10) {
    try {
        const url = `https://gamma-api.polymarket.com/search?q=${encodeURIComponent(query)}&limit_per_type=${limit}`;
        const response = await axios.get(url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
            }
        });
        const data = response.data;
        const results = [];
        
        // Gamma search returns events, which contain markets
        if (data.events && Array.isArray(data.events)) {
            for (const event of data.events) {
                if (event.markets && Array.isArray(event.markets)) {
                    for (const market of event.markets) {
                        // Basic filtering and formatting
                        results.push({
                            id: market.id,
                            question: market.question,
                            slug: market.slug,
                            outcomes: JSON.parse(market.outcomes || "[]"),
                            outcomePrices: JSON.parse(market.outcomePrices || "[]"),
                            clobTokenIds: JSON.parse(market.clobTokenIds || "[]"),
                            conditionId: market.conditionId,
                            active: market.active,
                            closed: market.closed,
                            volume: market.volumeNum,
                            liquidity: market.liquidityNum
                        });
                    }
                }
            }
        }
        
        return results;
    } catch (error) {
        console.error('[Search] Error:', error.message);
        throw error;
    }
}

module.exports = { searchMarkets };
