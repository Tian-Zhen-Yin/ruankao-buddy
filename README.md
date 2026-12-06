# 软考搭子（`ruankao-buddy`）— 开源社区版

> 面向在职 IT 考生的软考高级（系统架构设计师）本地备考引擎、知识图谱与在线冲刺手册。  
> **在线免安装手册**：[https://tian-zhen-yin.github.io/ruankao-buddy/](https://tian-zhen-yin.github.io/ruankao-buddy/)

---

## 核心特性（Community Edition · Apache-2.0）

- **本地 Web 备考大厅**：学习概览、五维能力雷达、综合知识刷题、SM-2 间隔重复记忆熔炉、全真模拟、17 核考点知识图谱、记忆宫殿、学习报告与暗色模式。
- **内置精选种子题 + 自主导入题库**：内置约 30 道架构师核心种子题，支持按 [题库格式规范](./docs/question-bank-format.md) 导入个人 Markdown 题库。
- **零门槛静态冲刺手册**：包含 8 篇机考硬限范文、案例高频 34 卡、17 张核心理论卡、架构脑图与考前急救清单（`data/*.html`）。
- **机考论文字符数硬限检测**：确定性校验摘要 ≤ 300 字符、正文 ≤ 2500 字符与段落数量（本地纯函数，无需 API Key）。
- **基础 MCP 服务**：支持接入 WorkBuddy / Qoder / TRAE Work / ZCode 等 AI 宿主，提供抽题、判题、考点检索与论文字数硬限校验。

---

## 关于完整备考发行包（Pro）

开源社区版提供完整的本地备考引擎、精选种子题与公开冲刺手册，支持自行导入题库并配置个人模型使用。

如果你备考时间紧张、不想自己搜集整理全量题库与反复调教 AI，也可以了解开箱即用的 **[软考搭子完整备考包（Pro）](https://tian-zhen-yin.github.io/ruankao-buddy/#pro-upgrade)**——内置经过真题校准的全量结构化题库、原创深度解析与离线即用备考套件，并随本考季持续更新。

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
