#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
KOTLIN_HOME="${KOTLIN_HOME:-$ROOT/node_modules/kotlin-compiler}"

# Vercel 的 Linux 构建镜像在 PATH 中提供 java。Homebrew 的 JDK 默认不在 PATH 中。
if [[ -n "${JAVA_HOME:-}" ]]; then
    JAVA_BIN="$JAVA_HOME/bin/java"
elif [[ -x /opt/homebrew/opt/openjdk@17/bin/java ]]; then
    JAVA_BIN=/opt/homebrew/opt/openjdk@17/bin/java
elif [[ -x /usr/local/opt/openjdk@17/bin/java ]]; then
    JAVA_BIN=/usr/local/opt/openjdk@17/bin/java
else
    JAVA_BIN=java
fi

if ! "$JAVA_BIN" -version; then
    echo "需要 Java 11 或 17。请检查 JAVA_HOME，macOS 可执行 brew install openjdk@17。" >&2
    exit 1
fi

# npm 锁定 Kotlin/JS 1.6.21，仍支持通过 KOTLIN_HOME 指向旧版 Maven 目录。
if [[ -f "$KOTLIN_HOME/kotlin-compiler-1.6.21.jar" ]]; then
    LIB="$KOTLIN_HOME"
    RUNTIME_JAR="$LIB/kotlin-stdlib-js-1.6.21.jar"
elif [[ -f "$KOTLIN_HOME/lib/kotlin-compiler.jar" ]]; then
    LIB="$KOTLIN_HOME/lib"
    RUNTIME_JAR="$LIB/kotlin-stdlib-js.jar"
else
    echo "缺少 Kotlin/JS 1.6.21 编译器，请执行 npm ci 或检查 KOTLIN_HOME。" >&2
    exit 1
fi

mkdir -p "$ROOT/fmj_kt/build"
unzip -p "$RUNTIME_JAR" kotlin.js > "$ROOT/fmj_kt/build/kotlin.js"

"$JAVA_BIN" -Dfile.encoding=UTF-8 -cp "$LIB/*" \
    org.jetbrains.kotlin.cli.js.K2JSCompiler \
    -no-stdlib -libraries "$RUNTIME_JAR" \
    -main noCall -nowarn \
    -output "$ROOT/fmj_kt/build/game.core.js" \
    "$ROOT/fmj_kt/src"

node "$ROOT/scripts/build-fmj-core.mjs"
