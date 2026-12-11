import gzip
import json
import math

by_asset = {}
for asset in ['ETH', 'SOL', 'RAY']:
    path = f'C:/Make Fun/work/kits/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4-kit/dataset/candles/{asset}.ndjson.gz'
    with gzip.open(path, 'rt') as f:
        by_asset[asset] = [json.loads(line) for line in f if line.strip()]

# Align by timestamp t
timestamps = sorted(list(set(c['t'] for asset in ['ETH', 'SOL', 'RAY'] for c in by_asset[asset])))
asset_candles = {asset: {c['t']: c for c in by_asset[asset]} for asset in ['ETH', 'SOL', 'RAY']}

rolling = {asset: [] for asset in ['ETH', 'SOL', 'RAY']}

results = []
for t in timestamps:
    step_z = {}
    for asset in ['ETH', 'SOL', 'RAY']:
        c = asset_candles[asset].get(t)
        if c:
            close_num = float(c['c'])
            rolling[asset].append(close_num)
            if len(rolling[asset]) > 20:
                rolling[asset].pop(0)
            if len(rolling[asset]) == 20:
                mean = sum(rolling[asset]) / 20.0
                var = sum((x - mean) ** 2 for x in rolling[asset]) / 20.0
                std = math.sqrt(var)
                z = (close_num - mean) / std if std > 0 else 0.0
                step_z[asset] = z
    
    if len(step_z) == 3:
        cheapest_asset = min(step_z, key=step_z.get)
        min_z = step_z[cheapest_asset]
        
        # 3-candle forward return for cheapest asset
        list_c = by_asset[cheapest_asset]
        idx = next((i for i, x in enumerate(list_c) if x['t'] == t), None)
        fwd_ret = None
        if idx is not None and idx + 3 < len(list_c):
            future_close = float(list_c[idx + 3]['c'])
            curr_close = float(list_c[idx]['c'])
            fwd_ret = (future_close - curr_close) / curr_close * 100.0
            
        results.append({'t': t, 'asset': cheapest_asset, 'z': min_z, 'fwdRet': fwd_ret})

results.sort(key=lambda x: x['z'])
print('=== Cross-Asset Cheapest Asset (Lowest Z) 5 Best Moments ===')
for r in results[:5]:
    fwd_str = f"{r['fwdRet']:.2f}%" if r['fwdRet'] is not None else 'N/A'
    print(f"  t: {r['t']}, asset: {r['asset']}, z: {r['z']:.2f}, fwdRet: {fwd_str}")

print('=== Cross-Asset Cheapest Asset (Lowest Z) 5 Worst Moments ===')
for r in reversed(results[-5:]):
    fwd_str = f"{r['fwdRet']:.2f}%" if r['fwdRet'] is not None else 'N/A'
    print(f"  t: {r['t']}, asset: {r['asset']}, z: {r['z']:.2f}, fwdRet: {fwd_str}")
