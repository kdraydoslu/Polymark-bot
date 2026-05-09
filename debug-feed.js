const axios = require('axios');

async function checkTrades(walletAddress) {
    try {
        const walletLower = walletAddress.toLowerCase();
        console.log(`Checking trade feed for wallet: ${walletLower}`);
        const response = await axios.get(`https://data-api.polymarket.com/trades?limit=200&_cb=${Date.now()}`);
        const trades = response.data;
        
        console.log(`Total trades in feed: ${trades.length}`);
        
        const matches = trades.filter(t => 
            (t.proxyWallet && t.proxyWallet.toLowerCase() === walletLower) ||
            (t.maker && t.maker.toLowerCase() === walletLower) ||
            (t.taker && t.taker.toLowerCase() === walletLower)
        );
        
        if (matches.length > 0) {
            console.log(`✅ Found ${matches.length} matches!`);
            matches.forEach(m => {
                console.log(`- [${m.timestamp}] Type: ${m.side}, Token: ${m.asset}, Proxy: ${m.proxyWallet}`);
            });
        } else {
            console.log('❌ No matches found in the last 200 trades.');
            // Let's print some addresses from the feed to see what's there
            console.log('Sample addresses in feed:');
            trades.slice(0, 5).forEach(t => console.log(`  - Proxy: ${t.proxyWallet}, Maker: ${t.maker}`));
        }
    } catch (error) {
        console.error('Error:', error.message);
    }
}

const target = '0x204f72f35326db932158cba6adff0b9a1da95e14';
checkTrades(target);
