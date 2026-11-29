#!/usr/bin/env python3
"""50画像更换 → 图鉴画像（484×700）

    cd /root/workspace && python3 工具/recrop_portraits.py

- 源图多为 1008×1008，按 242:350 居中裁切
- OFFSET 可按武将名单独设水平位置（0=最左 0.5=居中 1=最右）
- SKIP 里的保持原画像
"""
import os, re, glob
from PIL import Image

SRC = "/sdcard/Download/DSH-Go/率土UI素材/50画像更换"
OUT = "battle-ui/public/ui/portraits_hi"
DATA = "battle-ui/src/gamedata.ts"
TARGET = 242 / 350

EXPLICIT = {
    '汉荀彧': 'h794', '荀彧': 'h24',
    '汉貂蝉': 'h5',   '貂蝉': 'h337',
    '群吕布': 'h479',
    '魏司马懿': 'h472', '司马懿': 'h807',
}
SKIP = {'xp陆逊', 'xp周瑜'}
OFFSET = {
    '曹操': 0.06,
    '马谡': 0.54,
    '魏延': 0.16,
    '司马炎': 0.31,
    '刘徽': 0.31,
}

def main():
    src = open(DATA, encoding='utf-8').read()
    heroes = re.findall(r'"id":"([^"]+)","name":"([^"]+)"', src)
    name2ids = {}
    for hid, name in heroes:
        name2ids.setdefault(name, []).append(hid)

    os.makedirs(OUT, exist_ok=True)
    n = 0
    for f in sorted(glob.glob(SRC + "/*")):
        base = os.path.splitext(os.path.basename(f))[0]
        if base in SKIP:
            continue
        cand = base.replace("xp", "XP")
        hid = EXPLICIT.get(base) or (name2ids.get(cand) or [None])[0]
        if not hid:
            suff = [(nm, i) for nm, lst in name2ids.items() if nm.endswith(cand) for i in lst]
            hid = suff[0][1] if len(suff) == 1 else None
        if not hid:
            print("跳过（未匹配）:", base)
            continue

        im = Image.open(f).convert("RGB")
        w, h = im.size
        p = OFFSET.get(base, 0.5)
        if w / h > TARGET:
            nw = int(h * TARGET)
            x0 = max(0, min(w - nw, int((w - nw) * p)))
            im = im.crop((x0, 0, x0 + nw, h))
        else:
            nh = int(w / TARGET)
            y0 = (h - nh) // 2
            im = im.crop((0, y0, w, y0 + nh))
        im.resize((484, 700), Image.LANCZOS).save(f"{OUT}/{hid}.jpg", quality=86, optimize=True)
        n += 1
    print(f"完成 {n} 张 → {OUT}")

if __name__ == "__main__":
    main()
