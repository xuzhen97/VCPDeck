import {
	parseMcpServersJson,
	type McpAuditLogInfo,
	type McpAuditStatus,
	isManagedMcpTransport,
	type McpExposureMode,
	type McpExternalTransport,
	type McpProfileBindingInput,
	type McpProfileInfo,
	type McpResolvedToolsPreview,
	type McpToolInfo,
	type McpUpstreamInfo,
	type OutboundProxyInfo,
	type ParsedStdioServerCandidate,
} from "@vcpdeck/shared";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useSdk } from "@/api/context";
import { useResource } from "@/api/hooks/use-resource";
import { useAuth } from "@/auth-context";
import { ErrorState, LoadingState } from "@/components/async-state";
import { PageHeading } from "@/components/page-heading";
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

import { McpOAuthSection } from "@/pages/mcp-oauth-section";

type McpTab = "profiles" | "upstreams" | "audit" | "oauth";

function parseHeadersLines(raw: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const line of raw.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const idx = trimmed.indexOf(":");
		if (idx <= 0) {
			throw new Error(`Header 格式无效（需要 Key: Value）: ${trimmed}`);
		}
		const key = trimmed.slice(0, idx).trim();
		const value = trimmed.slice(idx + 1).trim();
		if (!key || !value) {
			throw new Error(`Header 不能为空: ${trimmed}`);
		}
		out[key] = value;
	}
	return out;
}

function parseEnvLines(raw: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const line of raw.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const idx = trimmed.indexOf("=");
		if (idx <= 0) {
			throw new Error(`环境变量格式无效（需要 KEY=VALUE）: ${trimmed}`);
		}
		const key = trimmed.slice(0, idx).trim();
		const value = trimmed.slice(idx + 1);
		if (!key) {
			throw new Error(`环境变量名不能为空: ${trimmed}`);
		}
		out[key] = value;
	}
	return out;
}

function formatEnvLines(map: Record<string, string> | undefined): string {
	if (!map) return "";
	return Object.entries(map)
		.map(([k, v]) => `${k}=${v}`)
		.join("\n");
}

function parseArgsLines(raw: string): string[] {
	return raw
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
}

function splitCommaList(raw: string): string[] {
	return raw
		.split(",")
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

function StatusPill({
	tone,
	children,
}: {
	tone: "green" | "amber" | "red" | "slate";
	children: string;
}) {
	const styles = {
		green: "border-emerald-500/30 bg-emerald-500/10 text-emerald-500",
		amber: "border-amber-500/30 bg-amber-500/10 text-amber-500",
		red: "border-rose-500/30 bg-rose-500/10 text-rose-500",
		slate: "border-border bg-muted/40 text-muted-foreground",
	}[tone];
	return (
		<span
			className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${styles}`}
		>
			{children}
		</span>
	);
}

export function McpPage() {
	const [tab, setTab] = useState<McpTab>("profiles");
	return (
		<div className="space-y-6">
			<PageHeading
				title="MCP 网关"
				description="对外以 Streamable HTTP / CLI stdio 提供 VCPDeck 能力，对内聚合外部 MCP 并以懒加载节省上下文 Token。"
			/>
			<nav
				aria-label="MCP 网关导航"
				className="inline-flex rounded-2xl border border-border/70 bg-card/50 p-1 shadow-sm backdrop-blur-xl"
			>
				<Button
					variant={tab === "profiles" ? "secondary" : "ghost"}
					onClick={() => setTab("profiles")}
				>
					网关包（Profiles）
				</Button>
				<Button
					variant={tab === "upstreams" ? "secondary" : "ghost"}
					onClick={() => setTab("upstreams")}
				>
					上游服务（Upstreams）
				</Button>
				<Button
					variant={tab === "audit" ? "secondary" : "ghost"}
					onClick={() => setTab("audit")}
				>
					调用审计
				</Button>
				<Button
					variant={tab === "oauth" ? "secondary" : "ghost"}
					onClick={() => setTab("oauth")}
				>
					OAuth 认证
				</Button>
			</nav>
			{tab === "profiles" && <ProfilesSection />}
			{tab === "upstreams" && <UpstreamsSection />}
			{tab === "audit" && <AuditSection />}
			{tab === "oauth" && <McpOAuthSection />}
		</div>
	);
}

// ── 网关包（Profiles） ──

function ProfilesSection() {
	const sdk = useSdk();
	const load = useCallback(
		async (signal: AbortSignal) => {
			const [profiles, upstreams] = await Promise.all([
				sdk.mcp.profiles.list({ page: 1, pageSize: 100 }, signal),
				sdk.mcp.upstreams.list({ page: 1, pageSize: 100 }, signal),
			]);
			return { profiles: profiles.data, upstreams: upstreams.data };
		},
		[sdk],
	);
	const resource = useResource(load);

	const [editing, setEditing] = useState<McpProfileInfo | "new" | null>(null);
	const [connectProfile, setConnectProfile] = useState<McpProfileInfo | null>(null);
	const [preview, setPreview] = useState<McpResolvedToolsPreview | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	async function openPreview(profile: McpProfileInfo) {
		setActionError(null);
		try {
			setPreview(await sdk.mcp.profiles.resolvedTools(profile.id));
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		}
	}

	async function removeProfile(profile: McpProfileInfo) {
		setActionError(null);
		try {
			await sdk.mcp.profiles.delete(profile.id);
			resource.reload();
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		}
	}

	if (resource.loading) return <LoadingState label="正在加载 MCP 网关包…" />;
	if (resource.error) {
		return <ErrorState message="无法加载 MCP 网关包" onRetry={resource.reload} />;
	}

	const profiles = resource.data?.profiles ?? [];
	const upstreams = resource.data?.upstreams ?? [];

	return (
		<div className="space-y-4">
			<div className="flex items-center justify-between gap-4">
				<p className="text-sm text-muted-foreground">
					每个网关包对应独立接入端点 <code className="rounded bg-muted px-1">/api/mcp/:slug</code>
					，使用「设置 → Token」中的 Bearer Token 认证。
				</p>
				<Button onClick={() => setEditing("new")}>新建网关包</Button>
			</div>

			{actionError && (
				<p className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-400">
					{actionError}
				</p>
			)}

			<div className="grid gap-4 md:grid-cols-2">
				{profiles.map((p) => (
					<Card key={p.id}>
						<CardHeader className="flex flex-row items-start justify-between space-y-0 pb-3">
							<div className="space-y-1">
								<CardTitle className="flex items-center gap-2 text-base">
									<span>{p.name}</span>
									<code className="rounded bg-muted px-1.5 py-0.5 text-xs font-normal">
										{p.slug}
									</code>
								</CardTitle>
								<p className="text-xs text-muted-foreground">
									{p.description || "无说明"}
								</p>
							</div>
							<div className="flex items-center gap-1.5">
								<StatusPill tone={p.exposureMode === "lazy-meta" ? "green" : "amber"}>
									{p.exposureMode === "lazy-meta" ? "懒加载省 Token" : "直出全量"}
								</StatusPill>
								<StatusPill tone={p.enabled ? "slate" : "red"}>
									{p.enabled ? "已启用" : "已停用"}
								</StatusPill>
							</div>
						</CardHeader>
						<CardContent className="space-y-3">
							<div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
								<span>已聚合工具：{p.resolvedToolCount} 个</span>
								<span>输出上限：{Math.round(p.maxOutputBytes / 1024)} KB</span>
								<span>绑定上游：{p.bindings.length} 个</span>
							</div>
							{p.bindings.length > 0 && (
								<div className="flex flex-wrap gap-1.5">
									{p.bindings.map((b) => (
										<StatusPill key={b.id} tone="slate">
											{b.upstreamSlug}
										</StatusPill>
									))}
								</div>
							)}
							<div className="flex flex-wrap gap-2 pt-2">
								<Button size="sm" onClick={() => setConnectProfile(p)}>
									接入配置
								</Button>
								<Button size="sm" variant="outline" onClick={() => openPreview(p)}>
									工具 & Token 估算
								</Button>
								<Button size="sm" variant="outline" onClick={() => setEditing(p)}>
									编辑
								</Button>
								{p.slug !== "default" && (
									<Button
										size="sm"
										variant="destructive"
										onClick={() => removeProfile(p)}
									>
										删除
									</Button>
								)}
							</div>
						</CardContent>
					</Card>
				))}
			</div>

			{editing && (
				<ProfileEditorDialog
					initial={editing === "new" ? null : editing}
					upstreams={upstreams}
					onClose={() => setEditing(null)}
					onSaved={() => {
						setEditing(null);
						resource.reload();
					}}
				/>
			)}

			{connectProfile && (
				<ConnectGuideDialog
					profile={connectProfile}
					onClose={() => setConnectProfile(null)}
				/>
			)}

			<Dialog open={Boolean(preview)} onOpenChange={(o) => !o && setPreview(null)}>
				<DialogContent className="max-w-2xl">
					<DialogTitle>
						{preview?.profileSlug} — 生效工具与 Token 估算
					</DialogTitle>
					<DialogDescription>
						{preview
							? `共聚合 ${preview.totalTools} 个上游工具；当前 ${preview.exposureMode} 模式在 tools/list 暴露 ${preview.exposedOnListCount} 个工具定义，约 ${preview.estimatedCurrentTokens} Token（全量直出约 ${preview.estimatedEagerTokens} Token）。`
							: ""}
					</DialogDescription>
					<div className="mt-3 max-h-80 divide-y divide-border/50 overflow-y-auto rounded-lg border border-border/60">
						{preview?.tools.map((t) => (
							<div key={t.id} className="flex items-start justify-between gap-3 p-2.5 text-xs">
								<div>
									<code className="font-medium">{t.exposedName}</code>
									<p className="mt-0.5 text-muted-foreground">{t.summary}</p>
								</div>
								<StatusPill tone={t.riskLevel === "write" ? "amber" : "slate"}>
									{t.riskLevel}
								</StatusPill>
							</div>
						))}
						{preview?.tools.length === 0 && (
							<p className="p-4 text-center text-xs text-muted-foreground">
								当前无生效工具
							</p>
						)}
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
}

function ProfileEditorDialog({
	initial,
	upstreams,
	onClose,
	onSaved,
}: {
	initial: McpProfileInfo | null;
	upstreams: McpUpstreamInfo[];
	onClose: () => void;
	onSaved: () => void;
}) {
	const sdk = useSdk();
	const [slug, setSlug] = useState(initial?.slug ?? "");
	const [name, setName] = useState(initial?.name ?? "");
	const [description, setDescription] = useState(initial?.description ?? "");
	const [exposureMode, setExposureMode] = useState<McpExposureMode>(
		initial?.exposureMode ?? "lazy-meta",
	);
	const [maxOutputKb, setMaxOutputKb] = useState(
		String(Math.round((initial?.maxOutputBytes ?? 16384) / 1024)),
	);
	const [pinnedRaw, setPinnedRaw] = useState(
		(initial?.pinnedTools ?? []).join(", "),
	);
	const [enabled, setEnabled] = useState(initial?.enabled ?? true);
	const [bindingsMap, setBindingsMap] = useState<
		Record<string, { checked: boolean; allow: string; deny: string }>
	>(() => {
		const map: Record<string, { checked: boolean; allow: string; deny: string }> = {};
		const byId = new Map((initial?.bindings ?? []).map((b) => [b.upstreamId, b]));
		for (const u of upstreams) {
			const existing = byId.get(u.id);
			map[u.id] = {
				checked: Boolean(existing),
				allow: existing ? existing.allowTools.join(", ") : "",
				deny: existing ? existing.denyTools.join(", ") : "",
			};
		}
		return map;
	});
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function submit(e: FormEvent) {
		e.preventDefault();
		setError(null);
		setSaving(true);
		try {
			const bindings: McpProfileBindingInput[] = [];
			for (const u of upstreams) {
				const st = bindingsMap[u.id];
				if (!st?.checked) continue;
				bindings.push({
					upstreamId: u.id,
					allowTools: splitCommaList(st.allow),
					denyTools: splitCommaList(st.deny),
				});
			}
			const maxOutputBytes = Math.min(
				262144,
				Math.max(1024, (Number.parseInt(maxOutputKb, 10) || 16) * 1024),
			);
			const pinnedTools = splitCommaList(pinnedRaw);

			if (initial) {
				await sdk.mcp.profiles.update(initial.id, {
					name,
					description,
					exposureMode,
					maxOutputBytes,
					pinnedTools,
					enabled,
					bindings,
				});
			} else {
				await sdk.mcp.profiles.create({
					slug,
					name,
					description,
					exposureMode,
					maxOutputBytes,
					pinnedTools,
					enabled,
					bindings,
				});
			}
			onSaved();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setSaving(false);
		}
	}

	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
				<DialogTitle>{initial ? `编辑网关包 ${initial.slug}` : "新建 MCP 网关包"}</DialogTitle>
				<DialogDescription>
					组合 VCPDeck 与外部上游服务，并按需裁剪允许暴露的工具集。
				</DialogDescription>
				<form className="mt-4 space-y-4" onSubmit={submit}>
					<div className="grid gap-4 sm:grid-cols-2">
						{!initial && (
							<div className="space-y-1.5">
								<Label htmlFor="prof-slug">Slug（路由标识）</Label>
								<Input
									id="prof-slug"
									placeholder="例如 readonly 或 my_profile"
									value={slug}
									onChange={(e) => setSlug(e.target.value)}
									required
								/>
							</div>
						)}
						<div className="space-y-1.5">
							<Label htmlFor="prof-name">显示名称</Label>
							<Input
								id="prof-name"
								value={name}
								onChange={(e) => setName(e.target.value)}
								required
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="prof-mode">暴露模式</Label>
							<select
								id="prof-mode"
								className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
								value={exposureMode}
								onChange={(e) => setExposureMode(e.target.value as McpExposureMode)}
							>
								<option value="lazy-meta">lazy-meta（默认：4 个元工具懒加载，省 Token）</option>
								<option value="eager">eager（直出全部工具，适合 ≤15 个工具）</option>
							</select>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="prof-bytes">单次输出上限（KB，1–256）</Label>
							<Input
								id="prof-bytes"
								type="number"
								min={1}
								max={256}
								value={maxOutputKb}
								onChange={(e) => setMaxOutputKb(e.target.value)}
							/>
						</div>
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="prof-desc">说明</Label>
						<Input
							id="prof-desc"
							value={description}
							onChange={(e) => setDescription(e.target.value)}
						/>
					</div>
					{exposureMode === "lazy-meta" && (
						<div className="space-y-1.5">
							<Label htmlFor="prof-pinned">置顶高频工具（逗号分隔，可选）</Label>
							<Input
								id="prof-pinned"
								placeholder="如 vcpdeck__list_machines, vcpdeck__run_command"
								value={pinnedRaw}
								onChange={(e) => setPinnedRaw(e.target.value)}
							/>
						</div>
					)}
					<div className="space-y-2">
						<Label>绑定上游与工具裁剪（黑名单优先；白名单留空代表允许全部）</Label>
						<div className="space-y-2 rounded-lg border border-border/70 p-3">
							{upstreams.map((u) => {
								const st = bindingsMap[u.id] ?? { checked: false, allow: "", deny: "" };
								return (
									<div key={u.id} className="space-y-2 border-b border-border/40 pb-2 last:border-b-0 last:pb-0">
										<label className="flex items-center gap-2 text-sm font-medium">
											<input
												type="checkbox"
												checked={st.checked}
												onChange={(e) =>
													setBindingsMap((prev) => ({
														...prev,
														[u.id]: { ...st, checked: e.target.checked },
													}))
												}
											/>
											<span>{u.name}</span>
											<code className="text-xs text-muted-foreground">({u.slug}, {u.toolCount} 工具)</code>
										</label>
										{st.checked && (
											<div className="grid gap-2 pl-6 sm:grid-cols-2">
												<Input
													placeholder="allow glob，如 list_*, read_*"
													value={st.allow}
													onChange={(e) =>
														setBindingsMap((prev) => ({
															...prev,
															[u.id]: { ...st, allow: e.target.value },
														}))
													}
												/>
												<Input
													placeholder="deny glob，如 *delete*, run_*"
													value={st.deny}
													onChange={(e) =>
														setBindingsMap((prev) => ({
															...prev,
															[u.id]: { ...st, deny: e.target.value },
														}))
													}
												/>
											</div>
										)}
									</div>
								);
							})}
						</div>
					</div>
					<label className="flex items-center gap-2 text-sm">
						<input
							type="checkbox"
							checked={enabled}
							onChange={(e) => setEnabled(e.target.checked)}
						/>
						<span>启用该网关包</span>
					</label>
					{error && <p className="text-sm text-rose-400">{error}</p>}
					<div className="flex justify-end gap-2">
						<Button type="button" variant="outline" onClick={onClose}>
							取消
						</Button>
						<Button type="submit" disabled={saving}>
							{saving ? "保存中…" : "保存"}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function ConnectGuideDialog({
	profile,
	onClose,
}: {
	profile: McpProfileInfo;
	onClose: () => void;
}) {
	const origin = typeof window !== "undefined" ? window.location.origin : "https://your-vcpdeck";
	const endpoint = `${origin}/api/mcp/${profile.slug}`;
	const [copiedKey, setCopiedKey] = useState<string | null>(null);

	const httpConfig = useMemo(
		() =>
			JSON.stringify(
				{
					mcpServers: {
						[`vcpdeck-${profile.slug}`]: {
							type: "streamable-http",
							url: endpoint,
							headers: {
								Authorization: "Bearer <从「设置 → Token」创建的访问 Token>",
							},
						},
					},
				},
				null,
				2,
			),
		[endpoint, profile.slug],
	);

	const stdioConfig = useMemo(
		() =>
			JSON.stringify(
				{
					mcpServers: {
						[`vcpdeck-${profile.slug}`]: {
							command: "node",
							args: [
								"<path-to>/vcpdeck.cjs",
								"mcp",
								"stdio",
								`--profile=${profile.slug}`,
								`--server=${origin}`,
								"--token=<从「设置 → Token」创建的访问 Token>",
							],
						},
					},
				},
				null,
				2,
			),
		[origin, profile.slug],
	);

	async function copyText(key: string, value: string) {
		await navigator.clipboard?.writeText(value);
		setCopiedKey(key);
		setTimeout(() => setCopiedKey(null), 1500);
	}

	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className="max-w-2xl">
				<DialogTitle>接入配置：{profile.name}</DialogTitle>
				<DialogDescription>
					在「设置 → Token」创建一个可独立撤销的 Token 填入下述配置即可接入。
				</DialogDescription>
				<div className="mt-4 space-y-4">
					<div className="space-y-1.5">
						<div className="flex items-center justify-between">
							<Label>方式 1：Streamable HTTP（推荐，支持现代 MCP 客户端）</Label>
							<Button size="sm" variant="outline" onClick={() => copyText("http", httpConfig)}>
								{copiedKey === "http" ? "已复制" : "复制 JSON"}
							</Button>
						</div>
						<pre className="overflow-x-auto rounded-lg bg-black/30 p-3 text-xs">
							{httpConfig}
						</pre>
					</div>
					<div className="space-y-1.5">
						<div className="flex items-center justify-between">
							<Label>方式 2：CLI stdio 桥接（兼容仅支持 stdio 的客户端）</Label>
							<Button size="sm" variant="outline" onClick={() => copyText("stdio", stdioConfig)}>
								{copiedKey === "stdio" ? "已复制" : "复制 JSON"}
							</Button>
						</div>
						<pre className="overflow-x-auto rounded-lg bg-black/30 p-3 text-xs">
							{stdioConfig}
						</pre>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
}

// ── 上游服务（Upstreams） ──

function UpstreamsSection() {
	const sdk = useSdk();
	const load = useCallback(async (signal: AbortSignal) => {
		const [upstreams, proxies] = await Promise.all([
			sdk.mcp.upstreams.list({ page: 1, pageSize: 100 }, signal),
			sdk.proxies?.list({ page: 1, pageSize: 100 }, signal).catch(() => ({
				data: [] as OutboundProxyInfo[],
			})) ?? Promise.resolve({ data: [] as OutboundProxyInfo[] }),
		]);
		return { upstreams: upstreams.data, proxies: proxies.data };
	}, [sdk]);
	const resource = useResource(load);

	const [editing, setEditing] = useState<McpUpstreamInfo | "new" | null>(null);
	const [toolsTarget, setToolsTarget] = useState<McpUpstreamInfo | null>(null);
	const [upstreamTools, setUpstreamTools] = useState<McpToolInfo[]>([]);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	async function syncOne(u: McpUpstreamInfo) {
		setBusyId(u.id);
		setNotice(null);
		try {
			const res = await sdk.mcp.upstreams.sync(u.id);
			setNotice(
				`同步 ${res.upstreamSlug} 成功：共 ${res.toolCount} 个工具（新增 ${res.added}，更新 ${res.updated}，移除 ${res.removed}）`,
			);
			resource.reload();
		} catch (err) {
			setNotice(`同步失败：${err instanceof Error ? err.message : String(err)}`);
		} finally {
			setBusyId(null);
		}
	}

	async function openTools(u: McpUpstreamInfo) {
		setToolsTarget(u);
		const page = await sdk.mcp.upstreams.listTools(u.id, { page: 1, pageSize: 100 });
		setUpstreamTools(page.data);
	}

	async function removeUpstream(u: McpUpstreamInfo) {
		setNotice(null);
		try {
			await sdk.mcp.upstreams.delete(u.id);
			resource.reload();
		} catch (err) {
			setNotice(`删除失败：${err instanceof Error ? err.message : String(err)}`);
		}
	}

	if (resource.loading) return <LoadingState label="正在加载上游服务…" />;
	if (resource.error) {
		return <ErrorState message="无法加载上游服务" onRetry={resource.reload} />;
	}

	return (
		<div className="space-y-4">
			<div className="flex items-center justify-between gap-4">
				<p className="text-sm text-muted-foreground">
					支持内建 VCPDeck 控制面、远程 Streamable HTTP / Legacy SSE 与本机 stdio 子进程上游；敏感凭据使用独立根密钥加密存储。
				</p>
				<Button onClick={() => setEditing("new")}>接入上游 MCP</Button>
			</div>

			{notice && (
				<p className="rounded-lg border border-border/70 bg-muted/30 p-3 text-sm">
					{notice}
				</p>
			)}

			<div className="space-y-3">
				{resource.data?.upstreams.map((u) => (
					<Card key={u.id}>
						<CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
							<div className="space-y-1">
								<div className="flex flex-wrap items-center gap-2">
									<span className="font-medium">{u.name}</span>
									<code className="rounded bg-muted px-1.5 py-0.5 text-xs">{u.slug}</code>
									<StatusPill tone="slate">{u.transport}</StatusPill>
									{u.proxySlug && (
										<StatusPill tone="slate">{`代理: ${u.proxySlug}`}</StatusPill>
									)}
									<StatusPill
										tone={
											u.healthStatus === "healthy"
												? "green"
												: u.healthStatus === "error"
													? "red"
													: "amber"
										}
									>
										{u.healthStatus}
									</StatusPill>
									{!u.enabled && <StatusPill tone="red">已停用</StatusPill>}
								</div>
								<p className="text-xs text-muted-foreground">
									{u.transport === "stdio"
										? `cmd: ${[u.command, ...(u.args ?? [])].filter(Boolean).join(" ")}${u.cwd ? ` (cwd: ${u.cwd})` : ""}`
										: u.transport === "vcp-human"
											? "vcp-human://vcp-bridge"
											: (u.url ?? "builtin://vcpdeck")}{" "}
									· 工具数 {u.toolCount}
									{u.hasSecrets
										? u.transport === "stdio"
											? ` · 已加密环境变量: ${u.secretEnvNames.join(", ")}`
											: ` · 已加密凭据键: ${u.secretHeaderNames.join(", ")}`
										: ""}
								</p>
								{u.lastErrorMessage && (
									<p className="text-xs text-rose-400">{u.lastErrorMessage}</p>
								)}
							</div>
							<div className="flex flex-wrap gap-2">
								<Button
									size="sm"
									disabled={busyId === u.id}
									onClick={() => syncOne(u)}
								>
									{busyId === u.id ? "同步中…" : "测试并同步"}
								</Button>
								<Button size="sm" variant="outline" onClick={() => openTools(u)}>
									查看工具
								</Button>
								<Button size="sm" variant="outline" onClick={() => setEditing(u)}>
									编辑
								</Button>
								{!isManagedMcpTransport(u.transport) && (
									<Button
										size="sm"
										variant="destructive"
										onClick={() => removeUpstream(u)}
									>
										删除
									</Button>
								)}
							</div>
						</CardContent>
					</Card>
				))}
			</div>

			{editing && (
				<UpstreamEditorDialog
					initial={editing === "new" ? null : editing}
					proxies={resource.data?.proxies ?? []}
					onClose={() => setEditing(null)}
					onSaved={() => {
						setEditing(null);
						resource.reload();
					}}
				/>
			)}

			<Dialog
				open={Boolean(toolsTarget)}
				onOpenChange={(o) => !o && setToolsTarget(null)}
			>
				<DialogContent className="max-w-2xl">
					<DialogTitle>{toolsTarget?.name} — 缓存工具目录</DialogTitle>
					<DialogDescription>
						展示经 Schema 瘦身压缩后的网关目录条目。
					</DialogDescription>
					<div className="mt-3 max-h-80 divide-y divide-border/50 overflow-y-auto rounded-lg border border-border/60">
						{upstreamTools.map((t) => (
							<div key={t.id} className="p-2.5 text-xs">
								<div className="flex items-center justify-between gap-2">
									<code className="font-medium">{t.exposedName}</code>
									<StatusPill tone={t.riskLevel === "write" ? "amber" : "slate"}>
										{t.riskLevel}
									</StatusPill>
								</div>
								<p className="mt-0.5 text-muted-foreground">{t.summary}</p>
							</div>
						))}
						{upstreamTools.length === 0 && (
							<p className="p-4 text-center text-xs text-muted-foreground">
								尚未同步工具，请先点击「测试并同步」。
							</p>
						)}
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
}

function UpstreamEditorDialog({
	initial,
	proxies,
	onClose,
	onSaved,
}: {
	initial: McpUpstreamInfo | null;
	proxies: OutboundProxyInfo[];
	onClose: () => void;
	onSaved: () => void;
}) {
	const sdk = useSdk();
	const { identity } = useAuth();
	const isBuiltin = Boolean(initial && isManagedMcpTransport(initial.transport));
	const [slug, setSlug] = useState(initial?.slug ?? "");
	const [name, setName] = useState(initial?.name ?? "");
	const [description, setDescription] = useState(initial?.description ?? "");
	const [transport, setTransport] = useState<McpExternalTransport>(
		initial && !isManagedMcpTransport(initial.transport)
			? (initial.transport as McpExternalTransport)
			: "streamable-http",
	);
	const [url, setUrl] = useState(initial?.url ?? "");
	const [command, setCommand] = useState(initial?.command ?? "");
	const [argsRaw, setArgsRaw] = useState((initial?.args ?? []).join("\n"));
	const [cwd, setCwd] = useState(initial?.cwd ?? "");
	const [publicEnvRaw, setPublicEnvRaw] = useState(
		formatEnvLines(initial?.publicEnv),
	);
	const [timeoutMs, setTimeoutMs] = useState(
		String(initial?.timeoutMs ?? 30000),
	);
	const [proxyId, setProxyId] = useState<string>(initial?.proxyId ?? "");
	const [secretHeadersRaw, setSecretHeadersRaw] = useState("");
	const [secretEnvRaw, setSecretEnvRaw] = useState("");
	const [clearSecrets, setClearSecrets] = useState(false);
	const [enabled, setEnabled] = useState(initial?.enabled ?? true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const [jsonImportOpen, setJsonImportOpen] = useState(false);
	const [jsonImportRaw, setJsonImportRaw] = useState("");
	const [jsonCandidates, setJsonCandidates] = useState<ParsedStdioServerCandidate[]>([]);
	const [selectedCandidateKey, setSelectedCandidateKey] = useState("");

	const isStdio = transport === "stdio";
	const stdioBlockedByRole =
		!isBuiltin &&
		(isStdio || initial?.transport === "stdio") &&
		identity !== null &&
		!identity.isAdmin;

	function applyCandidate(candidate: ParsedStdioServerCandidate) {
		setSlug(candidate.suggestedSlug);
		setName(candidate.name);
		setTransport("stdio");
		setCommand(candidate.command);
		setArgsRaw(candidate.args.join("\n"));
		setCwd(candidate.cwd ?? "");
		setSecretEnvRaw(formatEnvLines(candidate.env));
		setPublicEnvRaw("");
		if (timeoutMs === "30000") setTimeoutMs("60000");
	}

	function handleParseMcpJson() {
		setError(null);
		try {
			const list = parseMcpServersJson(jsonImportRaw);
			setJsonCandidates(list);
			const first = list[0];
			if (first) {
				setSelectedCandidateKey(first.key);
				applyCandidate(first);
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		}
	}

	function handleTransportChange(next: McpExternalTransport) {
		setTransport(next);
		if (!initial) {
			if (next === "stdio" && timeoutMs === "30000") {
				setTimeoutMs("60000");
			} else if (next !== "stdio" && timeoutMs === "60000") {
				setTimeoutMs("30000");
			}
		}
	}

	async function submit(e: FormEvent) {
		e.preventDefault();
		setError(null);
		setSaving(true);
		try {
			const parsedTimeout = Number.parseInt(timeoutMs, 10) || (isStdio ? 60000 : 30000);
			if (initial) {
				if (isBuiltin) {
					await sdk.mcp.upstreams.update(initial.id, {
						name,
						description,
						enabled,
					});
				} else if (isStdio) {
					const secretEnv = clearSecrets
						? null
						: secretEnvRaw.trim().length > 0
							? parseEnvLines(secretEnvRaw)
							: undefined;
					await sdk.mcp.upstreams.update(initial.id, {
						name,
						description,
						enabled,
						transport: "stdio",
						command,
						args: parseArgsLines(argsRaw),
						cwd: cwd.trim() || null,
						timeoutMs: parsedTimeout,
						publicEnv: parseEnvLines(publicEnvRaw),
						proxyId: proxyId || null,
						...(secretEnv !== undefined ? { secretEnv } : {}),
					});
				} else {
					const secretHeaders = clearSecrets
						? null
						: secretHeadersRaw.trim().length > 0
							? parseHeadersLines(secretHeadersRaw)
							: undefined;
					await sdk.mcp.upstreams.update(initial.id, {
						name,
						description,
						enabled,
						transport,
						url,
						timeoutMs: parsedTimeout,
						proxyId: proxyId || null,
						...(secretHeaders !== undefined ? { secretHeaders } : {}),
					});
				}
			} else if (isStdio) {
				const secretEnv =
					secretEnvRaw.trim().length > 0 ? parseEnvLines(secretEnvRaw) : {};
				await sdk.mcp.upstreams.create({
					slug,
					name,
					description,
					transport: "stdio",
					command,
					args: parseArgsLines(argsRaw),
					cwd: cwd.trim() || null,
					timeoutMs: parsedTimeout,
					enabled,
					publicEnv: parseEnvLines(publicEnvRaw),
					secretEnv,
					proxyId: proxyId || null,
				});
			} else {
				const secretHeaders =
					secretHeadersRaw.trim().length > 0
						? parseHeadersLines(secretHeadersRaw)
						: {};
				await sdk.mcp.upstreams.create({
					slug,
					name,
					description,
					transport,
					url,
					timeoutMs: parsedTimeout,
					enabled,
					secretHeaders,
					proxyId: proxyId || null,
				});
			}
			onSaved();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setSaving(false);
		}
	}

	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
				<DialogTitle>{initial ? `编辑上游 ${initial.slug}` : "接入 MCP 上游"}</DialogTitle>
				<DialogDescription>
					{isBuiltin
						? "内建 VCPDeck 上游仅可调整显示名称、说明与开关。"
						: isStdio
							? "在 Server 本机按需拉起 stdio 子进程（仅管理员可配置），敏感环境变量加密入库后不再回显。"
							: "支持 http/https 上游，敏感认证 Header 加密入库后不再回显。"}
				</DialogDescription>

				{!initial && (
					<div className="mt-3 rounded-lg border border-border/70 bg-muted/20 p-3">
						<div className="flex items-center justify-between">
							<span className="text-xs font-medium">
								标准 <code className="rounded bg-muted px-1">mcpServers</code> JSON 一键导入
							</span>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => setJsonImportOpen((v) => !v)}
							>
								{jsonImportOpen ? "收起" : "粘贴 JSON 导入"}
							</Button>
						</div>
						{jsonImportOpen && (
							<div className="mt-2 space-y-2">
								<textarea
									aria-label="mcpServers JSON"
									rows={5}
									className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
									placeholder={'{\n  "mcpServers": {\n    "github": {\n      "command": "npx",\n      "args": ["-y", "@modelcontextprotocol/server-github"],\n      "env": { "GITHUB_PERSONAL_ACCESS_TOKEN": "..." }\n    }\n  }\n}'}
									value={jsonImportRaw}
									onChange={(e) => setJsonImportRaw(e.target.value)}
								/>
								<div className="flex flex-wrap items-center gap-2">
									<Button type="button" size="sm" onClick={handleParseMcpJson}>
										解析并填充
									</Button>
									{jsonCandidates.length > 1 && (
										<select
											aria-label="选择导入服务"
											className="h-8 rounded-md border border-input bg-background px-2 text-xs"
											value={selectedCandidateKey}
											onChange={(e) => {
												const nextKey = e.target.value;
												setSelectedCandidateKey(nextKey);
												const found = jsonCandidates.find((c) => c.key === nextKey);
												if (found) applyCandidate(found);
											}}
										>
											{jsonCandidates.map((c) => (
												<option key={c.key} value={c.key}>
													{c.key} ({c.command})
												</option>
											))}
										</select>
									)}
								</div>
							</div>
						)}
					</div>
				)}

				<form className="mt-4 space-y-3" onSubmit={submit}>
					{!initial && (
						<div className="space-y-1">
							<Label htmlFor="up-slug">Slug（工具前缀）</Label>
							<Input
								id="up-slug"
								placeholder="例如 nocturne_memory 或 github"
								value={slug}
								onChange={(e) => setSlug(e.target.value)}
								required
							/>
						</div>
					)}
					<div className="space-y-1">
						<Label htmlFor="up-name">名称</Label>
						<Input
							id="up-name"
							value={name}
							onChange={(e) => setName(e.target.value)}
							required
						/>
					</div>
					<div className="space-y-1">
						<Label htmlFor="up-desc">说明</Label>
						<Input
							id="up-desc"
							value={description}
							onChange={(e) => setDescription(e.target.value)}
						/>
					</div>
					{!isBuiltin && (
						<>
							<div className="grid gap-3 sm:grid-cols-2">
								<div className="space-y-1">
									<Label htmlFor="up-transport">传输协议</Label>
									<select
										id="up-transport"
										className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
										value={transport}
										onChange={(e) =>
											handleTransportChange(e.target.value as McpExternalTransport)
										}
									>
										<option value="streamable-http">Streamable HTTP</option>
										<option value="sse">Legacy HTTP + SSE</option>
										<option value="stdio">本地子进程（Stdio）</option>
									</select>
								</div>
								<div className="space-y-1">
									<Label htmlFor="up-timeout">超时（ms）</Label>
									<Input
										id="up-timeout"
										type="number"
										min={1000}
										max={300000}
										value={timeoutMs}
										onChange={(e) => setTimeoutMs(e.target.value)}
									/>
								</div>
							</div>

							{isStdio ? (
								<>
									<div className="space-y-1">
										<Label htmlFor="up-command">启动命令（Command）</Label>
										<Input
											id="up-command"
											placeholder="例如 npx"
											value={command}
											onChange={(e) => setCommand(e.target.value)}
											required
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="up-args">命令参数（每行一个参数）</Label>
										<textarea
											id="up-args"
											rows={3}
											className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
											placeholder={"-y\n@modelcontextprotocol/server-github"}
											value={argsRaw}
											onChange={(e) => setArgsRaw(e.target.value)}
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="up-cwd">工作目录（可选 cwd）</Label>
										<Input
											id="up-cwd"
											placeholder="留空则使用 Server 默认工作目录"
											value={cwd}
											onChange={(e) => setCwd(e.target.value)}
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="up-public-env">普通环境变量（每行 `KEY=VALUE`）</Label>
										<textarea
											id="up-public-env"
											rows={2}
											className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
											placeholder={"NODE_ENV=production"}
											value={publicEnvRaw}
											onChange={(e) => setPublicEnvRaw(e.target.value)}
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="up-secret-env">
											敏感环境变量（每行 `KEY=VALUE`
											{initial?.hasSecrets && initial.transport === "stdio"
												? "，留空保留原加密凭据"
												: ""}
											）
										</Label>
										<textarea
											id="up-secret-env"
											rows={3}
											className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
											placeholder={"GITHUB_PERSONAL_ACCESS_TOKEN=ghp_..."}
											value={secretEnvRaw}
											onChange={(e) => setSecretEnvRaw(e.target.value)}
											disabled={clearSecrets}
										/>
										{initial?.hasSecrets && initial.transport === "stdio" && (
											<label className="flex items-center gap-2 text-xs text-muted-foreground">
												<input
													type="checkbox"
													checked={clearSecrets}
													onChange={(e) => setClearSecrets(e.target.checked)}
												/>
												<span>清空全部已有加密环境变量</span>
											</label>
										)}
									</div>
								</>
							) : (
								<>
									<div className="space-y-1">
										<Label htmlFor="up-url">上游 URL</Label>
										<Input
											id="up-url"
											type="url"
											placeholder="https://example.com/mcp"
											value={url}
											onChange={(e) => setUrl(e.target.value)}
											required
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="up-secrets">
											敏感认证 Headers（每行 `Key: Value`
											{initial?.hasSecrets && initial.transport !== "stdio"
												? "，留空保留原加密凭据"
												: ""}
											）
										</Label>
										<textarea
											id="up-secrets"
											rows={3}
											className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
											placeholder={"Authorization: Bearer sk-..."}
											value={secretHeadersRaw}
											onChange={(e) => setSecretHeadersRaw(e.target.value)}
											disabled={clearSecrets}
										/>
										{initial?.hasSecrets && initial.transport !== "stdio" && (
											<label className="flex items-center gap-2 text-xs text-muted-foreground">
												<input
													type="checkbox"
													checked={clearSecrets}
													onChange={(e) => setClearSecrets(e.target.checked)}
												/>
												<span>清空全部已有加密 Header</span>
											</label>
										)}
									</div>
								</>
							)}
							<div className="space-y-1">
								<Label htmlFor="up-proxy">出站代理（可选）</Label>
								<select
									id="up-proxy"
									className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
									value={proxyId}
									onChange={(e) => setProxyId(e.target.value)}
								>
									<option value="">不使用代理（直连）</option>
									{proxies
										.filter((p) => p.enabled || p.id === proxyId)
										.map((p) => (
											<option key={p.id} value={p.id}>
												{p.name} ({p.slug} · {p.protocol})
												{!p.enabled ? " [已停用]" : ""}
											</option>
										))}
								</select>
							</div>
						</>
					)}
					<label className="flex items-center gap-2 text-sm">
						<input
							type="checkbox"
							checked={enabled}
							onChange={(e) => setEnabled(e.target.checked)}
						/>
						<span>启用该上游</span>
					</label>
					{stdioBlockedByRole && (
						<p className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-400">
							当前账号非管理员，仅管理员可创建或修改本机 stdio 上游。
						</p>
					)}
					{error && <p className="text-sm text-rose-400">{error}</p>}
					<div className="flex justify-end gap-2">
						<Button type="button" variant="outline" onClick={onClose}>
							取消
						</Button>
						<Button type="submit" disabled={saving || stdioBlockedByRole}>
							{saving ? "保存中…" : "保存"}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}

// ── 调用审计（Audit） ──

function AuditSection() {
	const sdk = useSdk();
	const [page, setPage] = useState(1);
	const [pageSize, setPageSize] = useState(20);
	const [status, setStatus] = useState<McpAuditStatus | "">("");
	const [profileInput, setProfileInput] = useState("");
	const [upstreamInput, setUpstreamInput] = useState("");
	const [profileFilter, setProfileFilter] = useState("");
	const [upstreamFilter, setUpstreamFilter] = useState("");

	const load = useCallback(
		(signal: AbortSignal) =>
			sdk.mcp.auditLogs.list(
				{
					page,
					pageSize,
					status: status || undefined,
					profileSlug: profileFilter || undefined,
					upstreamSlug: upstreamFilter || undefined,
				},
				signal,
			),
		[sdk, page, pageSize, status, profileFilter, upstreamFilter],
	);
	const resource = useResource(load);

	useEffect(() => {
		if (resource.data && page > resource.data.totalPages) {
			setPage(resource.data.totalPages);
		}
	}, [resource.data, page]);

	function applyFilters(event: FormEvent) {
		event.preventDefault();
		setProfileFilter(profileInput.trim());
		setUpstreamFilter(upstreamInput.trim());
		setPage(1);
	}

	function resetFilters() {
		setProfileInput("");
		setUpstreamInput("");
		setProfileFilter("");
		setUpstreamFilter("");
		setStatus("");
		setPage(1);
	}

	if (resource.loading) return <LoadingState label="正在加载调用审计…" />;
	if (resource.error) {
		return <ErrorState message="无法加载调用审计" onRetry={resource.reload} />;
	}

	const result = resource.data;
	const logs: McpAuditLogInfo[] = result?.data ?? [];
	const currentPage = result?.page ?? page;
	const totalPages = result?.totalPages ?? 1;
	const total = result?.total ?? 0;
	const hasActiveFilters = Boolean(status || profileFilter || upstreamFilter);

	return (
		<div className="space-y-4">
			<form
				onSubmit={applyFilters}
				className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center"
			>
				<Input
					aria-label="按 Profile 筛选"
					className="sm:w-44"
					placeholder="Profile slug"
					value={profileInput}
					onChange={(event) => setProfileInput(event.target.value)}
				/>
				<Input
					aria-label="按上游筛选"
					className="sm:w-44"
					placeholder="上游 slug"
					value={upstreamInput}
					onChange={(event) => setUpstreamInput(event.target.value)}
				/>
				<select
					aria-label="按状态筛选"
					className="h-10 rounded-lg border border-input bg-background/60 px-3 text-sm outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 sm:w-36"
					value={status}
					onChange={(event) => {
						setStatus(event.target.value as McpAuditStatus | "");
						setPage(1);
					}}
				>
					<option value="">全部状态</option>
					<option value="ok">ok</option>
					<option value="error">error</option>
					<option value="denied">denied</option>
				</select>
				<div className="flex gap-2">
					<Button size="sm" type="submit" variant="secondary">
						筛选
					</Button>
					{hasActiveFilters && (
						<Button
							size="sm"
							type="button"
							variant="ghost"
							onClick={resetFilters}
						>
							清空
						</Button>
					)}
				</div>
			</form>
			<Card>
				<CardHeader className="flex flex-row items-center justify-between space-y-0">
					<CardTitle className="text-base">
						最近 MCP 工具调用记录（仅记录元数据，不含入参或输出正文）
					</CardTitle>
					<Button
						size="sm"
						variant="outline"
						disabled={resource.refreshing}
						onClick={resource.reload}
					>
						{resource.refreshing ? "刷新中…" : "刷新"}
					</Button>
				</CardHeader>
				<CardContent>
					{logs.length === 0 ? (
						<p className="text-sm text-muted-foreground">暂无调用记录</p>
					) : (
						<div className="overflow-x-auto">
							<table className="w-full text-left text-xs">
								<thead className="border-b border-border/60 text-muted-foreground">
									<tr>
										<th className="py-2 pr-3">时间</th>
										<th className="py-2 pr-3">Profile</th>
										<th className="py-2 pr-3">工具</th>
										<th className="py-2 pr-3">操作者</th>
										<th className="py-2 pr-3">状态</th>
										<th className="py-2 pr-3">耗时</th>
										<th className="py-2">输出</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-border/40">
									{logs.map((row) => (
										<tr key={row.id}>
											<td className="py-2 pr-3 text-muted-foreground">
												{row.createdAt}
											</td>
											<td className="py-2 pr-3">{row.profileSlug}</td>
											<td className="py-2 pr-3">
												<code>{row.toolName}</code>
											</td>
											<td className="py-2 pr-3">{row.actorName ?? "-"}</td>
											<td className="py-2 pr-3">
												<StatusPill
													tone={
														row.status === "ok"
															? "green"
															: row.status === "denied"
																? "amber"
																: "red"
													}
												>
													{row.status}
												</StatusPill>
												{row.errorCode && (
													<code className="ml-1.5 text-[11px] text-muted-foreground">
														{row.errorCode}
													</code>
												)}
											</td>
											<td className="py-2 pr-3">{row.durationMs} ms</td>
											<td className="py-2">
												{row.outputBytes} B{row.truncated ? "（已截断）" : ""}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</CardContent>
			</Card>
			{result && totalPages > 0 && (
				<div className="flex flex-wrap items-center justify-between gap-3 text-sm">
					<p className="text-muted-foreground">
						第 {currentPage} / {totalPages} 页 · 共 {total} 条
					</p>
					<div className="flex flex-wrap items-center gap-2">
						<label className="flex items-center gap-1.5 text-muted-foreground">
							<span>每页</span>
							<select
								aria-label="每页条数"
								className="h-8 rounded-md border border-input bg-background/60 px-2 text-xs text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30"
								value={pageSize}
								onChange={(event) => {
									setPageSize(Number(event.target.value));
									setPage(1);
								}}
							>
								<option value={20}>20 条</option>
								<option value={50}>50 条</option>
								<option value={100}>100 条</option>
							</select>
						</label>
						<Button
							size="sm"
							variant="outline"
							disabled={currentPage <= 1 || resource.refreshing}
							onClick={() => setPage(1)}
						>
							首页
						</Button>
						<Button
							size="sm"
							variant="outline"
							disabled={currentPage <= 1 || resource.refreshing}
							onClick={() => setPage((value) => Math.max(1, value - 1))}
						>
							上一页
						</Button>
						<Button
							size="sm"
							variant="outline"
							disabled={currentPage >= totalPages || resource.refreshing}
							onClick={() =>
								setPage((value) => Math.min(totalPages, value + 1))
							}
						>
							下一页
						</Button>
						<Button
							size="sm"
							variant="outline"
							disabled={currentPage >= totalPages || resource.refreshing}
							onClick={() => setPage(totalPages)}
						>
							末页
						</Button>
					</div>
				</div>
			)}
		</div>
	);
}
