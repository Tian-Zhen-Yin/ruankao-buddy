import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export function getOrCreateMcpToken(tokenPath: string): string {
  if (fs.existsSync(tokenPath)) {
    const existing = fs.readFileSync(tokenPath, "utf8").trim();
    if (existing.length >= 24) {
      return existing;
    }
  }
  fs.mkdirSync(path.dirname(tokenPath), { recursive: true });
  const token = `sh_${crypto.randomBytes(24).toString("hex")}`;
  fs.writeFileSync(tokenPath, `${token}\n`, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(tokenPath, 0o600);
  } catch {
    // ignore on platforms without POSIX chmod
  }
  return token;
}

const ALLOWED_HOST_RE = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;
const ALLOWED_ORIGIN_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;

export interface SecurityCheckResult {
  ok: boolean;
  status?: 401 | 403;
  error?: string;
}

export function verifyMcpHttpRequest(req: Request, expectedToken: string): SecurityCheckResult {
  const hostHeader = req.headers.get("host");
  if (!hostHeader || !ALLOWED_HOST_RE.test(hostHeader.trim())) {
    return {
      ok: false,
      status: 403,
      error: `Rejected Host header '${hostHeader ?? ""}': /mcp only accepts loopback requests (127.0.0.1 / localhost)`
    };
  }

  const originHeader = req.headers.get("origin");
  if (originHeader && !ALLOWED_ORIGIN_RE.test(originHeader.trim())) {
    return {
      ok: false,
      status: 403,
      error: `Rejected Origin '${originHeader}': cross-origin browser access to local MCP server is forbidden`
    };
  }

  const authHeader = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  if (!match || !match[1]) {
    return {
      ok: false,
      status: 401,
      error: "Missing Bearer token in Authorization header"
    };
  }

  const providedBuf = Buffer.from(match[1], "utf8");
  const expectedBuf = Buffer.from(expectedToken, "utf8");
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return {
      ok: false,
      status: 401,
      error: "Invalid Bearer token"
    };
  }

  return { ok: true };
}
