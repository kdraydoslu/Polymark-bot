const { ClobClient } = require('@polymarket/clob-client');
const { ethers } = require('ethers');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

async function main() {
    console.log("🚀 Polymarket L2 Kayıt İşlemi (Gelişmiş) Başlıyor...");
    
    if (!process.env.PRIVATE_KEY) {
        console.error("❌ Hata: .env dosyasında PRIVATE_KEY eksik!");
        return;
    }

    const provider = new ethers.providers.JsonRpcProvider("https://polygon-rpc.com");
    const wallet = new ethers.Wallet(process.env.PRIVATE_KEY, provider);
    const PROXY_ADDR = "0x7f8240abc7ebacbe294314c486b82a86f92c91e5";

    // Signature Type: 1 (Proxy)
    const client = new ClobClient('https://clob.polymarket.com', 137, wallet, undefined, 1, PROXY_ADDR);

    try {
        console.log(`👛 Signer: ${wallet.address}`);
        console.log(`🛡️ Proxy: ${PROXY_ADDR}`);
        console.log("🔐 API Anahtarları taliniyor...");
        
        const creds = await client.createOrDeriveApiKey();
        
        // Log raw response for debugging
        console.log("Raw SDK Response:", JSON.stringify(creds));

        // SDK versiyonuna göre anahtar adları değişebilir, hepsini kontrol edelim
        const finalKey = creds.apiKey || creds.key || creds.api_key;
        const finalSecret = creds.secret || creds.apiSecret || creds.api_secret;
        const finalPass = creds.passphrase || creds.pass_phrase;

        if (!finalKey || !finalSecret) {
            console.error("❌ HATA: SDK cevabı boş döndü! Lütfen Polymarket sitesinde 'Enable Trading' yaptığınızdan emin olun.");
            process.exit(1);
        }

        console.log("✅ Anahtarlar Başarıyla Alındı!");

        const envPath = path.join(__dirname, '.env');
        let envContent = fs.readFileSync(envPath, 'utf8');

        const updates = {
            'CLOB_API_KEY': finalKey,
            'CLOB_SECRET': finalSecret,
            'CLOB_PASSPHRASE': finalPass,
            'PROXY_WALLET_ADDRESS': PROXY_ADDR
        };

        for (const [key, value] of Object.entries(updates)) {
            const regex = new RegExp(`^${key}=.*`, 'm');
            if (envContent.match(regex)) {
                envContent = envContent.replace(regex, `${key}=${value}`);
            } else {
                envContent += `\n${key}=${value}`;
            }
        }

        fs.writeFileSync(envPath, envContent);
        console.log("📁 .env dosyası TAMAM. Artık 'node index.js' başlatabilirsiniz!");

    } catch (e) {
        console.error("\n❌ HATA OLUŞTU:");
        console.error(e.message);
        if (e.response && e.response.data) {
            console.error("Sunucu Yanıtı:", JSON.stringify(e.response.data));
        }
    }
}
main();
