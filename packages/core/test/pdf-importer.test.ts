import { describe, expect, it } from "vitest";
import { createRuankaoBuddyDb } from "@ruankao-buddy/db";
import {
  classifyQuestionDomain,
  importStructuredQuestionsToDb,
  parseBatchImportText,
  parseQuestionsFromText
} from "../src/pdf-importer.js";

describe("pdf-importer rule parser and batch import", () => {
  it("parses inline answers, multi-option lines, and trailing answer sheet", () => {
    const sampleText = `
2024年下半年系统架构设计师真题

1. 在 ATAM 评估过程中，同时提升可用性但降低一致性的决策称为？
A. 风险点   B. 非风险点
C. 敏感点   D. 权衡点
答案：D
解析：权衡点是指同时影响多个质量属性的架构决策。

2、以下关于数据库事务 ACID 特性的描述，正确的是？
A. 原子性保证事务不可分割
B. 一致性仅靠锁机制实现
C. 隔离性允许脏读
D. 持久性在内存断电后失效

参考答案：
2. A
`;
    const { questions, warnings } = parseQuestionsFromText(sampleText, "2024-exam.pdf");
    expect(warnings).toEqual([]);
    expect(questions).toHaveLength(2);

    expect(questions[0]!.domainName).toBe("架构设计");
    expect(questions[0]!.options).toEqual(["风险点", "非风险点", "敏感点", "权衡点"]);
    expect(questions[0]!.answer).toBe("D");
    expect(questions[0]!.analysis).toContain("权衡点");

    expect(questions[1]!.domainName).toBe("数据库技术");
    expect(questions[1]!.options).toHaveLength(4);
    expect(questions[1]!.answer).toBe("A");
  });

  it("classifies domains by keywords with fallback", () => {
    expect(classifyQuestionDomain("TCP 三次握手与子网划分")).toBe("计算机网络");
    expect(classifyQuestionDomain("RSA 非对称加密与数字签名")).toBe("系统安全");
    expect(classifyQuestionDomain("未知通用概念题")).toBe("架构设计");
  });

  it("parses JSON array, JSONL, and Markdown in parseBatchImportText and deduplicates in DB", () => {
    const jsonArr = JSON.stringify([
      {
        domainName: "架构设计",
        stem: "测试批量导入题干 1",
        options: ["A选项", "B选项", "C选项", "D选项"],
        answer: "B",
        analysis: "解析 1"
      }
    ]);
    const parsedArr = parseBatchImportText(jsonArr);
    expect(parsedArr).toHaveLength(1);
    expect(parsedArr[0]!.answer).toBe("B");

    const jsonl =
      `{"domainName":"数据库技术","stem":"测试 JSONL 题干","options":["1","2","3","4"],"answer":"C"}\n` +
      `{"domainName":"设计模式","stem":"测试 JSONL 题干 2","options":["1","2","3","4"],"answer":"A"}`;
    expect(parseBatchImportText(jsonl)).toHaveLength(2);

    const db = createRuankaoBuddyDb({ dbPath: ":memory:" });
    try {
      const first = importStructuredQuestionsToDb(db.sqlite, parsedArr);
      expect(first.imported).toBe(1);
      expect(first.skippedDuplicates).toBe(0);

      const second = importStructuredQuestionsToDb(db.sqlite, parsedArr);
      expect(second.imported).toBe(0);
      expect(second.skippedDuplicates).toBe(1);
    } finally {
      db.close();
    }
  });
});
