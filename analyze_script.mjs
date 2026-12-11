import fs from 'node:fs';
import readline from 'node:readline';

async function run() {
  const fileStream = fs.createReadStream('kit/dataset/candles');
  const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });
  
  const candles = [];
  for await (const line of rl) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      candles.push(obj);
    } catch {}
  }
  
  // Group by asset
  const byAsset = { ETH: [], SOL: [], RAY: [] };
  for (const c of candles) {
    if (byAsset[c.asset]) byAsset[c.asset].push(c);
  }
  
  for (const asset of ['ETH', 'SOL', 'RAY']) {
    const list = byAsset[asset];
    console.log(`--- ${asset} ---`);
    const closes = [];
    const results = [];
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const closeNum = Number(c.close);
      closes.push(closeNum);
      if (closes.length > 20) closes.shift();
      
      if (closes.length === 20) {
        const mean = closes.reduce((a, b) => a + b, 0) / 20;
        const variance = closes.reduce((a, b) => a + (b - mean) ** 2, 0) / 20;
        const std = Math.sqrt(variance);
        const z = std > 0 ? (closeNum - mean) / std : 0;
        
        // 3-candle forward return
        let fwdRet = null;
        if (i + 3 < list.length) {
          const futureClose = Number(list[i + 3].close);
          fwdRet = (futureClose - closeNum) / closeNum * 100;
        }
        results.push({ t: c.t, close: closeNum, z, fwdRet });
      }
    }
    
    // Sort by z ascending (local minimums / cheapest)
    results.sort((a, b) => a.z - b.z);
    console.log("5 lowest z moments:");
    results.slice(0, 5).forEach(r => {
      console.log(`  t: ${r.t}, z: ${r.z.toFixed(2)}, fwdRet: ${r.fwdRet !== null ? r.fwdRet.toFixed(2) + '%' : 'N/A'}`);
    });
  }
}

run();
