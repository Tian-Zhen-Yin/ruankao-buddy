import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

export interface KnowledgeSearchHit {
  type: "kp" | "paper" | "note";
  id: string;
  title: string;
  snippet: string;
  uri: string;
  score: number;
}

interface IndexedDoc {
  type: "kp" | "paper" | "note";
  id: string;
  title: string;
  body: string;
  uri: string;
}

function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens = new Set<string>();
  const words = lower.match(/[a-z0-9_+.-]{2,}/g) ?? [];
  for (const w of words) tokens.add(w);
  const cjkSeqs = lower.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const seq of cjkSeqs) {
    if (seq.length === 1) {
      tokens.add(seq);
    } else {
      for (let i = 0; i < seq.length - 1; i++) {
        tokens.add(seq.slice(i, i + 2));
      }
    }
  }
  return Array.from(tokens);
}

export class KpService {
  private indexBuilt = false;
  private docs: IndexedDoc[] = [];
  private inverted = new Map<string, Set<number>>();

  constructor(
    private readonly db: DatabaseSync,
    private readonly contentDirs: { papersDir?: string; notesDir?: string } = {}
  ) {}

  getTree() {
    const subjRows = this.db
      .prepare(
        `SELECT q.kp_node_id AS kpId, p.subject AS subj, COUNT(*) AS c
         FROM questions q
         JOIN exam_papers p ON q.paper_id = p.id
         WHERE q.kp_node_id IS NOT NULL
         GROUP BY q.kp_node_id, p.subject`
      )
      .all() as Array<{ kpId: number; subj: string | null; c: number }>;

    const subjMap = new Map<number, [number, number]>();
    for (const r of subjRows) {
      const pair = subjMap.get(r.kpId) ?? [0, 0];
      if (r.subj && r.subj.includes("分析师")) pair[1] += r.c;
      else pair[0] += r.c;
      subjMap.set(r.kpId, pair);
    }

    const rows = this.db.prepare("SELECT * FROM kp_nodes ORDER BY id ASC").all() as Array<{
      id: number;
      name: string;
      parent_id: number | null;
      is_parent: number;
      freq: string;
      essence: string | null;
      question_count: number;
    }>;

    const nodes = rows.map((k) => {
      const [archCount, analystCount] = subjMap.get(k.id) ?? [0, 0];
      return {
        id: k.id,
        name: k.name,
        parentId: k.parent_id,
        isParent: Boolean(k.is_parent),
        freq: k.freq,
        questionCount: k.question_count,
        hasEssence: Boolean(k.essence && k.essence.length > 0),
        archCount,
        analystCount
      };
    });
    return { nodes };
  }

  getEdges() {
    const rows = this.db.prepare("SELECT * FROM kp_edges ORDER BY id ASC").all() as Array<{
      src_id: number;
      dst_id: number;
      kind: string;
      weight: number;
      note: string | null;
    }>;
    const edges = rows.map((e) => {
      const m: Record<string, unknown> = {
        src: e.src_id,
        dst: e.dst_id,
        kind: e.kind,
        weight: e.weight
      };
      if (e.note && e.note.length > 0) {
        m.note = e.note;
      }
      return m;
    });
    return { edges };
  }

  getDetail(id: number) {
    const k = this.db.prepare("SELECT * FROM kp_nodes WHERE id = ?").get(id) as
      | {
          id: number;
          name: string;
          parent_id: number | null;
          is_parent: number;
          freq: string;
          essence: string | null;
          question_count: number;
        }
      | undefined;
    if (!k) {
      throw new Error(`考点不存在: id=${id}`);
    }

    const childRows = this.db
      .prepare("SELECT id, name, question_count, freq FROM kp_nodes WHERE parent_id = ? ORDER BY question_count DESC, id ASC")
      .all(id) as Array<{ id: number; name: string; question_count: number; freq: string }>;
    const children = childRows.map((c) => ({
      id: c.id,
      name: c.name,
      questionCount: c.question_count,
      freq: c.freq
    }));

    const qRows = this.db
      .prepare(
        `SELECT q.id, q.question_type, q.subject, q.exam_year, q.stem, q.paper_id, p.name AS paper_name, p.exam_date AS paper_date
         FROM questions q
         LEFT JOIN exam_papers p ON q.paper_id = p.id
         WHERE q.kp_node_id = ?
         ORDER BY COALESCE(q.exam_year, '') DESC, q.id ASC`
      )
      .all(id) as Array<{
      id: number;
      question_type: string | null;
      subject: string;
      exam_year: string | null;
      stem: string;
      paper_id: number | null;
      paper_name: string | null;
      paper_date: string | null;
    }>;

    const yearSet = new Set<string>();
    const questions = qRows.map((q) => {
      const item: Record<string, unknown> = {
        id: q.id,
        type: q.question_type,
        subject: q.subject,
        examYear: q.exam_year,
        stem: q.stem
      };
      if (q.paper_id !== null && q.paper_name) {
        item.paperName = q.paper_name;
        if (q.paper_date) yearSet.add(q.paper_date);
      }
      return item;
    });

    const years = Array.from(yearSet).sort().reverse();

    const edgeRows = this.db
      .prepare(
        `SELECT src_id, dst_id, weight, note FROM kp_edges
         WHERE kind = 'semantic' AND (src_id = ? OR dst_id = ?)
         ORDER BY weight DESC, id ASC`
      )
      .all(id, id) as Array<{ src_id: number; dst_id: number; weight: number; note: string | null }>;

    const related: Array<Record<string, unknown>> = [];
    for (const e of edgeRows) {
      const otherId = e.src_id === id ? e.dst_id : e.src_id;
      const o = this.db.prepare("SELECT id, name FROM kp_nodes WHERE id = ?").get(otherId) as
        | { id: number; name: string }
        | undefined;
      if (o) {
        const rm: Record<string, unknown> = {
          id: o.id,
          name: o.name,
          weight: e.weight
        };
        if (e.note && e.note.length > 0) {
          rm.note = e.note;
        }
        related.push(rm);
      }
    }

    return {
      id: k.id,
      name: k.name,
      parentId: k.parent_id,
      freq: k.freq,
      questionCount: k.question_count,
      essence: k.essence,
      children,
      years,
      questions,
      related
    };
  }

  private ensureIndex(): void {
    if (this.indexBuilt) return;
    this.docs = [];
    this.inverted.clear();

    const addDoc = (doc: IndexedDoc) => {
      const idx = this.docs.length;
      this.docs.push(doc);
      for (const tok of tokenize(`${doc.title} ${doc.body}`)) {
        let bucket = this.inverted.get(tok);
        if (!bucket) {
          bucket = new Set();
          this.inverted.set(tok, bucket);
        }
        bucket.add(idx);
      }
    };

    const kpRows = this.db.prepare("SELECT id, name, essence, freq FROM kp_nodes ORDER BY id ASC").all() as Array<{
      id: number;
      name: string;
      essence: string | null;
      freq: string;
    }>;
    for (const kp of kpRows) {
      addDoc({
        type: "kp",
        id: String(kp.id),
        title: `${kp.name}（${kp.freq}）`,
        body: kp.essence ?? "",
        uri: `ruankao-buddy://kp/${kp.id}`
      });
    }

    const loadDir = (dir: string | undefined, type: "paper" | "note", scheme: string) => {
      if (!dir || !fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir).sort()) {
        if (!entry.endsWith(".md")) continue;
        const full = path.join(dir, entry);
        if (!fs.statSync(full).isFile()) continue;
        const content = fs.readFileSync(full, "utf8");
        const firstHeading = content.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? path.parse(entry).name;
        const slug = path.parse(entry).name;
        addDoc({
          type,
          id: slug,
          title: firstHeading,
          body: content,
          uri: `${scheme}/${slug}`
        });
      }
    };

    loadDir(this.contentDirs.papersDir, "paper", "ruankao-buddy://essays");
    loadDir(this.contentDirs.notesDir, "note", "ruankao-buddy://notes");
    this.indexBuilt = true;
  }

  rebuildIndex(): void {
    this.indexBuilt = false;
    this.ensureIndex();
  }

  searchKnowledge(query: string, limit = 10): KnowledgeSearchHit[] {
    this.ensureIndex();
    const cappedLimit = Math.max(1, Math.min(10, limit));
    const qNorm = query.trim().toLowerCase();
    if (!qNorm) {
      return this.docs.slice(0, cappedLimit).map((d) => ({
        type: d.type,
        id: d.id,
        title: d.title,
        snippet: d.body.slice(0, 180).replace(/\s+/g, " "),
        uri: d.uri,
        score: 1
      }));
    }

    const qTokens = tokenize(qNorm);
    const scores = new Map<number, number>();
    for (const tok of qTokens) {
      const matched = this.inverted.get(tok);
      if (!matched) continue;
      for (const idx of matched) {
        scores.set(idx, (scores.get(idx) ?? 0) + 1);
      }
    }

    // Boost exact substring in title or body
    this.docs.forEach((doc, idx) => {
      if (doc.title.toLowerCase().includes(qNorm)) {
        scores.set(idx, (scores.get(idx) ?? 0) + 5);
      } else if (doc.body.toLowerCase().includes(qNorm)) {
        scores.set(idx, (scores.get(idx) ?? 0) + 3);
      }
    });

    return Array.from(scores.entries())
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, cappedLimit)
      .map(([idx, score]) => {
        const doc = this.docs[idx]!;
        const pos = doc.body.toLowerCase().indexOf(qNorm);
        const start = pos > 30 ? pos - 30 : 0;
        const snippet = doc.body.slice(start, start + 180).replace(/\s+/g, " ").trim();
        return {
          type: doc.type,
          id: doc.id,
          title: doc.title,
          snippet,
          uri: doc.uri,
          score
        };
      });
  }
}
