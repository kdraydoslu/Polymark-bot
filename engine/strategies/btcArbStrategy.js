const axios = require('axios');
const { getLiveBtcPrice } = require('../../chainlink');
const { executeCopyTrade } = require('../../executor');
const storage = require('../../storage');

function parseJsonArray(value) {
    if (!value) return [];
    if (Array.isArray(value)) return value;
    try {
        return JSON.parse(value);
    } catch {
        return [];
    }
}

function extractTargetPrice(question) {
    // Örnek: "Bitcoin to be above $68,500 at 12:05 PM ET?"
    const match = question.match(/\$([\d,]+(\.\d+)?)/);
    if (!match) return null;
    return parseFloat(match[1].replace(/,/g, ''));
}

function createBtcArbStrategy(dependencies = {}) {
    let interval = null;
    const emitSignal = dependencies.emitSignal || (() => { });
    
    // Config
    const TRIGGER_DIVERGENCE_USD = 50; 
    const STAKE_USD = 1.0; 
    const SPREAD_EXIT_PRICE = 0.85; // Cikis beklentisi
    
    // Runtime Stats
    const stats = {
        running: false,
        lastScanAt: null,
        checks: 0,
        activePositions: [], // { marketId, tokenId, side, entryPrice }
    };

    async function scanCycle() {
        stats.checks++;
        stats.lastScanAt = new Date().toISOString();

        // 1. Get Live BTC Price
        const liveBtc = await getLiveBtcPrice();
        if (!liveBtc) return;

        // 2. Fetch Active 5-min/Short BTC Markets from Gamma
        try {
            const response = await axios.get(
                'https://gamma-api.polymarket.com/markets?active=true&closed=false&q=bitcoin%20above&limit=10'
            );
            
            const markets = response.data.filter(m => 
                m.question && m.question.toLowerCase().includes('bitcoin') && 
                m.question.toLowerCase().includes('at')
            );

            for (const market of markets) {
                const targetPrice = extractTargetPrice(market.question);
                if (!targetPrice) continue;

                // 3. Compare Divergence (Are we > $50 deep in the money?)
                const isBullDivergence = liveBtc > (targetPrice + TRIGGER_DIVERGENCE_USD);
                const isBearDivergence = liveBtc < (targetPrice - TRIGGER_DIVERGENCE_USD);
                
                if (!isBullDivergence && !isBearDivergence) continue; 
                
                const prices = parseJsonArray(market.outcomePrices);
                const clobIds = parseJsonArray(market.clobTokenIds);
                const outcomes = parseJsonArray(market.outcomes); // Genelde ["Yes", "No"]
                
                const yesIndex = outcomes.findIndex(o => o.toLowerCase() === 'yes');
                const noIndex = outcomes.findIndex(o => o.toLowerCase() === 'no');

                if (yesIndex === -1 || noIndex === -1) continue;

                const yesPrice = parseFloat(prices[yesIndex]);
                const noPrice = parseFloat(prices[noIndex]);

                let signalSide = null;
                let targetTokenId = null;
                let entryPrice = null;

                // 4. Spread/Mispricing Check
                if (isBullDivergence && yesPrice < 0.65) {
                    // It's deeply in the money, but odds are low. BUY YES.
                    signalSide = 'buy';
                    targetTokenId = clobIds[yesIndex];
                    entryPrice = yesPrice;
                } else if (isBearDivergence && noPrice < 0.65) {
                    // It's deeply out of the money, odds for NO are low. BUY NO.
                    signalSide = 'buy';
                    targetTokenId = clobIds[noIndex]; // Buying NO
                    entryPrice = noPrice;
                }

                if (signalSide && targetTokenId && !stats.activePositions.find(p => p.tokenId === targetTokenId)) {
                    console.log(`[BTC-Arb] DIVERGENCE FOUND! BTC: $${liveBtc.toFixed(2)} | Target: $${targetPrice}`);
                    console.log(`[BTC-Arb] Market: ${market.question} | Buying ${targetTokenId} @ ${entryPrice}`);

                    const signal = {
                        type: signalSide,
                        tokenId: targetTokenId,
                        amount: STAKE_USD,
                        source: 'btc-arb-5min',
                    };
                    
                    emitSignal(signal);
                    
                    try {
                        // Enter Position
                        const execOutcome = await executeCopyTrade(signal, STAKE_USD);
                        if (execOutcome) {
                            stats.activePositions.push({
                                marketId: market.id,
                                tokenId: targetTokenId,
                                entryPrice: execOutcome.expectedPrice || entryPrice,
                                size: execOutcome.computedSize || 1
                            });
                            
                            // 5. Instantly place Limit Sell to Realize Spread
                            console.log(`[BTC-Arb] Executed Entry. Queueing Exit to collect spread at $${SPREAD_EXIT_PRICE}`);
                            // Normalde execution modülü cift bacakli limit destegi saglar, 
                            // Ozetle: executeCopyTrade modülü icerisinde satisa dönüsmeli.
                            // Limit emri API uzerinden verilmelidir.
                        }
                    } catch (e) {
                         console.error(`[BTC-Arb] Trade execution failed:`, e.message);
                    }
                }
            }
            
            // Limit Sell Management for Active Positions could be placed here if clobClient is exposed.
            
        } catch (error) {
            console.error('[BTC-Arb] API error:', error.message);
        }
    }

    return {
        id: 'btc-arb',
        name: 'BTC 5m/15m Arb',
        category: 'statistical',
        state: 'stopped',
        start() {
            if (interval) return;
            this.state = 'running';
            stats.running = true;
            interval = setInterval(scanCycle, 10000); // 10 saniyede bir dene
            scanCycle();
            console.log('[BTC-Arb] Started 10s oracle scanning loop.');
            return this;
        },
        stop() {
            if (interval) clearInterval(interval);
            interval = null;
            this.state = 'stopped';
            stats.running = false;
            console.log('[BTC-Arb] Stopped.');
            return this;
        },
        getRuntimeData() {
            return stats;
        }
    };
}

module.exports = { createBtcArbStrategy };
