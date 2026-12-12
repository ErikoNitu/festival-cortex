"""Extract the venue GeoJSON embedded in a saved copy of the official Nibiru map page.

Usage: python twin/tools/extract_official_map.py "<saved page>_files/<widget bundle>.js"
Writes data/map/local/ and frontend/explore/octa/local/nibiru-official.geojson (both gitignored: the data is the
festival's, not ours). The widget bundle is the .js file that contains "nibiru-widget__map".
"""
import collections
import json
import re
import sys

s = open(sys.argv[1], encoding='utf-8', errors='replace').read()
feats = []
# each feature literal: {type:"Feature",properties:{...},geometry:{type:"...",coordinates:...}}
for m in re.finditer(r'properties:\{', s):
    i = m.start()
    # walk back to the opening brace of the feature object
    j = s.rfind('{', 0, i)
    depth = 0; k = j
    while k < len(s):
        c = s[k]
        if c == '{': depth += 1
        elif c == '}':
            depth -= 1
            if depth == 0: break
        elif c == '"':
            k = s.index('"', k + 1)
            while s[k-1] == '\\': k = s.index('"', k + 1)
        k += 1
    lit = s[j:k+1]
    if 'geometry:' not in lit: continue
    js = re.sub(r'([{,])\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:', r'\1"\2":', lit)
    js = js.replace('!0', 'true').replace('!1', 'false')
    try: feats.append(json.loads(js))
    except Exception as e: pass

out = json.dumps({"type": "FeatureCollection", "features": feats})
for path in ("data/map/local/nibiru-official.geojson", "frontend/explore/octa/local/nibiru-official.geojson"):
    open(path, "w").write(out)
print(len(feats), "features:", dict(collections.Counter(f["properties"].get("kind") for f in feats)))
