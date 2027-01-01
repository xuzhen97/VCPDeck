import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/auth-context";
import { PageHeading } from "@/components/page-heading";
import { IdentitiesPanel } from "@/pages/identities-panel";
import { ProfilePanel } from "@/pages/profile-panel";
import { StoragePanel } from "@/pages/storage-panel";
import { GitSshPanel } from "@/pages/git-ssh-panel";
import { TokensPanel } from "@/pages/tokens-panel";
import { TailnetCredentialsPanel } from "@/pages/tailnet-credentials-panel";
import { ProxiesPanel } from "@/pages/proxies-panel";
import { NotificationsPanel } from "@/pages/notifications-panel";
import { StudioConfigPanel } from "@/pages/studio-config-panel";
import { VcpBridgeSettingsPanel } from "@/pages/vcp-bridge-settings-panel";
import { LlmProvidersPanel } from "@/pages/llm-providers-panel";

/**
 * 设置模块：二级导航（个人资料 / Token / Git 密钥 / 存储 / Tailnet 凭据 / 身份管理）由 `ConsoleShell`
 * 按 URL 渲染，本组件只负责 section 校验与面板挂载。
 */
export function SettingsPage() {
	const { identity } = useAuth();
	const location = useLocation();
	// 只取 /settings/ 之后的第一段；无段时落到个人资料
	const section = /^\/settings\/([^/]+)/.exec(location.pathname)?.[1] ?? "profile";
	if (
		(section === "identities" ||
			section === "vcp-bridge" ||
			section === "studio-config" ||
			section === "llm-providers") &&
		!identity?.isAdmin
	)
		return <Navigate to="/settings/profile" replace />;
	if (
		![
			"profile",
			"tokens",
			"storage",
			"git-ssh",
			"tailnet",
			"proxies",
			"notifications",
			"vcp-bridge",
			"studio-config",
			"llm-providers",
			"identities",
		].includes(section)
	)
		return <Navigate to="/settings/profile" replace />;
	return (
		<div className="space-y-6">
			<PageHeading
				title="设置"
				description="管理个人资料、访问 Token、存储、Git 密钥与 Tailnet 凭据。"
			/>
			<p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-300">
				普通身份拥有全部远程业务权限，请仅创建可信操作者身份。
			</p>
			{section === "profile" && <ProfilePanel />}
			{section === "tokens" && <TokensPanel />}
			{section === "git-ssh" && <GitSshPanel />}
			{section === "tailnet" && <TailnetCredentialsPanel />}
			{section === "proxies" && <ProxiesPanel />}
			{section === "notifications" && <NotificationsPanel />}
			{section === "vcp-bridge" && identity?.isAdmin && (
				<VcpBridgeSettingsPanel />
			)}
			{section === "studio-config" && identity?.isAdmin && (
				<StudioConfigPanel />
			)}
			{section === "llm-providers" && identity?.isAdmin && (
				<LlmProvidersPanel />
			)}
			{section === "storage" && <StoragePanel />}
			{section === "identities" && identity?.isAdmin && <IdentitiesPanel />}
		</div>
	);
}
