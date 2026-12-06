<div align="center">

# ⚔️ 软考搭子（ruankao-buddy）· 系统架构设计师备考指挥中心

**面向在职 IT 考生的软考高级「系统架构设计师」本地备考引擎、知识图谱与零门槛在线冲刺手册**

[![CI](https://github.com/Tian-Zhen-Yin/ruankao-buddy/actions/workflows/ci.yml/badge.svg)](https://github.com/Tian-Zhen-Yin/ruankao-buddy/actions/workflows/ci.yml)
[![Pages](https://github.com/Tian-Zhen-Yin/ruankao-buddy/actions/workflows/pages.yml/badge.svg)](https://tian-zhen-yin.github.io/ruankao-buddy/)
[![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

[**📘 零门槛在线备考手册（免安装直读）**](https://tian-zhen-yin.github.io/ruankao-buddy/) ·
[**🚀 1 分钟本地启动**](#-1-分钟极速启动) ·
[**🔌 接入 AI 宿主（MCP）**](#-接入-ai-宿主基础-mcp) ·
[**📥 导入自定义题库**](#-导入你的个人题库) ·
[**💬 提交反馈 / 共建**](https://github.com/Tian-Zhen-Yin/ruankao-buddy/issues)

</div>

---

## 🖼️ 产品界面预览

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/community-dashboard.png" alt="本地备考大厅与五维能力画像" width="100%"/><br/>
      <sub><b>⚔️ 今日学习 · 备考大厅</b>（五维能力雷达 · 每日任务 · RPG 激励）</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/community-memory-palace.png" alt="论文记忆宫殿空间背诵" width="100%"/><br/>
      <sub><b>🏛️ 论文 · 记忆宫殿</b>（S 形巡游动线 · 空间化考点背诵）</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/community-char-limit.png" alt="机考论文字符数硬限检测" width="100%"/><br/>
      <sub><b>📏 机考字数硬限检测</b>（摘要 ≤300 / 正文 ≤2500 · 本地纯函数免 Key）</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/community-case-study.png" alt="案例分析专项演练与考频洞察" width="100%"/><br/>
      <sub><b>🧩 案例分析 · 下午场实战</b>（专项演练 · 四步做题法 · 真题考频速查）</sub>
    </td>
  </tr>
</table>

---

## ✨ 为什么做这个项目？

备考**软考高级·系统架构设计师**时，在职考生常见三大痛点：
1. **刷题枯燥难坚持**：缺少正反馈，错题刷完就忘，不知道自己真正薄弱在哪个知识域。
2. **机考论文容易踩硬坑**：机考输入框有严格字数限制（摘要 ≤ 300 字符、正文 ≤ 2500 字符），且命题重心从“列举概念”转向“结合真实项目的架构权衡与落地”。
3. **备考资料过于碎片化**：综合知识、案例分析、论文范文、高频专题散落在各种 PDF 里，通勤路上很难高效翻看。

于是我用 **TypeScript + SQLite + SM-2 间隔重复 + RPG 游戏化** 搭建了 **软考搭子（ruankao-buddy）** 本地备考引擎，并配套打磨了一套覆盖三科的在线冲刺手册，将开源社区版与全套公开手册基于 **Apache-2.0** 协议开放，希望能帮更多考友少走弯路、一次上岸！

---

## 🎯 两种打开方式（双轨设计）

### 方式一：📘 零门槛在线备考手册（手机 / 电脑点开即用）

无需安装任何环境，直接访问 👉 **[https://tian-zhen-yin.github.io/ruankao-buddy/](https://tian-zhen-yin.github.io/ruankao-buddy/)**（支持夜间模式、字号缩放、进度本地保存与自定义考试倒计时）：

| 科目 / 模块 | 直达页面 | 核心内容 |
| :--- | :--- | :--- |
| **✍️ 论文武器库** | [论文冲刺总集](https://tian-zhen-yin.github.io/ruankao-buddy/sprint.html) · [8 篇硬限范文](https://tian-zhen-yin.github.io/ruankao-buddy/essays.html) · [移动端背诵卡](https://tian-zhen-yin.github.io/ruankao-buddy/recite.html) · [六段式骨架](https://tian-zhen-yin.github.io/ruankao-buddy/backbone.html) · [15 服务架构图](https://tian-zhen-yin.github.io/ruankao-buddy/arch.html) | 机考字数硬限终稿范文、17 张核心理论背诵卡、摘要与正文结构骨架、交卷核查清单 |
| **🧩 案例分析** | [案例高频 34 卡](https://tian-zhen-yin.github.io/ruankao-buddy/case-drills.html) · [Redis 专项精练](https://tian-zhen-yin.github.io/ruankao-buddy/redis-drill.html) · [案例考点脑图](https://tian-zhen-yin.github.io/ruankao-buddy/case-mindmap.html) | 下午场高频问答卡片、Redis 缓存与持久化专项、案例知识全景脑图 |
| **📖 综合知识与急救** | [17 核核心理论](https://tian-zhen-yin.github.io/ruankao-buddy/core-knowledge.html) · [选择题全景脑图](https://tian-zhen-yin.github.io/ruankao-buddy/arch-mindmap.html) · [考前一小时急救](https://tian-zhen-yin.github.io/ruankao-buddy/final-hour.html) | 三档考频知识图谱、交互缩放检索、考前终极速览 |

### 方式二：💻 本地 Web 备考大厅 + 基础 MCP 服务

零外部数据库依赖（内置 SQLite 文件库，数据完全留存本地），支持自定义模型与题库导入：
- **本地 Web 备考大厅**：学习概览、五维能力雷达、综合知识刷题、SM-2 间隔重复记忆熔炉、全真模拟、17 核考点知识图谱、论文记忆宫殿、学习报告与暗色模式。
- **机考论文字符数硬限检测**：本地纯函数确定性校验摘要 ≤ 300 字符、正文 ≤ 2500 字符与段落数量，无需配置 API Key。
- **基础 MCP 服务**：支持接入 WorkBuddy / Qoder / TRAE Work / ZCode 等 AI 宿主，提供抽题、判题、考点检索与论文字数硬限校验。

---

## 🚀 1 分钟极速启动

环境要求：**Node.js ≥ 24.15.0** 与 **pnpm**。

```bash
# 1. 克隆仓库
git clone https://github.com/Tian-Zhen-Yin/ruankao-buddy.git
cd ruankao-buddy

# 2. 安装依赖并构建
pnpm install
pnpm build

# 3. 启动本地 Web 备考大厅（默认 http://127.0.0.1:18080）
node packages/cli/dist/cli.js serve
```

> 可在 Web 界面右上角「设置」中配置兼容 OpenAI 协议的模型（DeepSeek / 智谱 / 豆包 / 本地 Ollama 等），未配置 API Key 时刷题、SM-2 错题复习、记忆宫殿与字数硬限检测等本地功能均可正常使用。

---

## 🔌 接入 AI 宿主（基础 MCP）

社区版内置轻量 MCP Server，可一键导出主流 AI 编程宿主的配置文件：

```bash
# 导出宿主 MCP 配置（支持 qoder / workbuddy / trae / zcode 等）
node packages/cli/dist/cli.js print-config --host qoder
node packages/cli/dist/cli.js print-config --host workbuddy
```

---

## 📥 导入你的个人题库

系统内置约 30 道架构师核心种子题（含选择/案例/论文示例）与 17 核知识图谱。如需导入自己整理的题库，请参考：

- 📖 **[标准化题库导入指南（docs/question-bank-format.md）](docs/question-bank-format.md)**
- 📄 **[示例题库文件（content/sample-bank/10-architecture-styles.md）](content/sample-bank/10-architecture-styles.md)**

---

## 📂 项目结构

```text
ruankao-buddy/
├── packages/
│   ├── core/              # 领域引擎（刷题、SM-2 记忆曲线、RPG 激励、字数硬限检测）
│   ├── db/                # 本地 SQLite 数据层与冷启动种子包
│   ├── charts/            # 考频与能力图谱数据计算
│   ├── server/            # 本地 HTTP API 与 Web 静态资源服务
│   ├── mcp-lite/          # 社区版轻量 MCP Server
│   └── cli/               # 统一命令行入口（serve / print-config）
├── web/                   # 本地 Web 备考大厅前端
├── data/                  # 零门槛离线 HTML 冲刺手册
├── docs-site/             # GitHub Pages 在线手册入口页
├── content/               # 公开论文素材、提示词模板与示例题库
└── docs/                  # 题库格式规范与界面截图
```

---

## 📦 关于完整备考发行包（Pro）

开源社区版提供完整的本地备考引擎、精选种子题与公开冲刺手册，永久基于 Apache-2.0 免费开源，支持自行导入题库并配置个人模型使用。

> 💡 如果你备考时间紧张、不想自己搜集整理全量题库与反复调教 AI，也可以了解开箱即用的 **[软考搭子完整备考包（Pro）](https://tian-zhen-yin.github.io/ruankao-buddy/#pro-upgrade)**——内置经过真题校准的全量结构化题库、原创深度解析与离线即用备考套件，一次买断并享本考季持续更新。

---

## ⚠️ 合规与免责声明

- 本项目为作者备考软考系统架构设计师期间自行开发的学习工具与原创备考笔记汇总，**不内置任何受版权保护的商业题库或培训机构付费原题**。
- 当前版本定位为**个人本地自部署学习应用**（未内置多用户鉴权）；若部署在公网服务器，建议在反向代理层开启访问控制。
- 如发现内容存在疏漏、错别字或潜在版权争议，欢迎提交 [Issue](https://github.com/Tian-Zhen-Yin/ruankao-buddy/issues) 告知，我会第一时间核查处理。

---

## 🤝 参与贡献 & 支持项目

欢迎所有软考考友与技术同行一起完善这个项目！你可以：
- 给仓库点一个 **⭐ Star**，让更多备考系统架构设计师的朋友看到这份免费手册；
- 在 [Issues](https://github.com/Tian-Zhen-Yin/ruankao-buddy/issues) 分享你的备考经验、功能建议或反馈问题；
- 参考 [CONTRIBUTING.md](CONTRIBUTING.md) 提交 PR（代码优化、原创解析、论文/案例纠错都非常欢迎）。

本项目基于 [Apache License 2.0](LICENSE) 协议开源。祝你备考顺利，一次通关！🎉
