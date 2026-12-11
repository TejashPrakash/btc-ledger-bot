import gzip
import json
import math

by_asset = {}
for asset in ['ETH', 'SOL', 'RAY']:
    path = f'C:/Make Fun/work/kits/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4-kit/dataset/candles/{asset}.ndjson.gz'
    with gzip.open(path, 'rt') as f:
        by_asset[asset] = [json.loads(line) for line in f if line.strip()]

for asset in ['ETH', 'SOL', 'RAY']:
    list_c = by_asset[asset]
    print(f'--- {asset} ---')
    closes = []
    results = []
    for i, c in enumerate(list_c):
        close_num = float(c['c'])
        closes.append(close_num)
        if len(closes) > 20:
            closes.pop(0)
        if len(closes) == 20:
            mean = sum(closes) / 20.0
            variance = sum((x - mean) ** 2 for x in closes) / 20.0
            std = math.sqrt(variance)
            z = (close_num - mean) / std if std > 0 else 0.0
            
            fwd_ret = None
            if i + 3 < len(list_c):
                future_close = float(list_c[i + 3]['c'])
                fwd_ret = (future_close - close_num) / close_num * 100.0
            results.append({'t': c['t'], 'close': close_num, 'z': z, 'fwdRet': fwd_ret})
            
    results.sort(key=lambda x: x['z'])
    print('5 best entry moments (lowest z):')
    for r in results[:5]:
        fwd_str = f"{r['fwdRet']:.2f}%" if r['fwdRet'] is not None else 'N/A'
        print(f"  t: {r['t']}, z: {r['z']:.2f}, fwdRet: {fwd_str}")
    print('5 worst entry moments (highest z):')
    for r in reversed(results[-5:]):
        fwd_str = f"{r['fwdRet']:.2f}%" if r['fwdRet'] is not None else 'N/A'
        print(f"  t: {r['t']}, z: {r['z']:.2f}, fwdRet: {fwd_str}")
