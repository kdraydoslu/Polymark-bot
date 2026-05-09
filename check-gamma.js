const axios = require('axios');

async function checkActivity(address) {
    try {
        console.log(`Checking Gamma API Activity for: ${address}`);
        const url = `https://gamma-api.polymarket.com/events?address=${address}&limit=10`;
        const response = await axios.get(url);
        console.log('Success!');
        console.log(JSON.stringify(response.data, null, 2).slice(0, 1000));
    } catch (error) {
        console.error('Error:', error.message);
    }
}

checkActivity('0x204f72f35326db932158cba6adff0b9a1da95e14');
