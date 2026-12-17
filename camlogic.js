// 測速照相判斷邏輯（與 ESP32 版 camdb.h 相同），瀏覽器與 Node 都能用
(function (root) {
  const R = 6371000, rad = d => d * Math.PI / 180;

  const DEFAULT_CFG = {
    lookaheadMinM: 300, lookaheadSec: 25, lookaheadMaxM: 1200,
    aheadConeDeg: 30, headingTolDeg: 45, minSpeedKmh: 15,
  };

  function offset(lat0, lon0, lat1, lon1) {
    return [rad(lon1 - lon0) * Math.cos(rad((lat0 + lat1) / 2)) * R, rad(lat1 - lat0) * R];
  }
  function dist(lat0, lon0, lat1, lon1) { const [x, y] = offset(lat0, lon0, lat1, lon1); return Math.hypot(x, y); }
  function bearing(lat0, lon0, lat1, lon1) {
    const [x, y] = offset(lat0, lon0, lat1, lon1);
    const b = Math.atan2(x, y) * 180 / Math.PI;
    return b < 0 ? b + 360 : b;
  }
  function angDiff(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
  function lookahead(kmh, c) { return Math.min(c.lookaheadMaxM, Math.max(c.lookaheadMinM, kmh / 3.6 * c.lookaheadSec)); }

  // cams: [{lat, lon, h (行進方向, -1 不分), limit, addr}]
  function findAhead(cams, lat, lon, course, kmh, c = DEFAULT_CFG) {
    if (kmh < c.minSpeedKmh || course == null || isNaN(course)) return null;
    const range = lookahead(kmh, c);
    const dLat = range / 111000, dLon = range / (111000 * Math.cos(rad(lat)));
    let best = null, bestD = range;
    for (let i = 0; i < cams.length; i++) {
      const k = cams[i];
      if (Math.abs(k.lat - lat) > dLat || Math.abs(k.lon - lon) > dLon) continue;
      const d = dist(lat, lon, k.lat, k.lon);
      if (d > bestD) continue;
      if (d > 40 && angDiff(bearing(lat, lon, k.lat, k.lon), course) > c.aheadConeDeg) continue;
      if (k.h >= 0 && angDiff(k.h, course) > c.headingTolDeg) continue;
      best = i; bestD = d;
    }
    return best == null ? null : { i: best, d: bestD };
  }

  // ---- 警政署 CSV 解析 ----
  const DIR = { 北: 0, 東北: 45, 東: 90, 東南: 135, 南: 180, 西南: 225, 西: 270, 西北: 315 };
  // 「北向南」「西南向東北」= 從前者開往後者；「南向」「往南」「南下」= 往南開
  function parseHeading(t, flip) {
    t = (t || '').trim();
    let h = [], m;
    if (t && !t.includes('雙向')) {
      if ((m = t.match(/([東西南北]{1,2})\s*(?:向|往|→|至)\s*([東西南北]{1,2})/)) && m[1] in DIR && m[2] in DIR) {
        if (m[1] !== m[2]) h = [DIR[m[2]]];
      }
      else if (t.includes('北上')) h = [0];
      else if (t.includes('南下')) h = [180];
      else if (t.includes('東行')) h = [90];
      else if (t.includes('西行')) h = [270];
      else if ((m = t.match(/(?:往|向)\s*([東西南北]{1,2})(?![東西南北])/)) && m[1] in DIR) h = [DIR[m[1]]];
      else if ((m = t.match(/^([東西南北]{1,2})向(?:車道|方向)?$/)) && m[1] in DIR) h = [DIR[m[1]]];
    }
    return flip ? h.map(x => (x + 180) % 360) : h;
  }

  function parseCSVText(text) {
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(f); f = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(f); f = ''; if (row.some(v => v !== '')) rows.push(row); row = [];
      } else f += ch;
    }
    row.push(f); if (row.some(v => v !== '')) rows.push(row);
    return rows;
  }

  function decode(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let t = new TextDecoder('utf-8').decode(u8);
    if (t.includes('\uFFFD')) { try { t = new TextDecoder('big5').decode(u8); } catch (e) {} }
    return t.replace(/^\uFEFF/, '');
  }

  function camsFromCSV(text, flip) {
    const rows = parseCSVText(text);
    if (!rows.length) throw new Error('檔案是空的');
    const head = rows[0].map(s => s.trim());
    const col = (...n) => n.map(x => head.indexOf(x)).find(i => i >= 0);
    const iLat = col('Latitude', '緯度'), iLon = col('Longitude', '經度');
    if (iLat == null || iLon == null) throw new Error('找不到經緯度欄位：' + head.join(', '));
    const iDir = col('direct', '拍攝方向'), iLim = col('limit', '速限'), iAddr = col('Address', '設置地址');
    const iCity = col('CityName', '設置縣市'), iReg = col('RegionName', '設置市區鄉鎮');
    const out = [], seen = new Set(), dirs = {};
    let skipped = 0;
    for (const r of rows.slice(1)) {
      const lat = parseFloat(r[iLat]), lon = parseFloat(r[iLon]);
      if (!(lat >= 21.5 && lat <= 26.5 && lon >= 118 && lon <= 122.5)) { skipped++; continue; }
      const dtext = iDir != null ? r[iDir] : '';
      const lm = String(iLim != null ? r[iLim] : '').match(/\d+/);
      let limit = lm ? +lm[0] : 0; if (limit < 10 || limit > 130) limit = 0;
      const hs = parseHeading(dtext, flip);
      const key = (dtext || '').trim() || '(空白)';
      dirs[key] = dirs[key] || { n: 0, h: hs }; dirs[key].n++;
      const addr = [iCity, iReg, iAddr].map(i => (i != null ? r[i] : '') || '').join('').trim();
      for (const h of hs.length ? hs : [-1]) {
        const k = lat.toFixed(5) + ',' + lon.toFixed(5) + ',' + h;
        if (seen.has(k)) continue; seen.add(k);
        out.push({ lat, lon, h, limit, addr });
      }
    }
    return { cams: out, skipped, total: rows.length - 1, dirs };
  }

  const api = { DEFAULT_CFG, dist, bearing, angDiff, lookahead, findAhead, parseHeading, parseCSVText, decode, camsFromCSV };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CamLogic = api;
})(this);
