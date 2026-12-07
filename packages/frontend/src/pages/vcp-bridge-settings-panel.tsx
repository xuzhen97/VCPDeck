import {
	cleanVcpPersonaText,
	type OutboundProxyInfo,
	type VcpAgentBindingInfo,
	type VcpBridgeConfigInfo,
	type VcpBridgeHealthStatus,
} from "@vcpdeck/shared";
import {
	Activity,
	FileText,
	Plus,
	RefreshCw,
	Search,
	Sparkles,
	Trash2,
	Upload,
} from "lucide-react";
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type ChangeEvent,
	type FormEvent,
} from "react";
import { useSdk } from "@/api/context";
import { apiErrorMessage } from "@/api/error-message";
import { useResource } from "@/api/hooks/use-resource";
import { EmptyState, ErrorState, LoadingState } from "@/components/async-state";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface ImportableClientOption {
	clientId: string;
	name: string | null;
	hostname: string;
	os: string;
	online: boolean;
	capabilities: string[];
}

const VCP_TOOLBOX_ROOT_STORAGE_KEY = "vcpdeck.vcpToolBoxRoot";

function joinClientSubpath(root: string, segment: string): string {
	const trimmed = root.trim().replace(/[\\/]+$/, "");
	const sep = trimmed.includes("\\") && !trimmed.startsWith("/") ? "\\" : "/";
	return `${trimmed}${sep}${segment}`;
}

function readStoredVcpRoot(): string {
	try {
		return localStorage.getItem(VCP_TOOLBOX_ROOT_STORAGE_KEY) || "";
	} catch {
		return "";
	}
}

function writeStoredVcpRoot(value: string): void {
	try {
		if (value.trim()) {
			localStorage.setItem(VCP_TOOLBOX_ROOT_STORAGE_KEY, value.trim());
		}
	} catch {
		// 忽略隐私模式 storage 异常
	}
}

function resolveBestRoot(roots: string[], filePath: string): string {
	const normalizedPath = filePath.replace(/\\/g, "/").toLowerCase();
	const sorted = [...roots].sort((a, b) => b.length - a.length);
	for (const root of sorted) {
		const normRoot = root.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "");
		if (!normRoot && normalizedPath.startsWith("/")) return root;
		if (normRoot && normalizedPath.startsWith(normRoot)) return root;
	}
	return roots[0] ?? "/";
}

/** 管理员专属设置面板：VCPToolBox 连接、Token 密文托管、探活与 Agent 绑定。 */
export function VcpBridgeSettingsPanel() {
	const sdk = useSdk();

	const loadBundle = useCallback(
		async (signal: AbortSignal) => {
			const [config, agents, proxies, clients] = await Promise.all([
				sdk.vcpBridge.getConfig(signal),
				sdk.vcpBridge.listAgents({ page: 1, pageSize: 100 }, signal),
				sdk.proxies.list({ page: 1, pageSize: 100 }, signal),
				sdk.clients?.list ? sdk.clients.list(signal).catch(() => []) : Promise.resolve([]),
			]);
			return {
				config,
				agents: agents.data,
				proxies: proxies.data,
				clients,
			} as {
				config: VcpBridgeConfigInfo;
				agents: VcpAgentBindingInfo[];
				proxies: OutboundProxyInfo[];
				clients: ImportableClientOption[];
			};
		},
		[sdk],
	);

	const resource = useResource(loadBundle);

	const [enabled, setEnabled] = useState(false);
	const [vcpUrl, setVcpUrl] = useState("http://127.0.0.1:6005");
	const [humanToolUrl, setHumanToolUrl] = useState("http://127.0.0.1:6007");
	const [memoryToken, setMemoryToken] = useState("");
	const [humanToolToken, setHumanToolToken] = useState("");
	const [allowPrivateHttp, setAllowPrivateHttp] = useState(false);
	const [outboundProxyId, setOutboundProxyId] = useState("");
	const [defaultFrontendSource, setDefaultFrontendSource] = useState("VCPDeck");
	const [defaultSenderName, setDefaultSenderName] = useState("User");

	const [probeResult, setProbeResult] = useState<VcpBridgeHealthStatus | null>(
		null,
	);
	const [saving, setSaving] = useState(false);
	const [probing, setProbing] = useState(false);
	const [errMsg, setErrMsg] = useState<string | null>(null);
	const [infoMsg, setInfoMsg] = useState<string | null>(null);

	const [agentDialogOpen, setAgentDialogOpen] = useState(false);
	const [editingAgent, setEditingAgent] = useState<VcpAgentBindingInfo | null>(
		null,
	);
	const [agName, setAgName] = useState("");
	const [agMaid, setAgMaid] = useState("");
	const [agDiaries, setAgDiaries] = useState<string[]>([]);
	const [diaryFilter, setDiaryFilter] = useState("");
	const [customDiaryInput, setCustomDiaryInput] = useState("");
	const [scannedDiaries, setScannedDiaries] = useState<string[]>([]);
	const [scannedAgentFiles, setScannedAgentFiles] = useState<string[]>([]);
	const [scanningDiaries, setScanningDiaries] = useState(false);
	const [diaryScanHint, setDiaryScanHint] = useState<string | null>(null);
	const [showDiaryScanConfig, setShowDiaryScanConfig] = useState(false);
	const [vcpRootPath, setVcpRootPath] = useState(() => readStoredVcpRoot());
	const [agDefaultK, setAgDefaultK] = useState("5");
	const [agOneRingLimit, setAgOneRingLimit] = useState("10");
	const [agAssociate, setAgAssociate] = useState(false);
	const [agCoreTags, setAgCoreTags] = useState("");
	const [agMetaThinking, setAgMetaThinking] = useState(false);
	const [agMetaPool, setAgMetaPool] = useState("");
	const [agMetaGroup, setAgMetaGroup] = useState(false);
	const [agAutoDiary, setAgAutoDiary] = useState(true);
	const [agOneRing, setAgOneRing] = useState(true);
	const [agSyncPf, setAgSyncPf] = useState(true);
	const [agSyncA2a, setAgSyncA2a] = useState(false);
	const [agPersonaText, setAgPersonaText] = useState("");
	const [cleanOnImport, setCleanOnImport] = useState(true);
	const [showNodeImport, setShowNodeImport] = useState(false);
	const [importClientId, setImportClientId] = useState("");
	const [importPath, setImportPath] = useState("");
	const [importingPersona, setImportingPersona] = useState(false);
	const fileInputRef = useRef<HTMLInputElement | null>(null);

	useEffect(() => {
		const cfg = resource.data?.config;
		if (!cfg) return;
		setEnabled(cfg.enabled);
		setVcpUrl(cfg.vcpUrl);
		setHumanToolUrl(cfg.humanToolUrl);
		setAllowPrivateHttp(cfg.allowPrivateHttp);
		setOutboundProxyId(cfg.outboundProxyId ?? "");
		setDefaultFrontendSource(cfg.defaultFrontendSource);
		setDefaultSenderName(cfg.defaultSenderName);
		if (cfg.lastHealthDetail) {
			setProbeResult(cfg.lastHealthDetail);
		}
	}, [resource.data?.config]);

	function openAgentModal(agent: VcpAgentBindingInfo | null) {
		setEditingAgent(agent);
		setAgName(agent?.name ?? "");
		setAgMaid(agent?.maid ?? "");
		setAgDiaries([...(agent?.diaries ?? [])]);
		setDiaryFilter("");
		setCustomDiaryInput("");
		setDiaryScanHint(null);
		setShowDiaryScanConfig(false);
		setAgDefaultK(String(agent?.defaultK ?? 5));
		setAgOneRingLimit(String(agent?.oneRingReadLimit ?? 10));
		setAgAssociate(agent?.defaultAssociate ?? false);
		setAgCoreTags(agent?.coreTags.join(", ") ?? "");
		setAgMetaThinking(agent?.metaThinkingEnabled ?? false);
		setAgMetaPool(agent?.metaThinkingPool ?? "");
		setAgMetaGroup(agent?.metaThinkingGroup ?? false);
		setAgAutoDiary(agent?.autoDiaryEnabled ?? true);
		setAgOneRing(agent?.oneRingEnabled ?? true);
		setAgSyncPf(agent?.autoSyncProjectForgeReport ?? true);
		setAgSyncA2a(agent?.autoSyncA2aTask ?? false);
		setAgPersonaText(agent?.personaText ?? "");
		setShowNodeImport(false);
		const fileClients = (resource.data?.clients ?? []).filter(
			(c) => c.online && c.capabilities.includes("file.read"),
		);
		const preferred =
			fileClients.find((c) => (c.name || "").toLowerCase().includes("vcptoolbox")) ??
			fileClients[0];
		const targetClientId = importClientId || preferred?.clientId || "";
		setImportClientId(targetClientId);
		const defaultRoot =
			vcpRootPath.trim() ||
			(preferred?.os.startsWith("win") ? "D:\\VCPToolBox" : "/opt/VCPToolBox");
		if (!vcpRootPath.trim() && defaultRoot) {
			setVcpRootPath(defaultRoot);
		}
		const agentLabel = agent?.name || "Kerr";
		setImportPath(
			joinClientSubpath(joinClientSubpath(defaultRoot, "Agent"), `${agentLabel}.txt`),
		);
		setAgentDialogOpen(true);
		if (
			scannedDiaries.length === 0 &&
			targetClientId &&
			defaultRoot &&
			typeof sdk.files?.list === "function"
		) {
			void scanNodeDiaries(targetClientId, defaultRoot, true);
		}
	}

	async function scanNodeDiaries(
		clientId: string,
		rootDirPath: string,
		quiet = false,
	) {
		if (!clientId || !rootDirPath.trim() || !sdk.files?.list) return;
		const cleanRoot = rootDirPath.trim();
		setScanningDiaries(true);
		if (!quiet) {
			setErrMsg(null);
			setDiaryScanHint(null);
		}
		try {
			const roots = await sdk.files.roots(clientId);
			const dailynoteDir = joinClientSubpath(cleanRoot, "dailynote");
			const bestRoot = resolveBestRoot(roots, dailynoteDir);
			const listed = await sdk.files.list(clientId, bestRoot, dailynoteDir);
			const dirs = listed.entries
				.filter((e) => e.kind === "dir" && e.name && !e.name.startsWith("."))
				.map((e) => e.name)
				.sort((a, b) => a.localeCompare(b, "zh-CN"));
			setScannedDiaries(dirs);
			writeStoredVcpRoot(cleanRoot);
			setDiaryScanHint(`已从节点扫描到 ${dirs.length} 本日记本`);

			// 顺带安静扫描 Agent/*.txt 供人设快速点选
			const agentDir = joinClientSubpath(cleanRoot, "Agent");
			try {
				const agentListed = await sdk.files.list(clientId, bestRoot, agentDir);
				const txtFiles = agentListed.entries
					.filter(
						(e) =>
							e.kind === "file" &&
							e.name.toLowerCase().endsWith(".txt") &&
							!e.name.startsWith(".") &&
							!e.name.startsWith("Dream") &&
							!e.name.startsWith("Tag"),
					)
					.map((e) => e.name)
					.sort((a, b) => a.localeCompare(b, "zh-CN"));
				setScannedAgentFiles(txtFiles);
			} catch {
				// Agent 目录可选，不影响日记本列表
			}
		} catch (cause) {
			if (!quiet) {
				setDiaryScanHint(
					apiErrorMessage(cause, "读取 VCPToolBox dailynote 目录失败，请检查节点与路径"),
				);
			}
		} finally {
			setScanningDiaries(false);
		}
	}

	function toggleDiary(name: string) {
		setAgDiaries((prev) =>
			prev.includes(name) ? prev.filter((d) => d !== name) : [...prev, name],
		);
	}

	function handleAddCustomDiaries() {
		const parts = customDiaryInput
			.split(/[,，]/)
			.map((s) => s.trim())
			.filter(Boolean);
		if (parts.length === 0) return;
		setAgDiaries((prev) => [...new Set([...prev, ...parts])]);
		setCustomDiaryInput("");
	}

	async function handleSaveConfig(e: FormEvent) {
		e.preventDefault();
		setSaving(true);
		setErrMsg(null);
		setInfoMsg(null);
		try {
			await sdk.vcpBridge.updateConfig({
				enabled,
				vcpUrl: vcpUrl.trim(),
				humanToolUrl: humanToolUrl.trim(),
				...(memoryToken.trim() ? { memoryToken: memoryToken.trim() } : {}),
				...(humanToolToken.trim()
					? { humanToolToken: humanToolToken.trim() }
					: {}),
				allowPrivateHttp,
				outboundProxyId: outboundProxyId || null,
				defaultFrontendSource: defaultFrontendSource.trim() || "VCPDeck",
				defaultSenderName: defaultSenderName.trim() || "User",
			});
			setMemoryToken("");
			setHumanToolToken("");
			setInfoMsg("VCPBridge 配置已加密保存");
			resource.reload();
		} catch (cause) {
			setErrMsg(apiErrorMessage(cause, "保存 VCPBridge 配置失败"));
		} finally {
			setSaving(false);
		}
	}

	async function handleProbe() {
		setProbing(true);
		setErrMsg(null);
		setInfoMsg(null);
		try {
			const status = await sdk.vcpBridge.probeHealth();
			setProbeResult(status);
			setInfoMsg(
				status.memoryApi && status.humanTool && status.oneRingBridge
					? "VCPToolBox 全部通道连通正常"
					: "部分通道未就绪，请检查状态明细",
			);
			resource.reload();
		} catch (cause) {
			setErrMsg(apiErrorMessage(cause, "探活失败"));
		} finally {
			setProbing(false);
		}
	}

	async function handleSaveAgent(e: FormEvent) {
		e.preventDefault();
		setSaving(true);
		setErrMsg(null);
		try {
			const diaries = [...new Set(agDiaries.map((s) => s.trim()).filter(Boolean))];
			const coreTags = [
				...new Set(
					agCoreTags
						.split(/[,，]/)
						.map((s) => s.trim())
						.filter(Boolean),
				),
			].slice(0, 16);
			const parsedRingLimit = Number.parseInt(agOneRingLimit, 10);
			const payload = {
				name: agName.trim(),
				maid: agMaid.trim() || agName.trim(),
				diaries,
				defaultK: Number.parseInt(agDefaultK, 10) || 5,
				defaultAssociate: agAssociate,
				coreTags,
				metaThinkingEnabled: agMetaThinking,
				metaThinkingPool: agMetaPool.trim() ? agMetaPool.trim() : null,
				metaThinkingGroup: agMetaGroup,
				autoDiaryEnabled: agAutoDiary,
				oneRingEnabled: agOneRing,
				oneRingReadLimit:
					Number.isInteger(parsedRingLimit) && parsedRingLimit >= 1 && parsedRingLimit <= 50
						? parsedRingLimit
						: 10,
				autoSyncProjectForgeReport: agSyncPf,
				autoSyncA2aTask: agSyncA2a,
				personaText: agPersonaText.trim() ? agPersonaText : null,
			};
			if (editingAgent) {
				await sdk.vcpBridge.updateAgent(editingAgent.id, payload);
			} else {
				await sdk.vcpBridge.createAgent(payload);
			}
			setAgentDialogOpen(false);
			resource.reload();
		} catch (cause) {
			setErrMsg(apiErrorMessage(cause, "保存 Agent 绑定失败"));
		} finally {
			setSaving(false);
		}
	}

	async function handleDeleteAgent(agent: VcpAgentBindingInfo) {
		setErrMsg(null);
		try {
			await sdk.vcpBridge.deleteAgent(agent.id);
			resource.reload();
		} catch (cause) {
			setErrMsg(apiErrorMessage(cause, "删除 Agent 绑定失败"));
		}
	}

	async function handleLocalPersonaFile(e: ChangeEvent<HTMLInputElement>) {
		const file = e.target.files?.[0];
		e.target.value = "";
		if (!file) return;
		try {
			const raw = await file.text();
			setAgPersonaText(cleanOnImport ? cleanVcpPersonaText(raw) : raw.trim());
		} catch (cause) {
			setErrMsg(apiErrorMessage(cause, "读取本地人设文件失败"));
		}
	}

	async function handleImportFromNode() {
		if (!importClientId || !importPath.trim()) return;
		setImportingPersona(true);
		setErrMsg(null);
		try {
			const roots = await sdk.files.roots(importClientId);
			const targetPath = importPath.trim();
			const rootDir = resolveBestRoot(roots, targetPath);
			const res = await sdk.files.readText(importClientId, rootDir, targetPath);
			const raw = res.content ?? "";
			setAgPersonaText(cleanOnImport ? cleanVcpPersonaText(raw) : raw.trim());
			setShowNodeImport(false);
		} catch (cause) {
			setErrMsg(apiErrorMessage(cause, "从受控端读取 VCP 人设文件失败"));
		} finally {
			setImportingPersona(false);
		}
	}

	const cfg = resource.data?.config;
	const agents = resource.data?.agents;
	const agentList = agents ?? [];
	const proxies = resource.data?.proxies ?? [];
	const readableClients = (resource.data?.clients ?? []).filter(
		(c) => c.online && c.capabilities.includes("file.read"),
	);
	const availableDiaries = useMemo(() => {
		const merged = new Set<string>(scannedDiaries);
		for (const ag of agents ?? []) {
			for (const d of ag.diaries) merged.add(d);
		}
		for (const d of agDiaries) merged.add(d);
		return [...merged].sort((a, b) => a.localeCompare(b, "zh-CN"));
	}, [scannedDiaries, agents, agDiaries]);

	const filteredDiaries = useMemo(() => {
		const q = diaryFilter.trim().toLowerCase();
		if (!q) return availableDiaries;
		return availableDiaries.filter((d) => d.toLowerCase().includes(q));
	}, [availableDiaries, diaryFilter]);

	if (resource.loading && !resource.data) {
		return <LoadingState label="正在加载 VCPBridge 设置…" />;
	}
	if (resource.error && !resource.data) {
		return (
			<ErrorState
				message="无法加载 VCPBridge 设置"
				onRetry={resource.reload}
			/>
		);
	}

	return (
		<div className="space-y-6">
			{errMsg && (
				<div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
					{errMsg}
				</div>
			)}
			{infoMsg && (
				<div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
					{infoMsg}
				</div>
			)}

			<Card>
				<CardHeader className="flex flex-row items-center justify-between space-y-0">
					<CardTitle className="text-base">
						VCPToolBox 连接与凭据托管（AES-256-GCM）
					</CardTitle>
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={probing || !cfg?.configured}
						onClick={handleProbe}
					>
						<Activity className="mr-1.5 size-3.5" />
						{probing ? "探测中…" : "一键探活"}
					</Button>
				</CardHeader>
				<CardContent className="space-y-4">
					{probeResult && (
						<div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-secondary/20 p-3 text-xs">
							<StatusChip
								label={`Memory API: ${probeResult.memoryApi ? "OK" : "FAIL"}`}
								tone={probeResult.memoryApi ? "success" : "danger"}
							/>
							<StatusChip
								label={`HumanTool: ${probeResult.humanTool ? "OK" : "FAIL"}`}
								tone={probeResult.humanTool ? "success" : "danger"}
							/>
							<StatusChip
								label={`OneRingBridge: ${probeResult.oneRingBridge ? "OK" : "FAIL"}`}
								tone={probeResult.oneRingBridge ? "success" : "danger"}
							/>
							<span className="text-muted-foreground">
								{new Date(probeResult.checkedAt).toLocaleString()}
							</span>
						</div>
					)}

					<form onSubmit={handleSaveConfig} className="grid gap-4 sm:grid-cols-2">
						<div className="space-y-1">
							<Label htmlFor="vcp-url">VCP Memory API 地址</Label>
							<Input
								id="vcp-url"
								required
								value={vcpUrl}
								onChange={(e) => setVcpUrl(e.target.value)}
							/>
						</div>
						<div className="space-y-1">
							<Label htmlFor="humantool-url">VCP HumanTool 地址</Label>
							<Input
								id="humantool-url"
								required
								value={humanToolUrl}
								onChange={(e) => setHumanToolUrl(e.target.value)}
							/>
						</div>
						<div className="space-y-1">
							<Label htmlFor="mem-token">
								Memory Bearer Token（{cfg?.hasMemoryToken ? "已加密托管" : "未设置"}）
							</Label>
							<Input
								id="mem-token"
								type="password"
								placeholder={
									cfg?.hasMemoryToken ? "已加密保管，留空保持不变" : "输入 Memory Read Token"
								}
								value={memoryToken}
								onChange={(e) => setMemoryToken(e.target.value)}
							/>
						</div>
						<div className="space-y-1">
							<Label htmlFor="ht-token">
								HumanTool Bearer Token（
								{cfg?.hasHumanToolToken ? "已加密托管" : "未设置"}）
							</Label>
							<Input
								id="ht-token"
								type="password"
								placeholder={
									cfg?.hasHumanToolToken
										? "已加密保管，留空保持不变"
										: "输入 HumanTool Token"
								}
								value={humanToolToken}
								onChange={(e) => setHumanToolToken(e.target.value)}
							/>
						</div>
						<div className="space-y-1">
							<Label>出站代理（可选，ADR-0074）</Label>
							<select
								aria-label="出站代理"
								className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm"
								value={outboundProxyId}
								onChange={(e) => setOutboundProxyId(e.target.value)}
							>
								<option value="">直连（不走代理）</option>
								{proxies.map((p) => (
									<option key={p.id} value={p.id}>
										{p.name} ({p.protocol})
									</option>
								))}
							</select>
						</div>
						<div className="grid grid-cols-2 gap-2">
							<div className="space-y-1">
								<Label>默认来源标签</Label>
								<Input
									value={defaultFrontendSource}
									onChange={(e) => setDefaultFrontendSource(e.target.value)}
								/>
							</div>
							<div className="space-y-1">
								<Label>默认发送者</Label>
								<Input
									value={defaultSenderName}
									onChange={(e) => setDefaultSenderName(e.target.value)}
								/>
							</div>
						</div>

						<div className="flex flex-wrap items-center gap-6 sm:col-span-2">
							<label className="flex items-center gap-2 text-sm">
								<input
									type="checkbox"
									checked={enabled}
									onChange={(e) => setEnabled(e.target.checked)}
								/>
								启用 VCPBridge
							</label>
							<label className="flex items-center gap-2 text-sm">
								<input
									type="checkbox"
									checked={allowPrivateHttp}
									onChange={(e) => setAllowPrivateHttp(e.target.checked)}
								/>
								允许内网明文 HTTP（非本机需显式开启）
							</label>
						</div>

						<div className="sm:col-span-2">
							<Button type="submit" disabled={saving}>
								{saving ? "保存中…" : "保存连接配置"}
							</Button>
						</div>
					</form>
				</CardContent>
			</Card>

			<Card>
				<CardHeader className="flex flex-row items-center justify-between space-y-0">
					<CardTitle className="text-base">
						VCP Agent 角色绑定与同步策略 ({agentList.length})
					</CardTitle>
					<Button size="sm" onClick={() => openAgentModal(null)}>
						<Plus className="mr-1.5 size-3.5" />
						添加角色绑定
					</Button>
				</CardHeader>
				<CardContent>
					{agentList.length === 0 ? (
						<EmptyState
							title="暂无 VCP Agent 绑定"
							description="绑定 Agent 名称与日记本后，可在「记忆与流水」面板检索记忆并开启 ProjectForge/A2A 自动联动。"
						/>
					) : (
						<div className="divide-y divide-border/60 rounded-lg border border-border/70">
							{agentList.map((ag) => (
								<div
									key={ag.id}
									className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
								>
									<div className="space-y-1">
										<div className="flex flex-wrap items-center gap-2">
											<span className="font-medium">{ag.name}</span>
											<code className="rounded bg-secondary px-1.5 py-0.5 text-xs">
												maid={ag.maid}
											</code>
											<StatusChip
												label={ag.autoSyncProjectForgeReport ? "PF回写OneRing" : "PF不同步"}
												tone={ag.autoSyncProjectForgeReport ? "success" : "neutral"}
											/>
											<StatusChip
												label={ag.autoSyncA2aTask ? "A2A召回记忆" : "A2A不召回"}
												tone={ag.autoSyncA2aTask ? "success" : "neutral"}
											/>
											<StatusChip
												label={
													ag.personaText
														? `已配人设 (${ag.personaText.length} 字)`
														: "未配人设"
												}
												tone={ag.personaText ? "success" : "neutral"}
											/>
											{ag.metaThinkingEnabled && (
												<StatusChip
													label={
														ag.metaThinkingPool
															? `元思考:${ag.metaThinkingPool}`
															: "元思考V3"
													}
													tone="success"
												/>
											)}
										</div>
										<div className="text-xs text-muted-foreground">
											日记本：{ag.diaries.join(", ") || "-"} · k={ag.defaultK} · OneRing
											上限={ag.oneRingReadLimit}
											{ag.coreTags.length > 0 ? ` · coreTags: ${ag.coreTags.join(", ")}` : ""}
										</div>
									</div>
									<div className="flex items-center gap-2">
										<Button
											size="sm"
											variant="outline"
											onClick={() => openAgentModal(ag)}
										>
											编辑
										</Button>
										<Button
											size="sm"
											variant="ghost"
											onClick={() => handleDeleteAgent(ag)}
										>
											<Trash2 className="size-4 text-muted-foreground" />
										</Button>
									</div>
								</div>
							))}
						</div>
					)}
				</CardContent>
			</Card>

			<Dialog open={agentDialogOpen} onOpenChange={setAgentDialogOpen}>
				<DialogContent className="w-[min(94vw,44rem)] max-h-[88vh] overflow-y-auto">
					<DialogTitle>
						{editingAgent ? `编辑角色 ${editingAgent.name}` : "添加 VCP Agent 绑定"}
					</DialogTitle>
					<DialogDescription>
						配置角色关联的 RiverMemo 日记本、本地人设副本（不回写 VCPToolBox 源文件）与同步策略。
					</DialogDescription>
					<form onSubmit={handleSaveAgent} className="space-y-3">
						<div className="grid grid-cols-2 gap-3">
							<div className="space-y-1">
								<Label>角色名 (name)</Label>
								<Input
									required
									value={agName}
									onChange={(e) => setAgName(e.target.value)}
								/>
							</div>
							<div className="space-y-1">
								<Label>署名/文件夹 (maid)</Label>
								<Input
									placeholder="默认同 name"
									value={agMaid}
									onChange={(e) => setAgMaid(e.target.value)}
								/>
							</div>
						</div>
						<div className="space-y-2">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<Label>绑定日记本（已选 {agDiaries.length} 本）</Label>
								<div className="flex flex-wrap items-center gap-1.5">
									{readableClients.length > 0 && (
										<>
											<Button
												type="button"
												size="sm"
												variant="outline"
												disabled={scanningDiaries}
												onClick={() =>
													void scanNodeDiaries(
														importClientId || readableClients[0].clientId,
														vcpRootPath ||
															(readableClients[0].os.startsWith("win")
																? "D:\\VCPToolBox"
																: "/opt/VCPToolBox"),
													)
												}
											>
												<RefreshCw
													className={`mr-1 size-3.5 ${scanningDiaries ? "animate-spin" : ""}`}
												/>
												{scanningDiaries ? "扫描中…" : "刷新日记本"}
											</Button>
											<Button
												type="button"
												size="sm"
												variant="ghost"
												onClick={() => setShowDiaryScanConfig((v) => !v)}
											>
												目录设置
											</Button>
										</>
									)}
									{agDiaries.length > 0 && (
										<Button
											type="button"
											size="sm"
											variant="ghost"
											onClick={() => setAgDiaries([])}
										>
											全不选
										</Button>
									)}
								</div>
							</div>

							{showDiaryScanConfig && readableClients.length > 0 && (
								<div className="grid gap-2 rounded-lg border border-border/70 bg-secondary/20 p-2.5 text-xs sm:grid-cols-[160px_1fr_auto]">
									<select
										aria-label="日记本扫描节点"
										className="h-8 rounded border border-border bg-background px-2"
										value={importClientId}
										onChange={(e) => setImportClientId(e.target.value)}
									>
										{readableClients.map((c) => (
											<option key={c.clientId} value={c.clientId}>
												{c.name || c.hostname}
											</option>
										))}
									</select>
									<Input
										className="h-8 font-mono text-xs"
										placeholder="VCPToolBox 根目录（如 /opt/VCPToolBox）"
										value={vcpRootPath}
										onChange={(e) => {
											setVcpRootPath(e.target.value);
											const label = agName.trim() || "Kerr";
											if (e.target.value.trim()) {
												setImportPath(
													joinClientSubpath(
														joinClientSubpath(e.target.value.trim(), "Agent"),
														`${label}.txt`,
													),
												);
											}
										}}
									/>
									<Button
										type="button"
										size="sm"
										variant="secondary"
										disabled={scanningDiaries || !vcpRootPath.trim()}
										onClick={() =>
											void scanNodeDiaries(
												importClientId || readableClients[0].clientId,
												vcpRootPath,
											)
										}
									>
										扫描
									</Button>
								</div>
							)}

							{diaryScanHint && (
								<div className="text-xs text-muted-foreground">{diaryScanHint}</div>
							)}

							<div className="flex flex-wrap gap-2">
								<div className="relative flex-1 min-w-44">
									<Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
									<Input
										className="h-8 pl-8 text-xs"
										placeholder="搜索过滤日记本…"
										value={diaryFilter}
										onChange={(e) => setDiaryFilter(e.target.value)}
									/>
								</div>
								<div className="flex gap-1.5">
									<Input
										className="h-8 w-44 text-xs"
										placeholder="手动补充日记本名…"
										value={customDiaryInput}
										onChange={(e) => setCustomDiaryInput(e.target.value)}
										onKeyDown={(e) => {
											if (e.key === "Enter") {
												e.preventDefault();
												handleAddCustomDiaries();
											}
										}}
									/>
									<Button
										type="button"
										size="sm"
										variant="outline"
										onClick={handleAddCustomDiaries}
									>
										+ 添加
									</Button>
								</div>
							</div>

							<fieldset
								aria-label="日记本多选列表"
								className="m-0 grid max-h-44 grid-cols-2 gap-1.5 overflow-y-auto rounded-lg border border-border/70 bg-secondary/15 p-2 sm:grid-cols-3"
							>
								{filteredDiaries.length === 0 ? (
									<div className="col-span-full py-3 text-center text-xs text-muted-foreground">
										{availableDiaries.length === 0
											? "暂未扫描到日记本，可点上方「刷新日记本」扫描受控节点或右侧手动添加。"
											: "无匹配日记本"}
									</div>
								) : (
									filteredDiaries.map((diary) => {
										const checked = agDiaries.includes(diary);
										return (
											<label
												key={diary}
												className={`flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 text-xs transition ${
													checked
														? "border-primary/60 bg-primary/10 text-foreground"
														: "border-border/60 bg-background/60 text-muted-foreground hover:text-foreground"
												}`}
											>
												<input
													type="checkbox"
													checked={checked}
													onChange={() => toggleDiary(diary)}
												/>
												<span className="truncate" title={diary}>
													{diary}
												</span>
											</label>
										);
									})
								)}
							</fieldset>
						</div>
						<div className="grid grid-cols-2 gap-3">
							<div className="space-y-1">
								<Label>默认召回条数 (defaultK)</Label>
								<Input
									type="number"
									min={1}
									max={100}
									value={agDefaultK}
									onChange={(e) => setAgDefaultK(e.target.value)}
								/>
							</div>
							<div className="space-y-1">
								<Label>OneRing 读取上限 (oneRingReadLimit)</Label>
								<Input
									type="number"
									min={1}
									max={50}
									value={agOneRingLimit}
									onChange={(e) => setAgOneRingLimit(e.target.value)}
								/>
							</div>
						</div>
						<div className="grid gap-3 sm:grid-cols-[1.4fr_1fr]">
							<div className="space-y-1">
								<Label htmlFor="vcp-agent-core-tags">
									核心幽灵锚 coreTags（逗号分隔，最多 16 个）
								</Label>
								<Input
									id="vcp-agent-core-tags"
									placeholder="例如：架构红线, 核心偏好"
									value={agCoreTags}
									onChange={(e) => setAgCoreTags(e.target.value)}
								/>
							</div>
							<div className="space-y-1">
								<Label htmlFor="vcp-agent-meta-pool">元思考星池名（留空用默认）</Label>
								<Input
									id="vcp-agent-meta-pool"
									placeholder="可选，如 star-v3"
									value={agMetaPool}
									onChange={(e) => setAgMetaPool(e.target.value)}
								/>
							</div>
						</div>
						<div className="grid grid-cols-2 gap-2 text-xs">
							<label className="flex items-center gap-2">
								<input
									type="checkbox"
									checked={agAssociate}
									onChange={(e) => setAgAssociate(e.target.checked)}
								/>
								默认开启图谱联想
							</label>
							<label className="flex items-center gap-2">
								<input
									type="checkbox"
									checked={agMetaThinking}
									onChange={(e) => setAgMetaThinking(e.target.checked)}
								/>
								元思考 V3 星池
							</label>
							<label className="flex items-center gap-2">
								<input
									type="checkbox"
									checked={agMetaGroup}
									onChange={(e) => setAgMetaGroup(e.target.checked)}
								/>
								星池 Group 聚合模式
							</label>
							<label className="flex items-center gap-2">
								<input
									type="checkbox"
									checked={agAutoDiary}
									onChange={(e) => setAgAutoDiary(e.target.checked)}
								/>
								允许写入 DailyNote
							</label>
							<label className="flex items-center gap-2">
								<input
									type="checkbox"
									checked={agOneRing}
									onChange={(e) => setAgOneRing(e.target.checked)}
								/>
								启用 OneRing 流水
							</label>
							<label className="flex items-center gap-2">
								<input
									type="checkbox"
									checked={agSyncPf}
									onChange={(e) => setAgSyncPf(e.target.checked)}
								/>
								ProjectForge 报告回写 OneRing
							</label>
							<label className="flex items-center gap-2 sm:col-span-2">
								<input
									type="checkbox"
									checked={agSyncA2a}
									onChange={(e) => setAgSyncA2a(e.target.checked)}
								/>
								A2A 新任务启动前自动召回记忆与流水
							</label>
						</div>
						<div className="space-y-2 border-t border-border/60 pt-3">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<Label htmlFor="vcp-agent-persona">
									角色提示词 / 人设（{agPersonaText.trim().length} 字）
								</Label>
								<div className="flex flex-wrap items-center gap-1.5">
									<input
										ref={fileInputRef}
										type="file"
										accept=".txt,.md,.markdown"
										className="hidden"
										onChange={handleLocalPersonaFile}
									/>
									<Button
										type="button"
										size="sm"
										variant="outline"
										onClick={() => fileInputRef.current?.click()}
									>
										<Upload className="mr-1 size-3.5" />
										本地文件导入
									</Button>
									{readableClients.length > 0 && (
										<Button
											type="button"
											size="sm"
											variant="outline"
											onClick={() => setShowNodeImport((v) => !v)}
										>
											<FileText className="mr-1 size-3.5" />
											从节点读取
										</Button>
									)}
									<Button
										type="button"
										size="sm"
										variant="outline"
										disabled={!agPersonaText.trim()}
										onClick={() =>
											setAgPersonaText((prev) => cleanVcpPersonaText(prev))
										}
									>
										<Sparkles className="mr-1 size-3.5" />
										清洗 VCP 标签
									</Button>
									{agPersonaText && (
										<Button
											type="button"
											size="sm"
											variant="ghost"
											onClick={() => setAgPersonaText("")}
										>
											清空
										</Button>
									)}
								</div>
							</div>
							<label className="flex items-center gap-2 text-xs text-muted-foreground">
								<input
									type="checkbox"
									checked={cleanOnImport}
									onChange={(e) => setCleanOnImport(e.target.checked)}
								/>
								导入文件时自动清洗 VCPChat 占位符与工具标签（仅保存至 VCPDeck 控制面，不修改 VCPToolBox 原文件）
							</label>
							{showNodeImport && readableClients.length > 0 && (
								<div className="space-y-2 rounded-lg border border-border/70 bg-secondary/20 p-2.5 text-xs">
									{scannedAgentFiles.length > 0 && (
										<div className="flex flex-wrap items-center gap-1.5">
											<span className="text-muted-foreground">节点可选人设：</span>
											{scannedAgentFiles.map((file) => (
												<button
													key={file}
													type="button"
													className="rounded border border-border/70 bg-background/70 px-2 py-0.5 text-[11px] hover:border-primary/60"
													onClick={() => {
														const root =
															vcpRootPath.trim() || "/opt/VCPToolBox";
														setImportPath(
															joinClientSubpath(
																joinClientSubpath(root, "Agent"),
																file,
															),
														);
													}}
												>
													{file}
												</button>
											))}
										</div>
									)}
									<div className="grid gap-2 sm:grid-cols-[180px_1fr_auto]">
										<select
											aria-label="选择受控节点"
											className="h-8 rounded border border-border bg-background px-2"
											value={importClientId}
											onChange={(e) => setImportClientId(e.target.value)}
										>
											{readableClients.map((c) => (
												<option key={c.clientId} value={c.clientId}>
													{c.name || c.hostname}
												</option>
											))}
										</select>
										<Input
											className="h-8 text-xs font-mono"
											placeholder="Agent/<name>.txt 绝对路径"
											value={importPath}
											onChange={(e) => setImportPath(e.target.value)}
										/>
										<Button
											type="button"
											size="sm"
											variant="secondary"
											disabled={importingPersona || !importClientId || !importPath.trim()}
											onClick={handleImportFromNode}
										>
											{importingPersona ? "读取中…" : "读取导入"}
										</Button>
									</div>
								</div>
							)}
							<textarea
								id="vcp-agent-persona"
								className="min-h-44 w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-xs leading-relaxed"
								placeholder="粘贴角色提示词，或导入 VCPToolBox/Agent/<name>.txt（存在 VCPDeck，A2A 派发该角色任务时会自动前置注入）…"
								value={agPersonaText}
								onChange={(e) => setAgPersonaText(e.target.value)}
							/>
						</div>
						<Button type="submit" disabled={saving}>
							保存角色绑定
						</Button>
					</form>
				</DialogContent>
			</Dialog>
		</div>
	);
}
