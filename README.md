# 率土模拟器

《率土之滨》风格的战斗模拟器：确定性引擎 + 移动端网页 UI + 逐条战报。

- **引擎**：同种子可复现，每场战斗按回合 / 行动 / 阶段展开
- **战报**：时间顺序逐条记录，支持伤害细节展开
- **图鉴**：175 名武将、648 条战法、陈寿特性卡
- **Demo**：手动推演，逐步操作

> 本项目仅供学习研究。游戏素材版权归网易 / 方正所有，未包含在仓库中。

## 素材准备（必须）

仓库不含游戏素材，构建前需自行放入：

```
battle-ui/public/ui/
├── portraits/      武将立绘   <id>.jpg
├── portraits_hi/   高清立绘（可选）
├── troops/         兵种图标
├── badges/         势力图标
├── gal/            卡框、星级、统率牌
├── traits/         陈寿特性卡
├── skill/          战法图标
├── gear/           宝物图标
├── fonts/          FZLBJW 字体（woff2）
└── bg/ frame_panlong.png 等界面图
```

武将 ID 采用 `0001`–`0175` 编号，立绘文件名需与之一致。

## 运行

```bash
cd battle-ui
npm install
npm run dev        # 开发
npm run build      # 构建到 dist/
npm run preview    # 预览构建结果
bash start.sh      # 一键启停预览（默认 127.0.0.1:4173）
```

页面：

| 页面 | 路径 |
|---|---|
| 主应用 | `/` |
| 手动推演 | `/demo.html` |
| 武将图鉴 | `/gallery.html` |

## 目录

```
battle-ui/src/engine/   引擎核心（battle.ts、patches.ts、skilldata.ts）
battle-ui/src/demo/     手动推演
battle-ui/src/Gallery.tsx 武将图鉴
battle-ui/public/ui/    素材目录（空，需自备）
文档/                    规则、状态分类、审计报告、调研
数据/                    武将 / 战法源数据与导出
工具/                    数据生成脚本
素材源/                  素材生成脚本（不含素材本体）
```

## 关键约定

- 战报按时间顺序，不写前置汇总标题
- 状态冲突四类：任意类型不叠加 / 数值替换 / 同类型不叠加 / 永不冲突
- 属性 = 基础 + 成长×(等级−1) + 自由点
- 数值写法：0~9 为分数（1.2 = 120%），≥10 为百分数（30 = 30%）
- 随机种子默认随机，结果里展示，可同种子复跑

## 许可

- **代码**：MIT（见 [LICENSE](LICENSE)）
- **名称、文案、立绘、图标、字体、数据表**：版权归权利人，不适用 MIT（见 [NOTICE.md](NOTICE.md)）
