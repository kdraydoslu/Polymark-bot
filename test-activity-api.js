const axios = require('axios');

async function checkUserActivity(walletAddress) {
    try {
        console.log(`Checking specific activity API for: ${walletAddress}`);
        const url = `https://data-api.polymarket.com/activity?user=${walletAddress}&limit=20&_cb=${Date.now()}`;
        const response = await axios.get(url);
        const activity = response.data;
        
        console.log(`Total items found: ${activity.length}`);
        
        if (activity.length > 0) {
            console.log('Recent 3 items:');
            activity.slice(0, 3).forEach(item => {
                console.log(`- [${item.timestamp}] Type: ${item.side}, Market: ${item.title}, Outcome: ${item.outcome}`);
            });
        }
    } catch (error) {
        console.error('Error:', error.message);
    }
}

const target = '0x204f72f35326db932158cba6adff0b9a1da95e14';
checkUserActivity(target);
