import { registerDshStudioHttpApi } from "./http-api.js";
import { registerDshLifecycleHooks } from "./lifecycle-hooks.js";
import { registerDshStudioSkills } from "./skills-provider.js";
import { DshStudioRuntime } from "./studio-runtime.js";
import { DshStudioToolRegistry } from "./tool-registry.js";
import {
	type DshContextLike,
	type DshStudioDeps,
	type DshStudioPluginConfig,
	readVolatile,
} from "./types.js";

/** Cordis 插件标识。 */
export const name = "vcpdeck-studio";

/** 必需的 DSH 核心服务。 */
export const inject = ["tools"];

export { createDshStudioApiHandler, DSH_STUDIO_API_PREFIX } from "./http-api.js";
export { registerDshLifecycleHooks } from "./lifecycle-hooks.js";
export { registerDshStudioSkills } from "./skills-provider.js";
export { DshStudioRuntime, resolveDshStudioDataDir } from "./studio-runtime.js";
export {
	DSH_GATEWAY_META_TOOL_NAME_MAP,
	DshStudioToolRegistry,
	rewriteDshGatewayMetaText,
} from "./tool-registry.js";
export type {
	DshAgentLike,
	DshBannerMessage,
	DshContextLike,
	DshSessionLike,
	DshStudioDeps,
	DshStudioPluginConfig,
	DshToolDefinition,
	DshToolExecContext,
} from "./types.js";

/**
 * 构建带自定义依赖注入的插件实例（供单测直接挂载 mock Cordis ctx）。
 */
export function createDshStudioPlugin(
	ctx: DshContextLike,
	config: DshStudioPluginConfig = {},
	deps: DshStudioDeps = {},
) {
	// 禁用自动生成的简陋表单，使用 client.js 提供的定制设置卡与右侧栏完整工作台
	if (typeof ctx.inject === "function") {
		ctx.inject(["settings"], (scoped) => {
			if (scoped.settings?.configure) {
				scoped.effect?.(() =>
					scoped.settings?.configure?.({ auto: false }, ctx.fiber),
				);
			}
		});
	}

	const runtime = new DshStudioRuntime(ctx, config, deps);
	const registry = new DshStudioToolRegistry(ctx, runtime);

	// 当侧栏切换 MCP 网关或 PF 开关时，实时热插拔工具（无需重启 DSH）
	const offBridgeSync = runtime.onMcpBridgeChanged(() =>
		registry.syncDynamicTools(),
	);

	// 挂载工具（常驻 + 热插拔），并在启动后后台静默尝试与配置中心增量对齐一次
	const mountReady = registry
		.mount()
		.then(async () => {
			if (runtime.getSettings().autoSyncConfig !== false) {
				await runtime.syncConfigFromServer(false).catch(() => {});
			}
		})
		.catch((err) => {
			ctx.logger?.warn?.(
				`vcpdeck-studio: 初始化动态工具失败：${err instanceof Error ? err.message : String(err)}`,
			);
		});

	// 挂载 4 项内置技能（vcpdeck / horon-memory / horon-reflex / projectforge-local）
	const offSkills = registerDshStudioSkills(ctx, {
		skillsRoot: deps.skillsRoot,
		vcpdeckCliPath: deps.vcpdeckCliPath,
	});

	// 挂载 HTTP API 供右侧栏 React 面板调用
	const offHttp = registerDshStudioHttpApi(ctx, runtime, registry);

	// 挂载全生命周期钩子（除非显式配置 hooks: false）
	const hooksDisabled =
		!Boolean(readVolatile<boolean>(config, "hooks", true)) ||
		/^(0|off|false|no)$/i.test(
			(deps.processEnv ?? process.env).VCPDECK_STUDIO_HOOKS ?? "",
		);
	const offHooks = hooksDisabled
		? () => {}
		: registerDshLifecycleHooks(ctx, runtime, registry);

	const dispose = () => {
		offHooks();
		offHttp();
		offSkills();
		offBridgeSync();
		registry.dispose();
	};

	if (typeof ctx.effect === "function") {
		ctx.effect(() => dispose, "vcpdeck-studio: lifecycle");
	}

	return {
		runtime,
		registry,
		mountReady,
		dispose,
	};
}

/** DSH Cordis 标准插件入口。 */
export function apply(
	ctx: DshContextLike,
	config: DshStudioPluginConfig = {},
): () => void {
	const instance = createDshStudioPlugin(ctx, config);
	return instance.dispose;
}
