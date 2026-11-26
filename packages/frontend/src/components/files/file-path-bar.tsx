import type { ClientInfo, FileExecutionContext } from "@vcpdeck/shared";
import { ChevronRight, Pencil, ShieldAlert, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface FilePathBarProps {
	selectedRoot?: string;
	path: string;
	executionContext?: FileExecutionContext;
	client?: ClientInfo;
	onGoTo: (nextPath: string) => void;
	onNavigateAbsolute: (input: string) => boolean;
}

function buildDisplayPath(root: string, path: string): string {
	if (path === ".") return root;
	const sep = root.includes("\\") ? "\\" : "/";
	const trimmedRoot = root.replace(/[\\/]$/, "");
	return `${trimmedRoot}${sep}${path.replaceAll("/", sep)}`;
}

function resolvePrivilegeDisplay(
	executionContext?: FileExecutionContext,
	client?: ClientInfo,
): { elevated: boolean; label: string; title: string } | null {
	if (executionContext) {
		if (executionContext.elevated) {
			const modeText =
				executionContext.mode === "sudo-helper"
					? " (sudo-helper)"
					: executionContext.mode === "windows-system"
						? ""
						: "";
			return {
				elevated: true,
				label: `超管 · ${executionContext.runAs}${modeText}`,
				title: "当前文件操作默认以最高系统权限执行，关键系统根目录受硬保护红线限制",
			};
		}
		return {
			elevated: false,
			label: `普通权限 · ${executionContext.runAs}`,
			title: "当前节点未具备自动提权能力，受限于普通运行账户权限",
		};
	}

	const priv = client?.capabilityDetails?.privileged;
	if (!priv) return null;
	if (priv.available) {
		return {
			elevated: true,
			label: `超管 · ${priv.runAsUser}`,
			title: "当前机器具备非交互系统级最高权限",
		};
	}
	return {
		elevated: false,
		label: `普通权限 · ${priv.runAsUser}`,
		title: "当前机器特权探测不可用，请检查安装合规状态",
	};
}

/** 顶部面包屑、直达路径地址栏与执行身份徽章。 */
export function FilePathBar({
	selectedRoot,
	path,
	executionContext,
	client,
	onGoTo,
	onNavigateAbsolute,
}: FilePathBarProps) {
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState("");
	const [invalid, setInvalid] = useState(false);

	const breadcrumbs = path === "." ? [] : path.split("/");
	const fullPath = selectedRoot ? buildDisplayPath(selectedRoot, path) : "";
	const badge = resolvePrivilegeDisplay(executionContext, client);

	useEffect(() => {
		setEditing(false);
		setInvalid(false);
	}, [selectedRoot, path]);

	function startEditing() {
		if (!selectedRoot) return;
		setDraft(fullPath);
		setInvalid(false);
		setEditing(true);
	}

	function submitPath() {
		const ok = onNavigateAbsolute(draft);
		if (ok) {
			setEditing(false);
			setInvalid(false);
		} else {
			setInvalid(true);
		}
	}

	return (
		<div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
			<div className="min-w-0 flex-1">
				{!selectedRoot ? (
					<span className="text-base font-semibold">选择文件根</span>
				) : editing ? (
					<form
						className="flex items-center gap-2"
						onSubmit={(event) => {
							event.preventDefault();
							submitPath();
						}}
					>
						<Input
							aria-label="跳转路径"
							autoFocus
							value={draft}
							onChange={(event) => {
								setDraft(event.target.value);
								setInvalid(false);
							}}
							onKeyDown={(event) => {
								if (event.key === "Escape") {
									setEditing(false);
									setInvalid(false);
								}
							}}
							className={`h-8 font-mono text-sm ${invalid ? "border-red-500 focus-visible:ring-red-500" : ""}`}
						/>
						<Button type="submit" size="sm" variant="secondary">
							前往
						</Button>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							onClick={() => setEditing(false)}
						>
							取消
						</Button>
					</form>
				) : (
					<div className="flex min-w-0 items-center gap-1">
						<nav
							aria-label="当前目录"
							className="flex min-w-0 items-center gap-1 overflow-x-auto text-sm"
						>
							<button
								type="button"
								aria-label={`转到 ${selectedRoot}`}
								className="shrink-0 rounded-md px-2 py-1 font-mono font-semibold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
								onClick={() => onGoTo(".")}
							>
								{selectedRoot}
							</button>
							{breadcrumbs.map((segment, index) => {
								const target = breadcrumbs.slice(0, index + 1).join("/");
								const current = index === breadcrumbs.length - 1;
								return (
									<span
										key={target}
										className="flex shrink-0 items-center gap-1"
									>
										<ChevronRight className="size-3.5 text-muted-foreground" />
										<button
											type="button"
											aria-label={`转到 ${segment}`}
											aria-current={current ? "page" : undefined}
											className={`rounded-md px-2 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
												current
													? "font-semibold text-foreground"
													: "text-muted-foreground hover:bg-secondary hover:text-foreground"
											}`}
											onClick={() => onGoTo(target)}
										>
											{segment}
										</button>
									</span>
								);
							})}
						</nav>
						<Button
							type="button"
							size="icon"
							variant="ghost"
							className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
							aria-label="编辑路径"
							title="输入路径直达"
							onClick={startEditing}
						>
							<Pencil className="size-3.5" />
						</Button>
					</div>
				)}
			</div>

			{badge && (
				<span
					title={badge.title}
					data-testid="file-privilege-badge"
					className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
						badge.elevated
							? "border-emerald-500/30 bg-emerald-500/10 text-emerald-500"
							: "border-amber-500/30 bg-amber-500/10 text-amber-500"
					}`}
				>
					{badge.elevated ? (
						<ShieldCheck className="size-3.5" />
					) : (
						<ShieldAlert className="size-3.5" />
					)}
					<span>{badge.label}</span>
				</span>
			)}
		</div>
	);
}
