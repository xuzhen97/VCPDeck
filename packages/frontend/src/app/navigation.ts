import {
	Bell,
	Blocks,
	Bot,
	Brain,
	Cable,
	Cpu,
	Database,
	FolderGit2,
	Globe,
	KeyRound,
	LayoutDashboard,
	ListTodo,
	Lock,
	MonitorCog,
	Network,
	Plug,
	Radio,
	Rocket,
	Settings,
	SlidersHorizontal,
	Sparkles,
	UserRound,
	Users,
	type LucideIcon,
} from "lucide-react";

/** 侧栏导航项：模块二级导航条目。 */
export interface NavItem {
	/** 绝对路径，同时用于 NavLink 与激活判定 */
	path: string;
	label: string;
	icon: LucideIcon;
	/** 仅 admin 可见（身份管理） */
	adminOnly?: boolean;
	/** 该视图需要满高、无内边距的主内容区（对话三栏布局） */
	fullBleed?: boolean;
}

/** 一级模块。存在 sub 时该模块使用侧栏二级导航。 */
export interface NavModule {
	/** 稳定标识，用于一级导航激活判定 */
	id: string;
	/** 模块根前缀，例如 "/settings" */
	path: string;
	label: string;
	icon: LucideIcon;
	/** 二级导航条目；缺省表示单页模块，始终显示一级导航 */
	sub?: NavItem[];
}

/**
 * 一级导航与各模块二级导航的唯一事实来源。
 *
 * 层级完全由 URL 派生：`ConsoleShell` 按当前路径前缀匹配模块，有二级项就渲染二级导航，
 * 否则渲染一级导航——一级与二级永不并排展示。
 */
export const MODULES: NavModule[] = [
	{ id: "dashboard", path: "/dashboard", label: "概览", icon: LayoutDashboard },
	{ id: "machines", path: "/machines", label: "机器", icon: MonitorCog },
	{ id: "jobs", path: "/jobs", label: "任务", icon: ListTodo },
	// 「Agent 任务」= A2A Task（agent 之间的委托）；与上一项 Typed Job 是两套模型。
	{ id: "agent-tasks", path: "/agent-tasks", label: "Agent 任务", icon: Bot },
	{ id: "projectforge", path: "/projectforge", label: "V工程", icon: FolderGit2 },
	{ id: "vcp-memory", path: "/vcp-memory", label: "记忆与流水", icon: Brain },
	{ id: "frp", path: "/frp", label: "映射", icon: Cable },
	{ id: "features", path: "/features", label: "功能", icon: Blocks },
	{ id: "mcp", path: "/mcp", label: "MCP 网关", icon: Plug },
	{ id: "event-bus", path: "/event-bus", label: "事件总线", icon: Radio },
	{ id: "releases", path: "/releases", label: "发版", icon: Rocket },
	{ id: "storage", path: "/storage", label: "存储", icon: Database },
	{
		id: "settings",
		path: "/settings",
		label: "设置",
		icon: Settings,
		sub: [
			{ path: "/settings/profile", label: "个人资料", icon: UserRound },
			{ path: "/settings/tokens", label: "Token", icon: KeyRound },
			{ path: "/settings/git-ssh", label: "Git 密钥", icon: Lock },
			{ path: "/settings/storage", label: "存储", icon: Database },
			{ path: "/settings/tailnet", label: "Tailnet 凭据", icon: Network },
			{ path: "/settings/proxies", label: "出站代理", icon: Globe },
			{ path: "/settings/notifications", label: "消息通知", icon: Bell },
			{
				path: "/settings/vcp-bridge",
				label: "VCP 桥接",
				icon: Sparkles,
				adminOnly: true,
			},
			{
				path: "/settings/studio-config",
				label: "插件配置",
				icon: SlidersHorizontal,
				adminOnly: true,
			},
			{
				path: "/settings/llm-providers",
				label: "模型分级池",
				icon: Cpu,
				adminOnly: true,
			},
			{
				path: "/settings/identities",
				label: "身份管理",
				icon: Users,
				adminOnly: true,
			},
		],
	},
];

/**
 * 按段边界前缀匹配模块。
 *
 * 未匹配时返回 `undefined` 而不是猜测：`/machines/client-1/files` 属于 `machines`
 * （该模块无二级，仍显示一级导航）；退役的 `/agent/*` 不再属于任何模块。
 */
export function resolveModule(pathname: string): NavModule | undefined {
	return MODULES.find(
		(mod) => pathname === mod.path || pathname.startsWith(`${mod.path}/`),
	);
}

/** 当前路径是否命中声明了 `fullBleed` 的视图（最深前缀匹配）。 */
export function isFullBleed(pathname: string): boolean {
	let best: string | undefined;
	for (const mod of MODULES) {
		for (const item of mod.sub ?? []) {
			if (!item.fullBleed) continue;
			if (pathname !== item.path && !pathname.startsWith(`${item.path}/`))
				continue;
			if (!best || item.path.length > best.length) best = item.path;
		}
	}
	return best !== undefined;
}

/** 按身份过滤后的模块二级项；无二级的模块返回空数组。 */
export function visibleSubItems(
	mod: NavModule | undefined,
	isAdmin: boolean,
): NavItem[] {
	return (mod?.sub ?? []).filter((item) => !item.adminOnly || isAdmin);
}
