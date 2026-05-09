// categoryTracker.js
// Persistent and Traceable Version: Loads trackers from storage and logs matching attempts.
const storage = require('./storage');

let trackers = []; 
let onCategorySignal;
let lastSeenTimestamp = 0;
let globalMap = new Map();
let lastMapUpdate = 0;

const CATEGORY_SYNONYMS = {
    'crypto': ['bitcoin', 'ethereum', 'solana', 'crypto', 'xrp', 'doge', 'btc', 'eth', 'price of', 'polymarket:'],
    'basketball': ['nba', 'basketball', 'ncaa', 'lakers', 'warriors', 'celtics', 'bulls', 'thunder', 'knicks', 'heat', 'win'],
    'politics': ['election', 'trump', 'biden', 'harris', 'politics', 'senate', 'governor', 'white house', 'mayor'],
    'war': ['ukraine', 'russia', 'israel', 'gaza', 'war', 'invasion', 'strike', 'conflict', 'geopolitical'],
    'business': ['tesla', 'apple', 'nvidia', 'earnings', 'ipo', 'fed', 'interest rate', 'economy', 'inflation']
};

async function refreshMarketMap() {
    try {
        const res = await fetch('https://gamma-api.polymarket.com/events?closed=false&limit=1000');
        if (!res.ok) throw new Error(`Gamma API returned ${res.status}`);
        
        const events = await res.json();
        const newMap = new Map();
        
        events.forEach(e => {
            if (!e.markets) return;
            const tags = (e.tags || []).map(t => t.slug?.toLowerCase()).filter(Boolean);
            const eventTitle = (e.title || '').toLowerCase();
            
            e.markets.forEach(m => {
                const info = { tags, title: (m.question || '').toLowerCase(), eventTitle };
                if (m.conditionId) newMap.set(m.conditionId.toLowerCase(), info);
                let clobIds = [];
                try {
                    clobIds = typeof m.clobTokenIds === 'string' ? JSON.parse(m.clobTokenIds) : (m.clobTokenIds || []);
                } catch(err) {}
                clobIds.forEach(id => { if (id) newMap.set(id.toString().toLowerCase(), info); });
            });
        });

        globalMap = newMap;
        lastMapUpdate = Date.now();
        console.log(`[Category Tracker] Map updated: ${globalMap.size} markets.`);
    } catch (err) {
        console.error("[Category Tracker] Map Error:", err.message);
    }
}

async function addCategoryTracker(category, minAmountUsd) {
    try {
        const minUsd = parseFloat(minAmountUsd);
        const cat = category.toLowerCase();
        
        let existing = trackers.find(t => t.category === cat);
        if (existing) {
            existing.minAmountUsd = minUsd;
        } else {
            trackers.push({ category: cat, minAmountUsd: minUsd });
        }
        
        storage.writeTrackers(trackers);
        
        if (globalMap.size === 0) await refreshMarketMap();
        return `Started tracking '${category}'. Min: $${minUsd}.`;
    } catch (err) {
        return `❌ Hata: ${err.message}`;
    }
}

function removeCategoryTracker(category) {
    const before = trackers.length;
    trackers = trackers.filter(t => t.category !== category.toLowerCase());
    storage.writeTrackers(trackers);
    return trackers.length < before ? `Stopped tracking '${category}'.` : `'${category}' not tracked.`;
}

function getTrackedCategories() {
    return trackers.map(t => `${t.category} ($${t.minAmountUsd})`);
}

function matchesCategory(trade, marketInfo, category) {
    const cat = category.toLowerCase();
    const keywords = CATEGORY_SYNONYMS[cat] || [cat];
    
    // Check keywords in EVERYTHING
    const fields = [
        (trade.title || ''),
        (trade.slug || ''),
        (marketInfo ? marketInfo.title : ''),
        (marketInfo ? marketInfo.eventTitle : ''),
        (marketInfo ? marketInfo.tags.join(' ') : '')
    ].map(f => f.toLowerCase());

    const isMatch = keywords.some(k => fields.some(f => f.includes(k)));
    
    // TRACE: Let the user know we are seeing trades
    // if (isMatch) console.log(`[Trace] Potential Match for ${cat}: ${trade.title}`);
    
    return isMatch;
}

async function pollRecentTrades() {
    if (trackers.length === 0) return;
    
    if (Date.now() - lastMapUpdate > 60 * 60 * 1000) refreshMarketMap().catch(() => {});

    try {
        const res = await fetch(`https://data-api.polymarket.com/trades?limit=100&_cb=${Date.now()}`);
        if (!res.ok) return;
        
        const trades = await res.json();
        if (!Array.isArray(trades) || trades.length === 0) return;

        let newestTs = lastSeenTimestamp;
        let matchCount = 0;

        for (const trade of trades) {
            const ts = trade.timestamp > 1e12 ? Math.floor(trade.timestamp / 1000) : trade.timestamp;
            if (ts <= lastSeenTimestamp) continue;
            if (ts > newestTs) newestTs = ts;

            const condId = (trade.conditionId || '').toLowerCase();
            const tokenId = (trade.asset || '').toString().toLowerCase();
            
            const tradePrice = parseFloat(trade.price || 0);
            const tradeSize = parseFloat(trade.size || 0);
            const usdcSize = tradePrice > 0 ? (tradeSize * tradePrice) : tradeSize;

            const marketInfo = globalMap.get(condId) || globalMap.get(tokenId);

            for (const tracker of trackers) {
                if (usdcSize < tracker.minAmountUsd) continue;

                if (matchesCategory(trade, marketInfo, tracker.category)) {
                    matchCount++;
                    if (onCategorySignal) {
                        onCategorySignal({
                            category: tracker.category,
                            wallet: trade.proxyWallet,
                            marketTitle: trade.title || (marketInfo ? marketInfo.title : 'Unknown'),
                            marketQuestion: marketInfo ? marketInfo.eventTitle : (trade.title || 'Unknown'),
                            tokenId: trade.asset || condId,
                            amountRaw: usdcSize,
                            side: trade.side || '?',
                            outcome: trade.outcome || '',
                            txHash: trade.transactionHash || ''
                        });
                    }
                }
            }
        }

        if (matchCount > 0) {
            console.log(`[Category Tracker] ✅ Match! Found ${matchCount} whale trade(s).`);
        } else {
            console.log(`[Active Tracker: ${getTrackedCategories().join(', ')}] No new trades above threshold. (ts: ${newestTs})`);
        }
        
        if (newestTs > lastSeenTimestamp) lastSeenTimestamp = newestTs;
    } catch (e) {
        console.log(`[Category Tracker] Error: ${e.message}`);
    }
}

async function startCategoryListener(onSignalCallback) {
    onCategorySignal = onSignalCallback;
    trackers = storage.readTrackers();
    lastSeenTimestamp = Math.floor(Date.now() / 1000) - (15 * 60);
    await refreshMarketMap();
    console.log(`[Category Tracker] Persistent Listener started with ${trackers.length} categories.`);
    setInterval(pollRecentTrades, 10000);
}

module.exports = { startCategoryListener, addCategoryTracker, removeCategoryTracker, getTrackedCategories };
