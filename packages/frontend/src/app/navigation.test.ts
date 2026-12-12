import { describe, expect, it } from "vitest";
import {
	MODULES,
	isFullBleed,
	resolveModule,
	visibleSubItems,
} from "./navigation";

describe("resolveModule", () => {
	it("按段边界匹配模块根路径", () => {
		expect(resolveModule("/dashboard")?.id).toBe("dashboard");
		expect(resolveModule("/machines")?.id).toBe("machines");
		expect(resolveModule("/machines/client-1/files")?.id).toBe("machines");
		expect(resolveModule("/settings/profile")?.id).toBe("settings");
		// Agent 退役后不再是模块，深链接不得解析为已知模块
		expect(resolveModule("/agent/chat")).toBeUndefined();
		// `/agentxyz` 不得因退役后的宽松匹配而落到其它模块
		expect(resolveModule("/agentxyz")).toBeUndefined();
	});

	it("不做非段边界的前缀匹配", () => {
		expect(resolveModule("/agentxyz")).toBeUndefined();
		expect(resolveModule("/machinesX/files")).toBeUndefined();
	});

	it("未匹配路径返回 undefined 而不是猜测", () => {
		expect(resolveModule("/")).toBeUndefined();
		expect(resolveModule("/unknown/deep")).toBeUndefined();
	});

	it("模块与二级项路径全局唯一", () => {
		const all = MODULES.flatMap((mod) => [
			mod.path,
			...(mod.sub ?? []).map((item) => item.path),
		]);
		expect(new Set(all).size).toBe(all.length);
	});

	it("按设计列出模块与二级项", () => {
		expect(MODULES.map((mod) => mod.label)).toEqual([
			"概览",
			"机器",
			"任务",
			"Agent 任务",
			"V工程",
			"记忆与流水",
			"映射",
			"功能",
			"MCP 网关",
			"事件总线",
			"发版",
			"设置",
		]);
		expect(MODULES.map((mod) => mod.id)).not.toContain("agent");
		expect(
			MODULES.find((mod) => mod.id === "settings")?.sub?.map((s) => s.label),
		).toEqual([
			"个人资料",
			"Token",
			"Git 密钥",
			"存储",
			"Tailnet 凭据",
			"出站代理",
			"消息通知",
			"VCP 桥接",
			"身份管理",
		]);
		expect(
			MODULES.find((mod) => mod.id === "settings")?.sub?.map((s) => s.path),
		).not.toContain("/settings/network");
		expect(MODULES.map((mod) => mod.path)).not.toContain("/storage");
	});
});

describe("isFullBleed", () => {
	it("退役对话视图后不再有满高页面", () => {
		expect(isFullBleed("/agent/chat")).toBe(false);
		expect(isFullBleed("/dashboard")).toBe(false);
		expect(isFullBleed("/machines/client-1/files")).toBe(false);
		expect(isFullBleed("/settings/profile")).toBe(false);
	});
});

describe("visibleSubItems", () => {
	it("非 admin 不返回 adminOnly 项", () => {
		const settings = MODULES.find((mod) => mod.id === "settings");
		expect(visibleSubItems(settings, true).map((s) => s.label)).toContain("身份管理");
		expect(visibleSubItems(settings, false).map((s) => s.label)).not.toContain(
			"身份管理",
		);
	});

	it("无二级模块返回空数组", () => {
		expect(visibleSubItems(MODULES.find((mod) => mod.id === "machines"), true)).toEqual(
			[],
		);
		expect(visibleSubItems(undefined, true)).toEqual([]);
	});
});
