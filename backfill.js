const config = require('./config');
const storage = require('./storage');
const { initExecutor, executeCopyTrade } = require('./executor');
const axios = require('axios');

/**
 * Backfill Script: Hedef cüzdanın geçmişindeki son işlemleri kopyalar.
 */

const TARGET_WALLETS = storage.readTrackedAddresses();
const COPY_AMOUNT = parseFloat(config.MAX_TRADE_USD) || 5;
const BACKFILL_LIMIT = 5; // Kaç tane geçmiş işlemi kopyalayalım?

async function findMarketByToken(tokenId) {
    try {
        // En kesin yöntem: clobTokenIds filtresini doğrudan kullanmak
        // Not: tokenId bir dizi içinde gönderilmeli
        const url = `https://gamma-api.polymarket.com/markets?clobTokenIds=%5B%22${tokenId}%22%5D`;
        const response = await axios.get(url);
        const markets = response.data;
        
        if (Array.isArray(markets) && markets.length > 0) {
            return markets[0];
        }

        // Yedek: Başlığa göre ara ama sadece tam eşleşme ara
        return null;
    } catch (error) {
        return null;
    }
}

async function checkMarketFilter(tokenId, fallbackTitle) {
    const market = await findMarketByToken(tokenId);
    if (!market) {
        console.log(`      ⚠️ Market bulunamadı: ${fallbackTitle || tokenId}`);
        return false;
    }

    const title = market.title || market.question || fallbackTitle || tokenId;

    // endDate filtresi yerine sadece active/closed durumuna bakıyoruz.
    // Spor betlerinde endDate = settle tarihi olduğu için güvenilmez.
    if (market.closed === true) {
        console.log(`      ⏩ Atlanıyor: [${title}] Market kapalı.`);
        return false;
    }

    if (market.active === false) {
        console.log(`      ⏩ Atlanıyor: [${title}] Market aktif değil.`);
        return false;
    }

    return { title: title, endDate: market.endDate || null };
}

async function runBackfill() {
    console.log('--------------------------------------------');
    console.log('🚀 Polymarket Backfill Başlatılıyor...');
    
    // Hem JSON dosyasından hem de .env'den cüzdanları al
    let wallets = [...TARGET_WALLETS];
    if (config.SINGLE_TARGET_WALLET && !wallets.includes(config.SINGLE_TARGET_WALLET.toLowerCase())) {
        wallets.push(config.SINGLE_TARGET_WALLET.toLowerCase());
    }

    if (wallets.length === 0) {
        console.error('❌ Hata: Takip edilecek cüzdan bulunamadı!');
        return;
    }

    console.log(`🎯 Hedef Cüzdanlar: ${wallets.join(', ')}`);
    console.log(`💰 İşlem Tutarı: $${COPY_AMOUNT}`);
    console.log('--------------------------------------------');
    
    await initExecutor();

    for (const address of wallets) {
        const targetAddr = address.toLowerCase().trim();
        console.log(`\n[${targetAddr}] Geçmiş işlemler taranıyor...`);
        try {
            const response = await axios.get(`https://data-api.polymarket.com/activity?user=${targetAddr}&limit=20`, { timeout: 10000 });
            const activities = response.data;

            if (!Array.isArray(activities) || activities.length === 0) {
                console.log('   ℹ️ Aktivite bulunamadı.');
                continue;
            }

            let count = 0;
            for (const item of activities) {
                if (count >= BACKFILL_LIMIT) break;

                const side = (item.side || item.type || '').toLowerCase();
                if (side !== 'buy' && side !== 'sell') continue;

                const tokenId = String(item.asset || item.tokenId || '');
                const itemTitle = item.title || item.marketTitle || '';
                if (!tokenId) continue;

                console.log(`   🔍 Bulundu: ${side.toUpperCase()} | ${itemTitle || tokenId}`);

                const marketInfo = await checkMarketFilter(tokenId, itemTitle);
                if (!marketInfo) continue;

                // Doğru başlık: aktivite verisinden gelen isim kullanılıyor
                const displayTitle = itemTitle || marketInfo.title;
                console.log(`   🚀 İşlem Açılıyor: ${displayTitle}`);
                try {
                    await executeCopyTrade({ type: side, tokenId: tokenId }, COPY_AMOUNT);
                    console.log(`   ✅ Başarılı.`);
                    count++;
                } catch (err) {
                    console.error(`   ❌ Hata: ${err.message}`);
                }
            }
        } catch (error) {
            console.error(`   ❌ API Hatası: ${error.message}`);
        }
    }
    console.log('\n🏁 Backfill Tamamlandı.');
}

runBackfill();
