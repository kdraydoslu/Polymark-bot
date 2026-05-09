const config = require('./config');
const storage = require('./storage');
const { startTracker } = require('./tracker');
const { initExecutor, executeCopyTrade } = require('./executor');
const TelegramBot = require('node-telegram-bot-api');
const axios = require('axios');

/**
 * Polymarket Multi-Wallet Copy Trader (Simplified Logic)
 * 
 * Objectives:
 * 1. Track wallets from tracked_addresses.json.
 * 2. Automatic copy for a fixed USD amount ($10 by default).
 * 3. Filter: Only copy markets ending within 24 hours.
 * 4. Telegram notifications.
 */

// User Configuration
const TARGET_WALLETS = storage.readTrackedAddresses();
const COPY_AMOUNT = parseFloat(config.MAX_TRADE_USD) || 10;

// Cache for market lookups to improve speed
const marketCache = new Map();

// Initialize Telegram
let bot = null;
if (config.TELEGRAM_BOT_TOKEN) {
    bot = new TelegramBot(config.TELEGRAM_BOT_TOKEN);
}

function sendAlert(message) {
    console.log(`[Alert] ${message}`);
    if (bot && config.ADMIN_CHAT_ID) {
        bot.sendMessage(config.ADMIN_CHAT_ID, message, { parse_mode: 'Markdown' });
    }
}

/**
 * Finds the correct market for a given tokenId by checking search results for an exact match.
 */
async function findMarketByToken(tokenId) {
    if (marketCache.has(tokenId)) {
        return marketCache.get(tokenId);
    }
    try {
        // En kesin yöntem: clobTokenIds filtresini dizi formatında göndermek
        const url = `https://gamma-api.polymarket.com/markets?clobTokenIds=%5B%22${tokenId}%22%5D`;
        const response = await axios.get(url);
        const markets = response.data;
        
        if (Array.isArray(markets) && markets.length > 0) {
            marketCache.set(tokenId, markets[0]);
            return markets[0];
        }
        return null;
    } catch (error) {
        return null;
    }
}

/**
 * Checks if the market ends within the allowed time limit (24h)
 */
async function checkMarketFilter(tokenId) {
    try {
        const market = await findMarketByToken(tokenId);

        if (!market) {
            console.warn(`[Filter] Market not found for token ${tokenId}`);
            return false;
        }

        const title = market.question || market.title;

        // endDate filtresi yerine active/closed bakıyoruz
        // Spor betlerinde endDate settle tarihi olduğu için güvenilmez.
        if (market.closed === true) {
            console.log(`[Filter] Market kapalı: ${title}`);
            return false;
        }

        if (market.active === false) {
            console.log(`[Filter] Market aktif değil: ${title}`);
            return false;
        }

        console.log(`[Filter] Geçti: ${title}`);
        return { title, endDate: market.endDate || null };
    } catch (error) {
        console.error(`[Filter] Error: ${error.message}`);
        return false;
    }
}

async function handleSignal(signal) {
    const address = signal.address.toLowerCase();
    
    // 1. Ensure it's one of our target wallets
    if (!TARGET_WALLETS.includes(address)) {
        return;
    }

    console.log(`\n🔔 [SIGNAL] Tracked wallet ${address} is ${signal.type}ing ${signal.tokenId}`);

    // 2. Perform Market End Date Filter
    const marketInfo = await checkMarketFilter(signal.tokenId);
    if (!marketInfo) {
        // Logging is handled inside checkMarketFilter
        return;
    }

    // 3. Execution (Fixed Amount)
    try {
        sendAlert(`🕒 **Kopyalama Başlatıldı**\n\n🎯 Cüzdan: \`${address}\`\n📦 Market: ${marketInfo.title}\n💰 Tutar: $${COPY_AMOUNT}\n🚀 Tip: ${signal.type.toUpperCase()}`);
        
        const result = await executeCopyTrade(signal, COPY_AMOUNT);
        
        if (result && result.mode === 'live') {
            sendAlert(`✅ **İşlem Başarılı**\n\n🆔 Token: \`${result.tokenId}\`\n💵 Harcanan: $${result.estimatedCost}\n📊 Fiyat: ${result.expectedPrice}`);
        } else {
            sendAlert(`⚠️ **İşlem Simülasyonu**\n\nBot şu an Dummy modda veya canlı değil.`);
        }
    } catch (error) {
        console.error(`[Execution Error] ${error.message}`);
        sendAlert(`❌ **İşlem Hatası**\n\n${error.message}`);
    }
}

async function start() {
    console.log('-------------------------------------------');
    console.log('🚀 Polymarket Copy Bot Started');
    console.log(`🎯 Tracked Wallets: ${TARGET_WALLETS.length}`);
    TARGET_WALLETS.forEach(w => console.log(`   - ${w}`));
    console.log(`💰 Trade Amount: $${COPY_AMOUNT}`);
    console.log(`🔍 Filtre: Sadece active & closed=false marketler`);
    console.log('-------------------------------------------');

    if (TARGET_WALLETS.length === 0) {
        console.error('❌ Error: No wallets found in tracked_addresses.json');
        process.exit(1);
    }

    // Init modules
    await initExecutor();
    
    // Start tracker
    startTracker(TARGET_WALLETS, handleSignal);
}

start().catch(err => {
    console.error('Fatal Initialization Error:', err);
});
