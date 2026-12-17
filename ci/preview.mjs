// 在 GitHub 上用無頭瀏覽器跑一次 App：下載離線地圖、模擬開車經過測速點、截圖
import { chromium, webkit } from 'playwright';
import fs from 'fs';
import { createRequire } from 'module';
const L = createRequire(import.meta.url)('../camlogic.js');
const { cams } = L.camsFromCSV(L.decode(fs.readFileSync('cams.csv')));
// 找台北一個「往北拍」、速限 50 的測速點，從它南邊 700 m 往北開
const cam = cams.find(k => k.h === 0 && k.limit === 50 && k.lat > 24.95 && k.lat < 25.1 && k.lon > 121.45 && k.lon < 121.6) || cams.find(k => k.h === 0);
console.log('目標測速點', cam);
fs.mkdirSync('shots', { recursive: true });
let bad = 0;
for (const [name, bt] of [['chromium', chromium], ['webkit', webkit]]) {
  const start = { latitude: cam.lat - 700 / 110540, longitude: cam.lon };
  // 用會保留資料的瀏覽器設定檔，才像手機一樣重開後資料還在
  const ctx = await bt.launchPersistentContext(fs.mkdtempSync('/tmp/prof-'), { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, geolocation: start, permissions: ['geolocation'] });
  const b = ctx;
  const pg = ctx.pages()[0] || await ctx.newPage(), logs = [];
  pg.on('console', m => logs.push(m.type() + ': ' + m.text()));
  pg.on('pageerror', e => { logs.push('PAGEERROR ' + e.message); bad++; });
  pg.on('request', r => { if (!/^(http:\/\/localhost|blob:|data:)/.test(r.url())) { logs.push('EXTERNAL ' + r.url()); bad++; } });
  await pg.goto('http://localhost:8000/');
  await pg.waitForTimeout(1500);
  await pg.evaluate(() => { document.getElementById('setup').open = true; });
  await pg.click('#dlmap');
  await pg.waitForFunction(() => /已存在/.test(document.getElementById('mapInfo').textContent), null, { timeout: 180000 });
  await pg.waitForTimeout(5000);
  console.log(name, '存檔檢查', await pg.evaluate(() => new Promise(ok => { const q = indexedDB.open('speedcam', 1); q.onsuccess = () => { try { const g = q.result.transaction('files').objectStore('files').get('taiwan'); g.onsuccess = () => ok('idb ' + (g.result ? g.result.size : 'none') + ' ' + (window.__saveErr || '')); g.onerror = () => ok('idb get err ' + g.error); } catch (e) { ok('idb err ' + e); } }; q.onerror = () => ok('idb open err ' + q.error); })));
  await pg.evaluate(() => { document.getElementById('setup').open = false; scrollTo(0, 0); });
  await pg.screenshot({ path: `shots/${name}-1-taiwan.png` });
  await pg.click('#go');
  for (let i = 0; i <= 44; i++) {            // 每秒約 16 m（約 58 km/h，超過速限 50）
    await ctx.setGeolocation({ latitude: start.latitude + i * 16 / 110540, longitude: start.longitude, accuracy: 8 });
    await pg.waitForTimeout(1000);
    if (i === 30) { await pg.waitForTimeout(1200); await pg.screenshot({ path: `shots/${name}-2-alert.png` });
      console.log(name, '接近時', JSON.stringify(await pg.evaluate(() => ({ dash: document.getElementById('dash').className, dist: document.getElementById('dist').textContent, last: window.__last, db: document.getElementById('dbInfo').textContent })))); }
  }
  await pg.waitForTimeout(2500);
  const state = await pg.evaluate(() => ({ dash: document.getElementById('dash').className, dist: document.getElementById('dist').textContent, gps: document.getElementById('gpsTxt').textContent }));
  console.log(name, '開過後', JSON.stringify(state));
  console.log(logs.filter(l => !/GL Driver/.test(l)).slice(0, 40).join('\n'));
  // 重新開啟：確認地圖從手機快取載入
  await pg.reload();
  await pg.waitForFunction(() => !document.getElementById('mapgl').hidden, null, { timeout: 30000 }).catch(() => {});
  await pg.waitForTimeout(4000);
  console.log(name, '重開', await pg.evaluate(() => document.getElementById('mapInfo').textContent + ' / mapgl hidden=' + document.getElementById('mapgl').hidden));
  await pg.screenshot({ path: `shots/${name}-3-reopen.png` });
  await b.close();
}
console.log(bad ? `有 ${bad} 個問題` : '沒有錯誤，也沒有對外連線');
process.exit(bad ? 1 : 0);
