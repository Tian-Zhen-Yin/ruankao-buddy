# 软考搭子（`ruankao-buddy`）— 开源社区版

> 面向在职 IT 考生的软考高级（系统架构设计师）本地备考引擎、知识图谱与在线冲刺手册。  
> **在线免安装手册**：[https://tian-zhen-yin.github.io/ruankao-buddy/](https://tian-zhen-yin.github.io/ruankao-buddy/)

---

## 核心特性（Community Edition · Apache-2.0）

- **新版 10 项 Web 备考大厅**：学习概览、五维能力雷达、综合知识刷题、SM-2 间隔重复记忆熔炉、全真模拟、17 核考点知识图谱、学习报告与暗色模式。
- **内置精选种子题 + 自主导入题库**：内置约 30 道架构师核心种子题，支持按 [题库格式规范](./docs/question-bank-format.md) 导入个人 Markdown 题库。
- **零门槛静态冲刺手册**：包含 8 篇机考硬限范文、案例高频 34 卡、17 张核心理论卡、架构脑图与考前急救清单（`data/*.html`）。
- **机考论文字符数硬限检测**：确定性校验摘要 ≤ 300 字符、正文 ≤ 2500 字符与段落数量（本地纯函数，无需 API Key）。
- **Lite MCP（4 个基础工具）+ 1 个体验 Skill**：支持接入 WorkBuddy / Qoder / TRAE Work / ZCode 等 AI 宿主（提供抽题、提交判题、考点查询、字数硬限检测）。

---

## Community 开源版 vs Pro 商业版

| 能力维度 | Community 开源版（本仓库） | Pro 完整版（商业发行包） |
| :--- | :--- | :--- |
| **Web 界面与基础引擎** | 新版 10 项 UI、刷题、SM-2 记忆熔炉、RPG 激励、知识图谱 | 完全一致 |
| **静态冲刺手册** | 全部公开静态手册（范文、案例 34 卡、脑图、核心理论卡） | 同左，且与刷题/错题闭环打通 |
| **题库与解析** | ~30 道精选种子题 + 自定义 Markdown 导入 | 全量结构化真题与原创深度解析 / 考频标定 / 错因标签 |
| **论文工作台与批改** | 考频洞察 + 机考 300/2500 字数硬限纯函数检测 | 三轨访谈建唯一项目事实卡、跨题数字口径校验、四维分档与硬伤封顶批改、版本化草稿库 |
| **案例分析** | 静态考纲/脑图 + 基础案例刷题 | 逐小问演练轨迹、稳拿/深水陷阱判定、四选二选题准确率、Top 错因追踪 |
| **弹性周计划** | 传统 AI 计划（需自配 Key / Ollama） | 反内卷弹性周计划（断档无痛重排 + 每周 2 张休息护盾） |
| **AI 宿主套件（MCP + Skill）** | Lite MCP（4 个基础工具）+ 1 个体验 Skill | 完整全量 MCP + 10 个专科 Skill + 评分锚点/去 AI 味风格指南 + 5 MB 离线一键包 |

👉 了解 Pro 完整版与升级方式：[https://tian-zhen-yin.github.io/ruankao-buddy/#pro-upgrade](https://tian-zhen-yin.github.io/ruankao-buddy/#pro-upgrade)

---

## 快速开始（Node.js ≥ 24.15.0）

```bash
# 1. 安装依赖并构建
pnpm install
pnpm build

# 2. 启动本地 Web 大厅（默认 http://127.0.0.1:18080）
node packages/cli/dist/cli.js serve

# 3. 导出宿主 MCP 配置（以 WorkBuddy / Qoder 为例）
node packages/cli/dist/cli.js print-config --host qoder
node packages/cli/dist/cli.js print-config --host workbuddy
```

## 开源协议

本仓库全部代码与公开文档采用 [Apache-2.0](./LICENSE) 协议开源。
