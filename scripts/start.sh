#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

if [ "${1:-}" = "--legacy-java" ]; then
  shift
  cd "$ROOT_DIR/legacy-java"
  JAR_PATH="$(ls target/study-hub-*.jar 2>/dev/null | grep -v '\.original$' | head -n 1 || true)"
  if [ -z "$JAR_PATH" ]; then
    echo "[Study Hub Legacy Java] 未发现可执行 Jar，正在使用 Maven 构建..."
    mvn -B package -DskipTests
    JAR_PATH="$(ls target/study-hub-*.jar | grep -v '\.original$' | head -n 1)"
  fi
  echo "[Study Hub Legacy Java] 启动中（访问 http://localhost:${SERVER_PORT:-8080}）..."
  exec java -jar "$JAR_PATH" "$@"
fi

if [ ! -f "packages/cli/dist/cli.js" ]; then
  echo "[Study Hub] 未发现构建产物，正在使用 pnpm 构建..."
  pnpm build
fi

exec node packages/cli/dist/cli.js serve "$@"
