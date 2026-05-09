const fs = require('fs');
const path = require('path');

const DB_FILE = path.join(__dirname, 'tracked_addresses.json');
const CHATS_FILE = path.join(__dirname, 'chat_ids.json');
const TRACKERS_FILE = path.join(__dirname, 'category_trackers.json');

function readTrackedAddresses() {
  if (!fs.existsSync(DB_FILE)) {
    return [];
  }
  const data = fs.readFileSync(DB_FILE, 'utf8');
  try {
    return JSON.parse(data);
  } catch (e) {
    return [];
  }
}

function writeTrackedAddresses(addresses) {
  fs.writeFileSync(DB_FILE, JSON.stringify(addresses, null, 2));
}

function addAddress(address) {
  const addresses = readTrackedAddresses();
  const lowerAddr = address.toLowerCase();
  if (!addresses.includes(lowerAddr)) {
    addresses.push(lowerAddr);
    writeTrackedAddresses(addresses);
    return true;
  }
  return false;
}

function removeAddress(address) {
  let addresses = readTrackedAddresses();
  const lowerAddr = address.toLowerCase();
  if (addresses.includes(lowerAddr)) {
    addresses = addresses.filter(a => a !== lowerAddr);
    writeTrackedAddresses(addresses);
    return true;
  }
  return false;
}

function getChatIds() {
  if (!fs.existsSync(CHATS_FILE)) {
    return [];
  }
  try {
    return JSON.parse(fs.readFileSync(CHATS_FILE, 'utf8'));
  } catch (e) {
    return [];
  }
}

function addChatId(chatId) {
  const ids = getChatIds();
  if (!ids.includes(chatId)) {
    ids.push(chatId);
    fs.writeFileSync(CHATS_FILE, JSON.stringify(ids));
  }
}

function readTrackers() {
  if (!fs.existsSync(TRACKERS_FILE)) return [];
  try {
    return JSON.parse(fs.readFileSync(TRACKERS_FILE, 'utf8'));
  } catch (e) {
    return [];
  }
}

function writeTrackers(trackers) {
  fs.writeFileSync(TRACKERS_FILE, JSON.stringify(trackers, null, 2));
}

module.exports = {
  readTrackedAddresses,
  addAddress,
  removeAddress,
  getChatIds,
  addChatId,
  readTrackers,
  writeTrackers
};
