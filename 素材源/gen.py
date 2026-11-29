#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
率土之滨 · 战报页生成器（独立版）

用法：
    python3 gen.py                      # 用同目录 config.json
    python3 gen.py my.json              # 用指定配置
    python3 gen.py my.json -o out.png   # 指定输出

依赖：Python 3.8+ / Pillow（pip install pillow）
素材：全部在 ./assets 与 ./portraits，路径都相对本脚本，可在任意目录运行。
"""

import json
import os
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

BASE = Path(__file__).resolve().parent
ASSETS = BASE / "assets"
PORTRAITS = BASE / "portraits"

# ────────────────────────── 全局常量（总规则） ──────────────────────────
CW, CH = 290, 618                 # 卡面
FX0, FX1 = 24, 266                # 卡框内容区左右
ART_TOP = 46
BAR_H = 69                        # 名字条原尺寸，绝不缩放
BAR_W = 232
INFO_TOP = 509
INFO_H = 76
DIV = INFO_TOP + INFO_H           # 585
BOT_H = 33                        # 宝物条
CH = DIV + BOT_H                  # 618

SIDE_COLOR = {"ally": (24, 42, 50, 176), "enemy": (64, 20, 22, 176)}
BLACK = (8, 8, 10, 255)

PAGE_W, PAGE_H = 1080, 2160
GAP = 35                          # 三卡列间距
X0 = (PAGE_W - 3 * CW - 2 * GAP) // 2

HP_CFG = {
    "blue": {"fill": (72, 141, 219), "track": (36, 71, 93), "tail": (21, 24, 31),
             "edge": (190, 250, 255)},
    "red": {"fill": (198, 88, 66), "track": (96, 52, 46), "tail": (30, 20, 22),
            "edge": (255, 210, 180)},
}

FONT_CANDIDATES = [
    "/system/fonts/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "C:/Windows/Fonts/msyh.ttc",
    "C:/Windows/Fonts/simhei.ttf",
    str(ASSETS / "font.ttf"),
]


def load_font(size):
    for p in FONT_CANDIDATES:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                continue
    return ImageFont.load_default()


def img(name):
    return Image.open(ASSETS / name).convert("RGBA")


def fit_art(path, w, h):
    """等比裁切居中"""
    im = Image.open(path).convert("RGB")
    a, target = im.width / im.height, w / h
    if a > target:
        nw = int(im.height * target)
        im = im.crop(((im.width - nw) // 2, 0, (im.width + nw) // 2, im.height))
    else:
        nh = int(im.width / target)
        im = im.crop((0, (im.height - nh) // 2, im.width, (im.height + nh) // 2))
    return im.resize((w, h), Image.LANCZOS).convert("RGBA")


# ────────────────────────── 卡面 ──────────────────────────
def build_card(card, side, cache):
    """card: dict(hero,name,faction,troop,cost,stars,awake,bp,loss,lv,plus)"""
    c = Image.new("RGBA", (CW, CH), (0, 0, 0, 0))

    # ① 立绘铺满内容区
    art = fit_art(PORTRAITS / card["hero"], FX1 - FX0, INFO_TOP - ART_TOP)
    c.alpha_composite(art, (FX0, ART_TOP))

    # ② 蟠龙名字条（232×69 原尺寸，压在立绘下沿）
    bar = cache["name_bar"]
    bw, bh = bar.size
    bx, by = FX0 + (FX1 - FX0 - bw) // 2, INFO_TOP - bh
    c.alpha_composite(bar, (bx, by))
    cy = by + 24 + (bh - 24) // 2

    # ③④ 信息区 + 宝物条
    d = ImageDraw.Draw(c)
    d.rectangle([FX0, INFO_TOP, FX1, DIV - 1], fill=SIDE_COLOR[side])
    c.alpha_composite(cache["treasure_242"], (FX0, DIV))

    # 阵营圆标
    badge = cache["badges"].get(card["faction"], cache["badges"]["群"]).resize((40, 40), Image.LANCZOS)
    c.alpha_composite(badge, (bx + 20 - 20, cy - 20))

    # 名字
    f_name = cache["f"][21]
    d.text((bx + bw // 2, cy - 1), card["name"], font=f_name, anchor="mm", fill=(245, 240, 232, 255))

    # 兵种菱
    troop = build_troop(card, cache)
    c.alpha_composite(troop, (bx + bw - 46 + 1, cy - 46 // 2 - 5))

    # 信息两行
    f_row = cache["f"][17]
    d.text((FX0 + 10, 510), f"兵力{card['bp']}", font=f_row, fill=(238, 234, 226, 255))
    d.text((FX1 - 10 - d.textlength(str(card["loss"]), font=f_row), 510),
           str(card["loss"]), font=f_row, fill=(228, 100, 92, 255))
    d.rectangle([FX0 + 10, 532, FX1 - 10, 536], fill=(28, 32, 36, 220))
    d.text((FX0 + 10, 542), f"Lv.{card['lv']}", font=f_row, fill=(238, 234, 226, 255))
    d.text((FX1 - 10 - d.textlength(f"+{card['plus']}", font=f_row), 542),
           f"+{card['plus']}", font=f_row, fill=(236, 232, 224, 255))
    d.rectangle([FX0 + 10, 564, FX1 - 10, 568], fill=(28, 32, 36, 220))

    # 卡框
    c.alpha_composite(cache["frame"], (0, 0))

    # 星级
    stars, awake = int(card.get("stars", 5)), int(card.get("awake", 0))
    ss, sp = 24, 4
    tot = stars * ss + (stars - 1) * sp
    sx = FX0 + (FX1 - FX0 - tot) // 2
    for i in range(stars):
        s = (cache["star_red"] if i < awake else cache["star_gold"]).resize((ss, ss), Image.LANCZOS)
        c.alpha_composite(s, (sx + i * (ss + sp), 52))
    return c


def build_troop(card, cache):
    """菱形 + 符号（对齐金边内沿）"""
    box = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
    dia = cache["diamond"]
    box.alpha_composite(dia)
    dbb = dia.getchannel("A").getbbox()
    inset = 6
    top, bot = dbb[1] + inset, dbb[3] - inset
    sym_file = cache["troops"].get(card["troop"])
    if sym_file is not None:
        sym = sym_file.copy()
        sym = sym.crop(sym.getchannel("A").getbbox())
        k = (bot - top) / sym.height
        sym = sym.resize((max(1, round(sym.width * k)), bot - top), Image.LANCZOS)
        box.alpha_composite(sym, (32 - sym.width // 2 - 3, top))
    td = ImageDraw.Draw(box)
    td.text((49, 47), str(card.get("cost", 3)), font=cache["f"][25], anchor="mm",
            fill=(230, 222, 206, 255), stroke_width=1, stroke_fill=(40, 14, 8, 255))
    return box.resize((46, 46), Image.LANCZOS)


# ────────────────────────── 兵力条 ──────────────────────────
def hp_bar(page, d, x0, x1, y, ratio, side, text, cache):
    bw, bh = x1 - x0, 42
    cfg = HP_CFG[side]
    tr = Image.new("RGBA", (bw, bh), cfg["track"] + (255,))
    ImageDraw.Draw(tr).rectangle([int(bw * 0.78), 0, bw, bh], fill=cfg["tail"] + (255,))
    page.alpha_composite(tr, (x0, y))

    fw = max(3, int((bw - 4) * ratio))
    fr = Image.new("RGBA", (fw, bh - 4), cfg["fill"] + (255,))
    frd = ImageDraw.Draw(fr)
    top = tuple(min(255, v + 45) for v in cfg["fill"])
    frd.line([(0, 0), (fw, 0)], fill=top + (255,), width=1)
    page.alpha_composite(fr, (x0 + 2, y + 2))

    ex = x0 + 2 + fw
    halo = Image.new("RGBA", (11, bh), (0, 0, 0, 0))
    hd = ImageDraw.Draw(halo)
    for i, a in ((0, 45), (1, 95), (2, 170), (3, 235), (4, 235), (5, 170), (6, 95), (7, 45), (8, 25), (9, 12), (10, 6)):
        hd.line([(i, 1), (i, bh - 1)], fill=cfg["edge"] + (a,))
    page.alpha_composite(halo, (ex - 4, y))

    d.line([(x0, y), (x1, y)], fill=(120, 150, 170, 70), width=1)
    f = cache["f"][21]
    d.text((x1 - d.textlength(text, font=f), y - 26), text, font=f, fill=(242, 240, 236, 255))


# ────────────────────────── 页面 ──────────────────────────
def pointed_label(d, cx, cy, text, font):
    tw = d.textlength(text, font=font)
    w, h, tip = tw + 64, 36, 16
    pts = [(cx - w / 2, cy - h / 2), (cx + w / 2 - tip, cy - h / 2), (cx + w / 2, cy),
           (cx + w / 2 - tip, cy + h / 2), (cx - w / 2, cy + h / 2), (cx - w / 2 + tip, cy)]
    d.polygon(pts, fill=(26, 22, 28, 205), outline=(150, 132, 96, 150))
    d.text((cx - tw / 2, cy - 13), text, font=font, fill=(226, 212, 186, 255))


def render(cfg):
    cache = {
        "frame": img("frame_panlong.png"),
        "name_bar": img("name_bar.png"),
        "diamond": img("troop_diamond.png"),
        "star_gold": img("star_gold.png"),
        "star_red": img("star_red.png"),
        "morale": img("morale.png"),
        "badges": {p.stem: Image.open(p).convert("RGBA") for p in (ASSETS / "badges").glob("*.png")},
        "troops": {p.stem: Image.open(p).convert("RGBA") for p in (ASSETS / "troops").glob("*.png")},
        "f": {},
    }
    for s in (17, 21, 23, 25, 26, 30):
        cache["f"][s] = load_font(s)

    # 宝物条：居中裁 763×104 → 242×33
    tre = img("treasure.png")
    crop = min(tre.width, int(tre.height * (FX1 - FX0) / BOT_H))
    x0 = (tre.width - crop) // 2
    cache["treasure_242"] = tre.crop((x0, 0, x0 + crop, tre.height)).resize(
        (FX1 - FX0, BOT_H), Image.LANCZOS)

    W, H = cfg.get("canvas", [PAGE_W, PAGE_H])
    page = img("bg.png").resize((W, H), Image.LANCZOS)
    d = ImageDraw.Draw(page)
    f_lab, f_btn = cache["f"][23], cache["f"][23]

    def cards_row(cards, side, y):
        for i, cd in enumerate(cards):
            page.alpha_composite(build_card(cd, side, cache), (X0 + i * (CW + GAP), y))

    def labels(y):
        for i, t in enumerate(("大营", "中军", "前锋")):
            pointed_label(d, X0 + i * (CW + GAP) + CW // 2, y, t, f_lab)

    def morale(y, text):
        page.alpha_composite(cache["morale"].resize((34, 34), Image.LANCZOS), (X0, y))
        d.text((X0 + 44, y + 2), text, font=f_lab, fill=(150, 230, 120, 255))

    BL, BR = X0 + 20, X0 + 3 * CW + 2 * GAP - 20     # 条比三卡略短

    enemy = cfg["enemy"]
    ally = cfg["ally"]

    hp_bar(page, d, BL, BR, 96, enemy.get("hp_ratio", 0.15), enemy.get("hp_side", "blue"),
           enemy.get("hp", "0/0"), cache)
    labels(176)
    cards_row(enemy["cards"], "enemy", 206)
    morale(850, enemy.get("morale", "士气高昂"))

    # 印章
    # 结果：win / lose / draw —— 决定中间结果背景 + 印章
    RESULT = {
        "win":  ("result_win.png",  "seal_win.png",  "胜"),
        "lose": ("result_lose.png", "seal_lose.png", "败"),
        "draw": ("result_draw.png", "seal_draw.png", "平"),
    }
    res = cfg.get("result", "win")
    res_bg_file, res_seal_file, _ = RESULT.get(res, RESULT["win"])

    # 结果背景条：2340×620 → 缩到页宽，压在中间带
    if res_bg_file and (ASSETS / res_bg_file).exists():
        rb = img(res_bg_file)
        rb = rb.resize((W, int(rb.height * W / rb.width)), Image.LANCZOS)
        page.alpha_composite(rb, (0, int(cfg.get("result_bg_y", 880))))

    seal = img(cfg.get("seal_image", res_seal_file)).convert("RGB").convert("RGBA")
    seal.putalpha(seal.convert("L").point(lambda v: min(255, int(v * 1.45))))
    sh = int(cfg.get("seal_height", 225))
    seal = seal.resize((int(seal.width * sh / seal.height), sh), Image.LANCZOS)
    page.alpha_composite(seal, (W // 2 - seal.width // 2, int(cfg.get("seal_y", 912))))

    hp_bar(page, d, BL, BR, 1168, ally.get("hp_ratio", 0.09), ally.get("hp_side", "red"),
           ally.get("hp", "0/0"), cache)
    labels(1246)
    cards_row(ally["cards"], "ally", 1276)
    morale(1922, ally.get("morale", "士气高昂"))

    for i, t in enumerate(cfg.get("buttons", ["战报", "统计", "阵容详情"])):
        bx = 40 + i * 340
        d.rounded_rectangle([bx, 1985, bx + 300, 2043], radius=4, fill=(236, 232, 224, 240))
        tw = d.textlength(t, font=f_btn)
        d.text((bx + 150 - tw / 2, 1995), t, font=f_btn, fill=(36, 32, 30, 255))

    return page.convert("RGB")


def main():
    args = [a for a in sys.argv[1:]]
    out = None
    if "-o" in args:
        i = args.index("-o")
        out = args[i + 1]
        args = args[:i] + args[i + 2:]
    cfg_path = Path(args[0]) if args else BASE / "config.json"
    cfg = json.loads(Path(cfg_path).read_text(encoding="utf-8"))
    page = render(cfg)
    out = Path(out) if out else BASE / cfg.get("output", "战报页.png")
    page.save(out)
    print(f"已生成: {out}  ({page.width}x{page.height})")


if __name__ == "__main__":
    main()
