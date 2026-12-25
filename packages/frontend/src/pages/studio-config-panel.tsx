import {
	DEFAULT_STUDIO_HORON_REMOTE_URL,
	DEFAULT_STUDIO_JEV_BASE_URL,
	DEFAULT_STUDIO_JEV_MODEL,
	type StudioHoronBootPolicy,
	type StudioPluginConfigInfo,
	type VcpAgentBindingInfo,
} from "@vcpdeck/shared";
import { RefreshCw, Save, SlidersHorizontal, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useSdk } from "@/api/context";
import { apiErrorMessage } from "@/api/error-message";
import { useResource } from "@/api/hooks/use-resource";
import { ErrorState, LoadingState } from "@/components/async-state";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** 管理员专属设置面板：跨宿主 AGY / DSH 插件配置中心（ADR-0087）。 */
export function StudioConfigPanel() {
	const sdk = useSdk();

	const loadBundle = useCallback(
		async (signal: AbortSignal) => {
			const [config, agentsPage] = await Promise.all([
				sdk.studioConfig.get(signal),
				sdk.vcpBridge
					.listAgents({ page: 1, pageSize: 100 }, signal)
					.catch(() => ({ data: [] as VcpAgentBindingInfo[] })),
			]);
			return {
				config,
				agents: agentsPage.data,
			};
		},
		[sdk],
	);

	const resource = useResource(loadBundle);

	const [defaultActiveAgent, setDefaultActiveAgent] = useState("");
	const [defaultUserName, setDefaultUserName] = useState("User");
	const [horonEnabled, setHoronEnabled] = useState(true);
	const [horonRemoteUrl, setHoronRemoteUrl] = useState(
		DEFAULT_STUDIO_HORON_REMOTE_URL,
	);
	const [horonRemoteKey, setHoronRemoteKey] = useState("");
	const [horonBootPolicy, setHoronBootPolicy] =
		useState<StudioHoronBootPolicy>("skip-persona-tagged");
	const [jevBaseUrl, setJevBaseUrl] = useState(DEFAULT_STUDIO_JEV_BASE_URL);
	const [jevApiKey, setJevApiKey] = useState("");
	const [jevModel, setJevModel] = useState(DEFAULT_STUDIO_JEV_MODEL);
	const [mcpGatewayEnabled, setMcpGatewayEnabled] = useState(true);
	const [mcpGatewayProfile, setMcpGatewayProfile] = useState("default");
	const [pfLocalEnabled, setPfLocalEnabled] = useState(true);

	const [saving, setSaving] = useState(false);
	const [errMsg, setErrMsg] = useState<string | null>(null);
	const [infoMsg, setInfoMsg] = useState<string | null>(null);

	useEffect(() => {
		const cfg = resource.data?.config;
		if (!cfg) return;
		setDefaultActiveAgent(cfg.defaultActiveAgent || "");
		setDefaultUserName(cfg.defaultUserName || "User");
		setHoronEnabled(cfg.horonEnabled);
		setHoronRemoteUrl(cfg.horonRemoteUrl || DEFAULT_STUDIO_HORON_REMOTE_URL);
		setHoronRemoteKey("");
		setHoronBootPolicy(cfg.horonBootPolicy || "skip-persona-tagged");
		setJevBaseUrl(cfg.jevBaseUrl || DEFAULT_STUDIO_JEV_BASE_URL);
		setJevApiKey("");
		setJevModel(cfg.jevModel || DEFAULT_STUDIO_JEV_MODEL);
		setMcpGatewayEnabled(cfg.mcpGatewayEnabled);
		setMcpGatewayProfile(cfg.mcpGatewayProfile || "default");
		setPfLocalEnabled(cfg.pfLocalEnabled);
	}, [resource.data]);

	if (resource.loading) return <LoadingState label="加载插件中心配置…" />;
	if (resource.error || !resource.data) {
		return (
			<ErrorState
				message={
					typeof resource.error === "string"
						? resource.error
						: "插件配置加载失败"
				}
				onRetry={() => void resource.reload()}
			/>
		);
	}

	const cfg: StudioPluginConfigInfo = resource.data.config;
	const agents = resource.data.agents;

	const handleSubmit = async (e: FormEvent) => {
		e.preventDefault();
		setSaving(true);
		setErrMsg(null);
		setInfoMsg(null);
		try {
			const updated = await sdk.studioConfig.update({
				defaultActiveAgent,
				defaultUserName: defaultUserName.trim() || "User",
				horonEnabled,
				horonRemoteUrl: horonRemoteUrl.trim() || DEFAULT_STUDIO_HORON_REMOTE_URL,
				...(horonRemoteKey.trim()
					? { horonRemoteKey: horonRemoteKey.trim() }
					: {}),
				horonBootPolicy,
				jevBaseUrl: jevBaseUrl.trim() || DEFAULT_STUDIO_JEV_BASE_URL,
				...(jevApiKey.trim() ? { jevApiKey: jevApiKey.trim() } : {}),
				jevModel: jevModel.trim() || DEFAULT_STUDIO_JEV_MODEL,
				mcpGatewayEnabled,
				mcpGatewayProfile: mcpGatewayProfile.trim() || "default",
				pfLocalEnabled,
			});
			setHoronRemoteKey("");
			setJevApiKey("");
			setInfoMsg(`已保存插件配置（当前版本 v${updated.configVersion}）`);
			await resource.reload();
		} catch (err) {
			setErrMsg(apiErrorMessage(err, "保存插件配置失败"));
		} finally {
			setSaving(false);
		}
	};

	const handleClearSecret = async (target: "horon" | "jev") => {
		setSaving(true);
		setErrMsg(null);
		setInfoMsg(null);
		try {
			const updated = await sdk.studioConfig.update(
				target === "horon"
					? { clearHoronRemoteKey: true }
					: { clearJevApiKey: true },
			);
			setInfoMsg(
				`已清空 ${target === "horon" ? "Horon Remote Key" : "Jev API Key"}（v${updated.configVersion}）`,
			);
			await resource.reload();
		} catch (err) {
			setErrMsg(apiErrorMessage(err, "清空密钥失败"));
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="space-y-6">
			<Card>
				<CardHeader className="flex flex-row items-center justify-between gap-4">
					<div className="space-y-1">
						<CardTitle className="flex items-center gap-2 text-base">
							<SlidersHorizontal className="h-4 w-4 text-sky-400" />
							跨宿主插件统一配置中心（AGY / DSH）
						</CardTitle>
						<p className="text-xs text-slate-400">
							集中托管角色默认项、Horon / Jev 密钥与 MCP / ProjectForge
							开关。新设备仅需填写 Server URL 与 CLI Token 即可自动拉取到位。
						</p>
					</div>
					<div className="flex items-center gap-2">
						<StatusChip
							tone={cfg.configVersion > 0 ? "success" : "neutral"}
							label={
								cfg.configVersion > 0
									? `版本 v${cfg.configVersion}`
									: "未初始化（使用默认值）"
							}
						/>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => void resource.reload()}
						>
							<RefreshCw className="mr-1.5 h-3.5 w-3.5" />
							刷新
						</Button>
					</div>
				</CardHeader>
				<CardContent>
					<form onSubmit={handleSubmit} className="space-y-6">
						{errMsg && (
							<div className="rounded-md border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-300">
								{errMsg}
							</div>
						)}
						{infoMsg && (
							<div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-300">
								{infoMsg}
							</div>
						)}

						<div className="grid gap-4 md:grid-cols-2">
							<div className="space-y-1.5">
								<Label htmlFor="studio-default-agent">默认激活 VCP 角色</Label>
								<select
									id="studio-default-agent"
									className="flex h-9 w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-1 text-sm text-slate-100"
									value={defaultActiveAgent}
									onChange={(e) => setDefaultActiveAgent(e.target.value)}
								>
									<option value="">仅 Horon 模式（不注入 VCP 人设）</option>
									{agents.map((ag) => (
										<option key={ag.id} value={ag.name}>
											{ag.name}（maid: {ag.maid}）
										</option>
									))}
									{defaultActiveAgent &&
										!agents.some((a) => a.name === defaultActiveAgent) && (
											<option value={defaultActiveAgent}>
												{defaultActiveAgent}
											</option>
										)}
								</select>
							</div>
							<div className="space-y-1.5">
								<Label htmlFor="studio-default-user">默认用户称呼</Label>
								<Input
									id="studio-default-user"
									value={defaultUserName}
									onChange={(e) => setDefaultUserName(e.target.value)}
									placeholder="User"
								/>
							</div>
						</div>

						<div className="space-y-4 rounded-lg border border-slate-800 p-4">
							<div className="flex items-center justify-between">
								<div className="text-sm font-medium text-slate-200">
									Horon 云端活概念与门禁电路
								</div>
								<label className="flex items-center gap-2 text-xs text-slate-300">
									<input
										type="checkbox"
										checked={horonEnabled}
										onChange={(e) => setHoronEnabled(e.target.checked)}
									/>
									启用 Horon 集成
								</label>
							</div>

							<div className="grid gap-4 md:grid-cols-2">
								<div className="space-y-1.5">
									<Label htmlFor="studio-horon-url">Horon Remote URL</Label>
									<Input
										id="studio-horon-url"
										value={horonRemoteUrl}
										onChange={(e) => setHoronRemoteUrl(e.target.value)}
										placeholder={DEFAULT_STUDIO_HORON_REMOTE_URL}
									/>
								</div>
								<div className="space-y-1.5">
									<Label htmlFor="studio-horon-boot">Boot 冲突策略</Label>
									<select
										id="studio-horon-boot"
										className="flex h-9 w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-1 text-sm text-slate-100"
										value={horonBootPolicy}
										onChange={(e) =>
											setHoronBootPolicy(e.target.value as StudioHoronBootPolicy)
										}
									>
										<option value="skip-persona-tagged">
											跳过含人设标签节点（skip-persona-tagged）
										</option>
										<option value="circuit-only">
											仅加载门禁电路节点（circuit-only）
										</option>
										<option value="full">全量加载（full）</option>
									</select>
								</div>
							</div>

							<div className="space-y-1.5">
								<div className="flex items-center justify-between">
									<Label htmlFor="studio-horon-key">
										Horon Remote Key（AES-256-GCM 密文托管）
									</Label>
									{cfg.hasHoronRemoteKey && (
										<div className="flex items-center gap-2 text-xs text-slate-400">
											<span>当前已存：{cfg.horonRemoteKeyMasked}</span>
											<Button
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => void handleClearSecret("horon")}
												disabled={saving}
											>
												<Trash2 className="mr-1 h-3 w-3" />
												清空
											</Button>
										</div>
									)}
								</div>
								<Input
									id="studio-horon-key"
									type="password"
									value={horonRemoteKey}
									onChange={(e) => setHoronRemoteKey(e.target.value)}
									placeholder={
										cfg.hasHoronRemoteKey
											? "留空保持现有密钥不变；输入新值即覆盖"
											: "输入 HORON_REMOTE_KEY"
									}
								/>
							</div>

							<div className="grid gap-4 md:grid-cols-3">
								<div className="space-y-1.5">
									<Label htmlFor="studio-jev-url">Jev Base URL</Label>
									<Input
										id="studio-jev-url"
										value={jevBaseUrl}
										onChange={(e) => setJevBaseUrl(e.target.value)}
										placeholder={DEFAULT_STUDIO_JEV_BASE_URL}
									/>
								</div>
								<div className="space-y-1.5">
									<Label htmlFor="studio-jev-model">Jev 判定模型</Label>
									<Input
										id="studio-jev-model"
										value={jevModel}
										onChange={(e) => setJevModel(e.target.value)}
										placeholder={DEFAULT_STUDIO_JEV_MODEL}
									/>
								</div>
								<div className="space-y-1.5">
									<div className="flex items-center justify-between">
										<Label htmlFor="studio-jev-key">Jev API Key</Label>
										{cfg.hasJevApiKey && (
											<button
												type="button"
												className="text-xs text-rose-400 hover:underline"
												onClick={() => void handleClearSecret("jev")}
											>
												清空({cfg.jevApiKeyMasked})
											</button>
										)}
									</div>
									<Input
										id="studio-jev-key"
										type="password"
										value={jevApiKey}
										onChange={(e) => setJevApiKey(e.target.value)}
										placeholder={
											cfg.hasJevApiKey ? "留空保持不变" : "可选：输入 Jev Key"
										}
									/>
								</div>
							</div>
						</div>

						<div className="space-y-4 rounded-lg border border-slate-800 p-4">
							<div className="text-sm font-medium text-slate-200">
								MCP 网关与本机 ProjectForge 集成默认值
							</div>
							<div className="grid gap-4 md:grid-cols-3">
								<label className="flex items-center gap-2 rounded-md border border-slate-800 px-3 py-2 text-sm text-slate-200">
									<input
										type="checkbox"
										checked={mcpGatewayEnabled}
										onChange={(e) => setMcpGatewayEnabled(e.target.checked)}
									/>
									内嵌挂载 VCPDeck MCP 网关
								</label>
								<div className="space-y-1">
									<Label htmlFor="studio-mcp-profile">MCP 网关 Profile</Label>
									<Input
										id="studio-mcp-profile"
										value={mcpGatewayProfile}
										onChange={(e) => setMcpGatewayProfile(e.target.value)}
										placeholder="default"
									/>
								</div>
								<label className="flex items-center gap-2 rounded-md border border-slate-800 px-3 py-2 text-sm text-slate-200">
									<input
										type="checkbox"
										checked={pfLocalEnabled}
										onChange={(e) => setPfLocalEnabled(e.target.checked)}
									/>
									内嵌挂载本机 ProjectForge（pf_*）
								</label>
							</div>
							<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
								<span>
									集群本机 PF Token 联动：
									{cfg.pfLocalAuthReady
										? `已就绪（${cfg.pfLocalTokenMasked}，pull 时自动随本机兜底下发）`
										: "将在首次连接 Client 或访问 V工程时自动生成"}
								</span>
								<Link
									to="/projectforge"
									className="text-sky-400 hover:underline"
								>
									前往 V工程 管理集群 Token →
								</Link>
							</div>
						</div>

						<div className="flex items-center justify-between gap-4">
							<span className="text-xs text-slate-400">
								{cfg.updatedBy
									? `最近更新：${cfg.updatedBy} · ${cfg.updatedAt}`
									: "尚未保存过配置"}
							</span>
							<Button type="submit" disabled={saving}>
								<Save className="mr-1.5 h-4 w-4" />
								{saving ? "保存中…" : "保存并发布新版本"}
							</Button>
						</div>
					</form>
				</CardContent>
			</Card>
		</div>
	);
}
