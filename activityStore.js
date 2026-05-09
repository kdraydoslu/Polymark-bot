const fs = require('fs');
const path = require('path');

const ORDER_HISTORY_FILE = path.join(__dirname, 'order_history.json');
const MAX_ITEMS = 200;

function readJsonArray(filePath) {
  if (!fs.existsSync(filePath)) {
    return [];
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function writeJsonArray(filePath, items) {
  fs.writeFileSync(filePath, JSON.stringify(items, null, 2));
}

function readOrderHistory() {
  return readJsonArray(ORDER_HISTORY_FILE);
}

function appendOrderHistory(entry) {
  const history = readOrderHistory();
  history.unshift({
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    ...entry,
  });

  if (history.length > MAX_ITEMS) {
    history.length = MAX_ITEMS;
  }

  writeJsonArray(ORDER_HISTORY_FILE, history);
  return history;
}

module.exports = { readOrderHistory, appendOrderHistory };
