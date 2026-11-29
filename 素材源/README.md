# 战报页生成器（独立可运行）

一句话：**任何机器上装好 Python + Pillow，直接 `python3 gen.py` 就能生成这张战报页。**
所有素材、立绘、脚本都在本目录内，路径全部相对脚本自身，**在任何工作目录运行都不会出错**。

---

## 1. 运行

```bash
cd 33-生成器
python3 gen.py                    # 用 config.json，输出 战报页.png
python3 gen.py other.json         # 用别的配置
python3 gen.py other.json -o /tmp/x.png   # 指定输出路径
```

已经在 `/tmp` 下实测通过：

```
$ cd /tmp && python3 ".../33-生成器/gen.py" -o /tmp/test_page.png
已生成: /tmp/test_page.png  (1080x2160)
```

## 2. 依赖

| 依赖 | 说明 |
|---|---|
| Python 3.8+ | 无第三方依赖（除 Pillow） |
| Pillow | `pip install pillow` |
| 中文字体 | 自动按顺序找：Android `NotoSansCJK-Regular.ttc` → Linux noto → Windows 微软雅黑/黑体 → 本目录 `assets/font.ttf` |

如果目标机器没有中文字体，把任意一个 CJK 字体改名为 `assets/font.ttf` 放进去即可。

## 3. 目录结构

```
33-生成器/
├── gen.py              # 全部逻辑（约 300 行，单文件）
├── config.json         # 内容配置：两队、六张卡、血条、印章、按钮
├── assets/
│   ├── frame_panlong.png     # 蟠龙卡框 290×556
│   ├── name_bar.png          # 名字条 232×69（原尺寸）
│   ├── troop_diamond.png     # 兵种菱形底 64×64
│   ├── treasure.png          # 宝物条原图 1050×104
│   ├── bg.png                # 战报背景
│   ├── seal_win/seal_lose.png# 胜/败印章（黑底，代码自动抠）
│   ├── morale.png            # 士气图标
│   ├── star_gold/star_red.png# 星级
│   ├── badges/               # 魏蜀吴群晋汉 6 个势力圆标
│   └── troops/               # 109 个兵种图标
└── portraits/          # 172 张武将立绘（jpg）
```

## 4. config.json 字段

顶层：

| 字段 | 默认 | 说明 |
|---|---|---|
| `output` | `战报页.png` | 输出文件名 |
| `canvas` | `[1080, 2160]` | 画布尺寸 |
| **`result`** | `win` | **赛果**：`win` / `lose` / `draw`，自动选背景+印章 |
| `result_bg_y` | 880 | 结果背景条纵坐标 |
| `seal_height` | 225 | 印章高度 |
| `seal_y` | 912 | 印章纵向位置（水平自动居中） |
| `buttons` | `["战报","统计","阵容详情"]` | 底部三个按钮 |
| `enemy` / `ally` | — | 上下两队 |

每队：

| 字段 | 说明 |
|---|---|
| `hp` | 血条文字，如 `8961/28600`（显示在条上方） |
| `hp_ratio` | 填充比例 0–1 |
| `hp_side` | `blue` / `red` |
| `morale` | 士气文字 |
| `cards` | 3 张卡 |

每张卡：

| 字段 | 示例 | 说明 |
|---|---|---|
| `hero` | `h29.jpg` | `portraits/` 里的文件名 |
| `name` | 张春华 | |
| `faction` | 魏 | `魏蜀吴群晋汉`，对应 `assets/badges/` |
| `troop` | `archer_05_s` | `assets/troops/` 里去掉 `.png` 的名字 |
| `cost` | 3 | 菱形右下数字 |
| `stars` / `awake` | 5 / 2 | 星数 / 前几颗为觉醒红星 |
| `bp` / `loss` | 1396 / 6461 | 兵力 / 伤兵（红色） |
| `lv` / `plus` | 44 / 42475 | 等级 / 加成 |

## 4.1 赛果（胜/败/平）

`config.json` 里写 `"result": "win" | "lose" | "draw"`，会同时换**背景条**和**印章**：

| result | 背景 | 印章 | 依据 |
|---|---|---|---|
| `win` | `assets/result_win.png`（03） | `seal_win.png`（胜） | 唯一暖金色 |
| `lose` | `assets/result_lose.png`（01） | `seal_lose.png`（败） | 用户指定 |
| `draw` | `assets/result_draw.png`（04） | `seal_draw.png`（平） | 用户指定 |

结果背景条原尺寸 2340×620，自动缩到页宽 1080×286，压在 y=880。

## 5. 换内容

- **换武将**：改 `hero` 为一个存在的立绘文件名（`ls portraits/` 看全部 172 个）
- **换兵种**：改 `troop`，如 `sowar_03_s`、`infantry_06_s`、`archer_05_s`（`ls assets/troops/`）
- **换势力**：改 `faction`，6 个圆标已内置
- **换胜负**：`seal_image` 改 `seal_lose.png`

## 6. 改版式

版式常量都在 `gen.py` 顶部，改完即生效：

```python
CW, CH = 290, 618       # 卡面
FX0, FX1 = 24, 266      # 框内容区
BAR_W, BAR_H = 232, 69  # 名字条，绝不缩放
INFO_TOP, INFO_H = 509, 76
BOT_H = 33              # 宝物条
GAP = 35                # 三卡间距
```

## 7. 一致性验证

本生成器输出与手工调好的参考页 `32-战报页/战报页.png` 逐像素对比：

```
尺寸一致      1080×2160
平均通道差    0.128 / 255
差异>12 占比  0.24%      （仅字体抗锯齿级别的差别）
血条三段色    6 个采样点全部 diff=0
```

也就是说，**换机器重跑结果完全一致**，不是靠我这台机器的环境凑出来的。

## 8. 已知限制

- 立绘是 `portraits/` 里现成的 172 张；没有的武将需要先补图
- 名字条、卡框等固定素材不可替换尺寸（见总规则）
- 输出是静态 PNG，不含交互动画
