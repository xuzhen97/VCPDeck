// ── 核心环境、本机节点、本地存储、人设上下文与冲突检测 ──
export * from "./core/context-builder.js";
export * from "./core/env-client.js";
export * from "./core/local-client.js";
export * from "./core/mcp-conflict-detector.js";
export * from "./core/studio-config-sync.js";
export * from "./core/studio-store.js";
export * from "./core/transcript-parser.js";

// ── 纯 TS Horon 引擎（活概念、node:sqlite 规则同步、求值器、逆推编译器、Jev、种子电路） ──
export * from "./horon/boot-filter.js";
export * from "./horon/compiler.js";
export * from "./horon/concept-hints.js";
export * from "./horon/credentials.js";
export * from "./horon/evaluator.js";
export * from "./horon/jev-client.js";
export * from "./horon/login-cache.js";
export * from "./horon/remote-client.js";
export * from "./horon/rules-db.js";
export * from "./horon/starter-circuits.js";

// ── VCPDeck MCP 网关 Streamable HTTP 桥接 ──
export * from "./mcp/gateway-bridge.js";

// ── VCP SkillBridge 缓存、两阶段语义自动展开与本地同步（ADR-0088） ──
export * from "./vcp/vcp-skills.js";
