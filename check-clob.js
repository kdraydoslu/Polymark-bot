const axios = require('axios');

async function checkClobTrades(address) {
    try {
        console.log(`Checking CLOB trades for: ${address}`);
        const url = `https://clob.polymarket.com/trades?maker_address=${address}`;
        const response = await axios.get(url);
        console.log('Success!');
        console.log(`Total trades: ${response.data.length}`);
        console.log(JSON.stringify(response.data, null, 2).slice(0, 1000));
    } catch (error) {
        console.error('Error:', error.message);
    }
}

checkClobTrades('0x204f72f35326db932158cba6adff0b9a1da95e14');
