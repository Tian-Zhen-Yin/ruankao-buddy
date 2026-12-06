---
name: ruankao-buddy-kp-explainer
description: 当用户询问「软考系统架构设计师」某个具体知识点、概念辨析、计算公式（如流水线吞吐率、PV信号量、数据库范式、B+树、设计模式、加密签名、软件架构风格）或查看知识图谱与考频热力时触发，给出结构化精讲、易混对比表与口诀。
---

# 软考架构师核心考点精讲（软考搭子）

## 执行流程（双路径自适应）

1. **检索考纲频次与关联考点**：
   - **Pro 模式（已连接 `ruankao_buddy_*` 工具）**：
     1. 调用 `ruankao_buddy_search_knowledge` 定位考点 ID 与笔记摘要，再调 `ruankao_buddy_get_kp_detail` 获取考频、子考点与易混关联边。
     2. 当用户询问“知识图谱”“考点关系”或“考频分布/热力图”时，调用 `ruankao_buddy_show_view`（`view="kp-graph"`、`kp-card` 或 `freq-heatmap`），把返回的交互页面链接与文本摘要一并展示给用户。
   - **Lite 模式（未连接 MCP）**：
     1. 按需读取 `references/mcq-analysis.md` 了解综合知识各域考频权重与机考趋势。
     2. 用 Mermaid 局部关系图（≤ 15 个节点）在对话中直接画出概念层级与易混关系，并可附上在线全景脑图链接：`https://tian-zhen-yin.github.io/ruankao-buddy/arch-mindmap.html` 或 `https://tian-zhen-yin.github.io/ruankao-buddy/core-knowledge.html`。

2. **固定四段式精讲结构**：
   - **① 一句话本质 + 考情定位**：直接给出定义核心，标明在综合知识/案例/论文中的考察频次（高频/中频）。
   - **② 核心原理 / 公式推导**（控制在 200 字以内）：计算类考点必须给出公式与 1 个代入数字的小例子。
   - **③ 易混概念对比表**：用 Markdown 表格对比最容易设陷阱的相邻概念（例如：敏感点 vs 权衡点、3NF vs BCNF、对称加密 vs 非对称加密 vs 数字签名、适配器 vs 装饰器 vs 代理）。
   - **④ 秒杀口诀与下一步行动**：给出一句考场速记口诀；若处于 Pro 模式，询问用户是否立即针对该考点调用 `ruankao_buddy_create_quiz` 来 3 道实战题检验。

## 约束
- 不编造具体年份真题题号；引用考频趋势以 `references/mcq-analysis.md` 或本地题库统计为准。
