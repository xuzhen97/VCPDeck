import {
	STORAGE_MEDIA_CATEGORIES,
	classifyStorageMimeCategory,
	type CleanupReleaseVersionsResult,
	type PurgeInactiveStorageSharesRequest,
	type StorageGcDiskOrphan,
	type StorageGcFileCandidate,
	type StorageGcPreview,
	type StorageGcRunRequest,
	type StorageGcRunResult,
	type StorageMediaCategory,
	type StorageReleaseArchivesSummary,
	type StorageResourceItem,
	type StorageShareInfo,
	type StorageShareStatus,
	type StorageStatsSummary,
} from "@vcpdeck/shared";
import {
	ChevronsLeft,
	ChevronsRight,
	ChevronLeft,
	ChevronRight,
	Copy,
	Download,
	Eye,
	File as FileIcon,
	FileArchive,
	FileText,
	Film,
	Image as ImageIcon,
	LayoutGrid,
	Link2,
	List,
	Lock,
	Music,
	Pencil,
	RefreshCw,
	Settings,
	Share2,
	Trash2,
	Unlock,
	Upload,
} from "lucide-react";
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type DragEvent,
	type FormEvent,
} from "react";
import { Link } from "react-router-dom";
import { useSdk } from "@/api/context";
import { startBrowserDownload } from "@/api/download-file";
import { useResource } from "@/api/hooks/use-resource";
import { ErrorState, LoadingState } from "@/components/async-state";
import { PageHeading } from "@/components/page-heading";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ReleaseCleanupCard } from "./release-cleanup-card";

type ResourceTab = "files" | "shares" | "releases" | "gc";
type ViewMode = "list" | "grid";
type GcInspectKind = "expired" | "pending" | "ghosts" | "orphans";

const CATEGORY_LABELS: Record<StorageMediaCategory, string> = {
	image: "图片",
	video: "视频",
	audio: "音频",
	document: "文档",
	archive: "压缩包",
	other: "其他",
};

function formatBytes(bytes: number): string {
	if (bytes >= 1024 * 1024 * 1024) {
		return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
	}
	if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
	if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${bytes} B`;
}

function formatDateTime(iso: string | null): string {
	if (!iso) return "永久保留";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return date.toLocaleString("zh-CN", { hour12: false });
}

function chunkItems<T>(items: T[], size = 100): T[][] {
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		chunks.push(items.slice(i, i + size));
	}
	return chunks;
}

function CategoryIcon({
	category,
	className = "size-4",
}: {
	category: StorageMediaCategory;
	className?: string;
}) {
	switch (category) {
		case "image":
			return <ImageIcon className={className} />;
		case "video":
			return <Film className={className} />;
		case "audio":
			return <Music className={className} />;
		case "document":
			return <FileText className={className} />;
		case "archive":
			return <FileArchive className={className} />;
		default:
			return <FileIcon className={className} />;
	}
}

/** 支持 indeterminate 三态的全选复选框。 */
function TriStateCheckbox({
	checked,
	indeterminate,
	disabled,
	ariaLabel,
	onChange,
}: {
	checked: boolean;
	indeterminate?: boolean;
	disabled?: boolean;
	ariaLabel: string;
	onChange: () => void;
}) {
	const ref = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (ref.current) {
			ref.current.indeterminate = Boolean(indeterminate && !checked);
		}
	}, [indeterminate, checked]);
	return (
		<input
			ref={ref}
			type="checkbox"
			aria-label={ariaLabel}
			checked={checked}
			disabled={disabled}
			onChange={onChange}
			className="size-4 cursor-pointer accent-primary"
		/>
	);
}

/** 统一完整分页栏：支持每页条数、首页/末页、紧凑页码与跳页直达。 */
function PaginationBar({
	page,
	pageSize,
	total,
	totalPages,
	pageSizeOptions = [20, 50, 100],
	onPageChange,
	onPageSizeChange,
	label = "分页导航",
}: {
	page: number;
	pageSize: number;
	total: number;
	totalPages: number;
	pageSizeOptions?: number[];
	onPageChange: (nextPage: number) => void;
	onPageSizeChange?: (nextPageSize: number) => void;
	label?: string;
}) {
	const safeTotalPages = Math.max(1, totalPages);
	const [jumpInput, setJumpInput] = useState(String(page));

	useEffect(() => {
		setJumpInput(String(page));
	}, [page]);

	const visiblePages = useMemo(() => {
		const pages = new Set<number>([1, safeTotalPages]);
		for (let p = Math.max(1, page - 2); p <= Math.min(safeTotalPages, page + 2); p++) {
			pages.add(p);
		}
		const sorted = Array.from(pages).sort((a, b) => a - b);
		const tokens: Array<number | "ellipsis"> = [];
		for (let i = 0; i < sorted.length; i++) {
			const cur = sorted[i]!;
			const prev = sorted[i - 1];
			if (prev !== undefined && cur - prev > 1) tokens.push("ellipsis");
			tokens.push(cur);
		}
		return tokens;
	}, [page, safeTotalPages]);

	if (total === 0) return null;

	const rangeStart = (page - 1) * pageSize + 1;
	const rangeEnd = Math.min(total, page * pageSize);

	function submitJump(e: FormEvent) {
		e.preventDefault();
		const target = Number(jumpInput.trim());
		if (!Number.isInteger(target)) return;
		const clamped = Math.min(safeTotalPages, Math.max(1, target));
		onPageChange(clamped);
	}

	return (
		<nav
			aria-label={label}
			className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-3 text-xs text-muted-foreground"
		>
			<div className="flex flex-wrap items-center gap-3">
				<span>
					显示第 {rangeStart}–{rangeEnd} 条 / 共 {total} 条（第 {page} /{" "}
					{safeTotalPages} 页）
				</span>
				{onPageSizeChange && (
					<label className="inline-flex items-center gap-1.5">
						<span>每页</span>
						<select
							aria-label={`${label}每页条数`}
							className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
							value={pageSize}
							onChange={(e) => onPageSizeChange(Number(e.target.value))}
						>
							{pageSizeOptions.map((opt) => (
								<option key={opt} value={opt}>
									{opt} 条
								</option>
							))}
						</select>
					</label>
				)}
			</div>

			<div className="flex flex-wrap items-center gap-1.5">
				<Button
					type="button"
					size="sm"
					variant="outline"
					className="h-8 min-h-8 px-2"
					aria-label="首页"
					disabled={page <= 1}
					onClick={() => onPageChange(1)}
				>
					<ChevronsLeft className="size-3.5" />
				</Button>
				<Button
					type="button"
					size="sm"
					variant="outline"
					className="h-8 min-h-8 px-2"
					aria-label="上一页"
					disabled={page <= 1}
					onClick={() => onPageChange(Math.max(1, page - 1))}
				>
					<ChevronLeft className="size-3.5" />
				</Button>

				{visiblePages.map((token, idx) =>
					token === "ellipsis" ? (
						<span key={`e-${idx}`} className="px-1">
							…
						</span>
					) : (
						<Button
							key={token}
							type="button"
							size="sm"
							variant={token === page ? "default" : "outline"}
							className="h-8 min-h-8 min-w-8 px-2 text-xs"
							onClick={() => onPageChange(token)}
						>
							{token}
						</Button>
					),
				)}

				<Button
					type="button"
					size="sm"
					variant="outline"
					className="h-8 min-h-8 px-2"
					aria-label="下一页"
					disabled={page >= safeTotalPages}
					onClick={() => onPageChange(Math.min(safeTotalPages, page + 1))}
				>
					<ChevronRight className="size-3.5" />
				</Button>
				<Button
					type="button"
					size="sm"
					variant="outline"
					className="h-8 min-h-8 px-2"
					aria-label="末页"
					disabled={page >= safeTotalPages}
					onClick={() => onPageChange(safeTotalPages)}
				>
					<ChevronsRight className="size-3.5" />
				</Button>

				{safeTotalPages > 1 && (
					<form onSubmit={submitJump} className="ml-1 inline-flex items-center gap-1">
						<span>跳至</span>
						<Input
							aria-label={`${label}跳至页码`}
							type="number"
							min={1}
							max={safeTotalPages}
							value={jumpInput}
							onChange={(e) => setJumpInput(e.target.value)}
							className="h-8 w-14 px-2 text-xs"
						/>
						<Button type="submit" size="sm" variant="ghost" className="h-8 min-h-8 px-2 text-xs">
							跳转
						</Button>
					</form>
				)}
			</div>
		</nav>
	);
}

/** 存储资源管理独立页面：资产总览、资源库（完整分页/批量选择与批量操作）、公开分享分页批量撤销、发版归档与 GC 对账。 */
export function StorageResourcesPage() {
	const sdk = useSdk();
	const [tab, setTab] = useState<ResourceTab>("files");
	const [viewMode, setViewMode] = useState<ViewMode>("list");

	// 资源库查询与分页状态
	const [q, setQ] = useState("");
	const [debouncedQ, setDebouncedQ] = useState("");
	const [namespace, setNamespace] = useState("");
	const [purpose, setPurpose] = useState("");
	const [category, setCategory] = useState<StorageMediaCategory | "">("");
	const [status, setStatus] = useState<"" | "completed" | "pending" | "failed">(
		"",
	);
	const [pinnedFilter, setPinnedFilter] = useState<"" | "true" | "false">("");
	const [sortBy, setSortBy] = useState<"createdAt" | "size" | "filename">(
		"createdAt",
	);
	const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");
	const [page, setPage] = useState(1);
	const [pageSize, setPageSize] = useState(20);

	// 公开分享查询与分页状态
	const [shareQ, setShareQ] = useState("");
	const [debouncedShareQ, setDebouncedShareQ] = useState("");
	const [shareStatus, setShareStatus] = useState<StorageShareStatus | "">("");
	const [shareSortOrder, setShareSortOrder] = useState<"desc" | "asc">("desc");
	const [sharePage, setSharePage] = useState(1);
	const [sharePageSize, setSharePageSize] = useState(20);

	useEffect(() => {
		const timer = window.setTimeout(() => {
			setDebouncedQ(q.trim());
			setPage(1);
		}, 200);
		return () => window.clearTimeout(timer);
	}, [q]);

	useEffect(() => {
		const timer = window.setTimeout(() => {
			setDebouncedShareQ(shareQ.trim());
			setSharePage(1);
		}, 200);
		return () => window.clearTimeout(timer);
	}, [shareQ]);

	const loadStats = useCallback(
		(signal: AbortSignal) => sdk.storage.getStats(signal),
		[sdk],
	);
	const statsRes = useResource<StorageStatsSummary>(loadStats);

	const loadFiles = useCallback(
		(signal: AbortSignal) =>
			sdk.storage.listFiles(
				{
					q: debouncedQ || undefined,
					namespace: namespace || undefined,
					purpose: purpose || undefined,
					category: category || undefined,
					status: status || undefined,
					pinned:
						pinnedFilter === ""
							? undefined
							: pinnedFilter === "true",
					sortBy,
					sortOrder,
					page,
					pageSize,
				},
				signal,
			),
		[
			sdk,
			debouncedQ,
			namespace,
			purpose,
			category,
			status,
			pinnedFilter,
			sortBy,
			sortOrder,
			page,
			pageSize,
		],
	);
	const filesRes = useResource(loadFiles);

	const loadShares = useCallback(
		(signal: AbortSignal) =>
			sdk.storageShares.list(
				{
					status: shareStatus || undefined,
					q: debouncedShareQ || undefined,
					sortOrder: shareSortOrder,
					page: sharePage,
					pageSize: sharePageSize,
				},
				signal,
			),
		[sdk, shareStatus, debouncedShareQ, shareSortOrder, sharePage, sharePageSize],
	);
	const sharesRes = useResource(loadShares);

	const loadReleaseArchives = useCallback(
		(signal: AbortSignal) => sdk.storage.listReleaseArchives(signal),
		[sdk],
	);
	const releaseArchivesRes =
		useResource<StorageReleaseArchivesSummary>(loadReleaseArchives);

	const loadGcPreview = useCallback(
		(signal: AbortSignal) => sdk.storage.previewGc({}, signal),
		[sdk],
	);
	const gcRes = useResource<StorageGcPreview>(loadGcPreview);

	const reloadAll = useCallback(() => {
		statsRes.reload();
		filesRes.reload();
		sharesRes.reload();
		releaseArchivesRes.reload();
		gcRes.reload();
	}, [statsRes, filesRes, sharesRes, releaseArchivesRes, gcRes]);

	// 批量选择与通用提示
	const [selectedIds, setSelectedIds] = useState<string[]>([]);
	const [batchBusy, setBatchBusy] = useState(false);
	const [notice, setNotice] = useState("");
	const [actionError, setActionError] = useState("");
	const [dragOver, setDragOver] = useState(false);

	// 弹窗状态
	const [uploadOpen, setUploadOpen] = useState(false);
	const [uploadFileObj, setUploadFileObj] = useState<File | null>(null);
	const [previewItem, setPreviewItem] = useState<StorageResourceItem | null>(
		null,
	);
	const [editItem, setEditItem] = useState<StorageResourceItem | null>(null);
	const [batchEditOpen, setBatchEditOpen] = useState(false);
	const [deleteTarget, setDeleteTarget] = useState<{
		ids: string[];
		label: string;
		hasActiveShares: boolean;
	} | null>(null);
	const [shareResult, setShareResult] = useState<{
		filename: string;
		url: string;
	} | null>(null);

	function showNotice(msg: string) {
		setNotice(msg);
		setActionError("");
		window.setTimeout(() => setNotice(""), 3500);
	}

	const currentPageItems = filesRes.data?.data ?? [];
	const currentPageIds = useMemo(
		() => currentPageItems.map((i) => i.id),
		[currentPageItems],
	);
	const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
	const pageSelectedCount = currentPageIds.filter((id) =>
		selectedSet.has(id),
	).length;
	const allPageSelected =
		currentPageIds.length > 0 && pageSelectedCount === currentPageIds.length;
	const somePageSelected = pageSelectedCount > 0 && !allPageSelected;

	function toggleSelect(id: string) {
		setSelectedIds((prev) =>
			prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
		);
	}

	function toggleSelectPage() {
		if (currentPageIds.length === 0) return;
		if (allPageSelected) {
			const pageSet = new Set(currentPageIds);
			setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
		} else {
			setSelectedIds((prev) => {
				const next = new Set(prev);
				for (const id of currentPageIds) next.add(id);
				return Array.from(next);
			});
		}
	}

	async function handleBatchPin(pinned: boolean) {
		if (selectedIds.length === 0) return;
		setBatchBusy(true);
		setActionError("");
		try {
			let updatedTotal = 0;
			let skippedTotal = 0;
			for (const chunk of chunkItems(selectedIds, 100)) {
				const res = await sdk.storage.batchUpdateFiles({
					ids: chunk,
					pinned,
				});
				updatedTotal += res.updatedIds.length;
				skippedTotal += res.skipped.length;
			}
			showNotice(
				`${pinned ? "批量锁定" : "批量解锁"}完成：成功 ${updatedTotal} 项${
					skippedTotal > 0 ? `，跳过 ${skippedTotal} 项` : ""
				}`,
			);
			reloadAll();
		} catch (error) {
			setActionError(
				error instanceof Error ? error.message : "批量更新锁定状态失败",
			);
		} finally {
			setBatchBusy(false);
		}
	}

	async function handleCreateShare(item: StorageResourceItem) {
		setActionError("");
		try {
			const res = await sdk.storageShares.create({ fileId: item.id });
			const fullUrl = new URL(res.sharePath, window.location.origin).toString();
			setShareResult({ filename: item.filename, url: fullUrl });
			statsRes.reload();
			filesRes.reload();
			sharesRes.reload();
		} catch (error) {
			setActionError(
				error instanceof Error ? error.message : "创建公开分享失败",
			);
		}
	}

	async function handleTogglePin(item: StorageResourceItem) {
		setActionError("");
		try {
			await sdk.storage.updateFile(item.id, { pinned: !item.pinned });
			showNotice(
				item.pinned
					? `已解除锁定：${item.filename}`
					: `已锁定防删：${item.filename}`,
			);
			statsRes.reload();
			filesRes.reload();
		} catch (error) {
			setActionError(
				error instanceof Error ? error.message : "切换锁定状态失败",
			);
		}
	}

	function handleDrop(event: DragEvent<HTMLDivElement>) {
		event.preventDefault();
		setDragOver(false);
		const dropped = event.dataTransfer.files?.[0];
		if (dropped) {
			setUploadFileObj(dropped);
			setUploadOpen(true);
		}
	}

	const stats = statsRes.data;
	const filesData = filesRes.data;
	const backendLabel =
		stats?.activeBackend === "alibaba" ? "阿里云盘" : "Local 本地存储";

	return (
		<div
			className="space-y-6"
			onDragOver={(e) => {
				e.preventDefault();
				setDragOver(true);
			}}
			onDragLeave={() => setDragOver(false)}
			onDrop={handleDrop}
		>
			<div className="flex flex-wrap items-start justify-between gap-4">
				<div className="space-y-1">
					<PageHeading
						title="存储资源"
						description="集中管理当前激活后端的文件资产、公开分享、发版归档与空间回收。"
					/>
					<div className="flex flex-wrap items-center gap-2 pt-1">
						<StatusChip tone="success" label={`当前后端：${backendLabel}`} />
						{stats && stats.inactiveBackendFileCount > 0 && (
							<StatusChip
								tone="warning"
								label={`另有 ${stats.inactiveBackendFileCount} 条记录位于非当前后端`}
							/>
						)}
					</div>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<Button variant="outline" size="sm" onClick={reloadAll}>
						<RefreshCw className="mr-1.5 size-4" />
						刷新
					</Button>
					<Button variant="outline" size="sm" asChild>
						<Link to="/settings/storage">
							<Settings className="mr-1.5 size-4" />
							后端设置
						</Link>
					</Button>
					<Button
						size="sm"
						onClick={() => {
							setUploadFileObj(null);
							setUploadOpen(true);
						}}
					>
						<Upload className="mr-1.5 size-4" />
						上传文件
					</Button>
				</div>
			</div>

			{dragOver && (
				<div className="rounded-xl border-2 border-dashed border-primary bg-primary/10 p-6 text-center text-sm font-medium text-primary">
					松开鼠标即可上传文件到「{backendLabel}」
				</div>
			)}

			{notice && (
				<div
					role="status"
					className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-300"
				>
					{notice}
				</div>
			)}
			{actionError && (
				<div
					role="alert"
					className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-300"
				>
					{actionError}
				</div>
			)}

			{/* 空间总览指标卡 */}
			{statsRes.loading && !stats ? (
				<LoadingState label="正在统计存储空间占用…" />
			) : statsRes.error && !stats ? (
				<ErrorState
					message="无法加载存储统计概览"
					onRetry={statsRes.reload}
				/>
			) : stats ? (
				<div className="space-y-3">
					<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
						<Card>
							<CardContent className="pt-5">
								<p className="text-xs text-muted-foreground">总占用空间</p>
								<p className="mt-1 text-2xl font-semibold">
									{formatBytes(stats.combinedBytes)}
								</p>
								<p className="mt-1 text-xs text-muted-foreground">
									文件 {formatBytes(stats.files.totalBytes)} + 发版{" "}
									{formatBytes(stats.releases.totalBytes)}
								</p>
							</CardContent>
						</Card>
						<Card>
							<CardContent className="pt-5">
								<p className="text-xs text-muted-foreground">文件资产数</p>
								<p className="mt-1 text-2xl font-semibold">
									{stats.files.totalCount}
								</p>
								<p className="mt-1 text-xs text-muted-foreground">
									锁定 {stats.files.pinnedCount} · 过期{" "}
									{stats.files.expiredCount} · pending{" "}
									{stats.files.pendingCount}
								</p>
							</CardContent>
						</Card>
						<Card>
							<CardContent className="pt-5">
								<p className="text-xs text-muted-foreground">活跃公开分享</p>
								<p className="mt-1 text-2xl font-semibold">
									{stats.activeShareCount}
								</p>
								<p className="mt-1 text-xs text-muted-foreground">
									关联文件删除前自动受保护
								</p>
							</CardContent>
						</Card>
						<Card>
							<CardContent className="pt-5">
								<p className="text-xs text-muted-foreground">发版归档</p>
								<p className="mt-1 text-2xl font-semibold">
									{stats.releases.versionCount} 版 /{" "}
									{stats.releases.archiveCount} 包
								</p>
								<p className="mt-1 text-xs text-muted-foreground">
									累计 {formatBytes(stats.releases.totalBytes)}
								</p>
							</CardContent>
						</Card>
					</div>

					{/* 命名空间快捷过滤条 */}
					{stats.byNamespace.length > 0 && (
						<div className="flex flex-wrap items-center gap-2 text-xs">
							<span className="text-muted-foreground">命名空间分布：</span>
							<button
								type="button"
								onClick={() => {
									setNamespace("");
									setPage(1);
									setTab("files");
								}}
								className={`rounded-full border px-2.5 py-1 transition ${
									namespace === ""
										? "border-primary bg-primary/15 text-primary"
										: "border-border/60 text-muted-foreground hover:border-border"
								}`}
							>
								全部 ({stats.files.totalCount})
							</button>
							{stats.byNamespace.map((b) => (
								<button
									key={b.key}
									type="button"
									onClick={() => {
										setNamespace(b.key === namespace ? "" : b.key);
										setPage(1);
										setTab("files");
									}}
									className={`rounded-full border px-2.5 py-1 transition ${
										namespace === b.key
											? "border-primary bg-primary/15 text-primary"
											: "border-border/60 text-muted-foreground hover:border-border"
									}`}
								>
									{b.key} · {b.count} ({formatBytes(b.bytes)})
								</button>
							))}
						</div>
					)}
				</div>
			) : null}

			{/* Tab 切换栏 */}
			<div
				role="tablist"
				aria-label="存储资源功能页签"
				className="flex flex-wrap gap-2 border-b border-border/60 pb-2"
			>
				{(
					[
						["files", "资源库"],
						["shares", "公开分享"],
						["releases", "发版归档"],
						["gc", "回收与对账"],
					] as const
				).map(([key, label]) => (
					<Button
						key={key}
						role="tab"
						aria-selected={tab === key}
						variant={tab === key ? "default" : "ghost"}
						size="sm"
						onClick={() => setTab(key)}
					>
						{label}
					</Button>
				))}
			</div>

			{/* Tab 1: 资源库 */}
			{tab === "files" && (
				<Card>
					<CardHeader className="space-y-3">
						<div className="flex flex-wrap items-center justify-between gap-3">
							<div className="flex flex-wrap items-center gap-2">
								<Input
									aria-label="搜索存储资源"
									placeholder="搜索文件名、备注或 key…"
									value={q}
									onChange={(e) => setQ(e.target.value)}
									className="w-56"
								/>
								<select
									aria-label="按媒体分类筛选"
									className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
									value={category}
									onChange={(e) => {
										setCategory(e.target.value as StorageMediaCategory | "");
										setPage(1);
									}}
								>
									<option value="">全部分类</option>
									{STORAGE_MEDIA_CATEGORIES.map((c) => (
										<option key={c} value={c}>
											{CATEGORY_LABELS[c]}
										</option>
									))}
								</select>
								<select
									aria-label="按用途筛选"
									className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
									value={purpose}
									onChange={(e) => {
										setPurpose(e.target.value);
										setPage(1);
									}}
								>
									<option value="">全部用途</option>
									<option value="manual">手动上传 (manual)</option>
									<option value="agent">Agent 产物 (agent)</option>
									<option value="job">Job 传输 (job)</option>
									<option value="pi_attachment">Pi 附件</option>
								</select>
								<select
									aria-label="按状态筛选"
									className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
									value={status}
									onChange={(e) => {
										setStatus(
											e.target.value as "" | "completed" | "pending" | "failed",
										);
										setPage(1);
									}}
								>
									<option value="">全部状态</option>
									<option value="completed">已完成</option>
									<option value="pending">待完成 (pending)</option>
									<option value="failed">失败</option>
								</select>
								<select
									aria-label="按锁定状态筛选"
									className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
									value={pinnedFilter}
									onChange={(e) => {
										setPinnedFilter(e.target.value as "" | "true" | "false");
										setPage(1);
									}}
								>
									<option value="">锁定/未锁定</option>
									<option value="true">仅已锁定</option>
									<option value="false">仅未锁定</option>
								</select>
								<select
									aria-label="排序方式"
									className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
									value={`${sortBy}:${sortOrder}`}
									onChange={(e) => {
										const [field, order] = e.target.value.split(":") as [
											"createdAt" | "size" | "filename",
											"desc" | "asc",
										];
										setSortBy(field);
										setSortOrder(order);
										setPage(1);
									}}
								>
									<option value="createdAt:desc">最新上传优先</option>
									<option value="createdAt:asc">最早上传优先</option>
									<option value="size:desc">体积从大到小</option>
									<option value="size:asc">体积从小到大</option>
									<option value="filename:asc">文件名 A-Z</option>
								</select>
							</div>

							<div className="flex items-center gap-1 rounded-md border border-border/60 p-0.5">
								<Button
									type="button"
									size="sm"
									variant={viewMode === "list" ? "secondary" : "ghost"}
									aria-label="列表视图"
									onClick={() => setViewMode("list")}
								>
									<List className="size-4" />
								</Button>
								<Button
									type="button"
									size="sm"
									variant={viewMode === "grid" ? "secondary" : "ghost"}
									aria-label="网格视图"
									onClick={() => setViewMode("grid")}
								>
									<LayoutGrid className="size-4" />
								</Button>
							</div>
						</div>

						{/* 全选与批量操作条 */}
						<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-secondary/15 px-3 py-2 text-sm">
							<label className="inline-flex cursor-pointer items-center gap-2">
								<TriStateCheckbox
									ariaLabel="全选本页资源"
									checked={allPageSelected}
									indeterminate={somePageSelected}
									disabled={currentPageIds.length === 0}
									onChange={toggleSelectPage}
								/>
								<span>
									{allPageSelected ? "取消全选本页" : "全选本页"}（本页{" "}
									{pageSelectedCount}/{currentPageIds.length}
									{selectedIds.length > pageSelectedCount
										? ` · 跨页共选 ${selectedIds.length}`
										: ""}
									）
								</span>
							</label>

							{selectedIds.length > 0 && (
								<div className="flex flex-wrap items-center gap-2">
									<Button
										size="sm"
										variant="outline"
										disabled={batchBusy}
										onClick={() => void handleBatchPin(true)}
									>
										<Lock className="mr-1.5 size-3.5" />
										批量锁定
									</Button>
									<Button
										size="sm"
										variant="outline"
										disabled={batchBusy}
										onClick={() => void handleBatchPin(false)}
									>
										<Unlock className="mr-1.5 size-3.5" />
										批量解锁
									</Button>
									<Button
										size="sm"
										variant="outline"
										disabled={batchBusy}
										onClick={() => setBatchEditOpen(true)}
									>
										<Pencil className="mr-1.5 size-3.5" />
										批量编辑
									</Button>
									<Button
										size="sm"
										variant="destructive"
										disabled={batchBusy}
										onClick={() => {
											const selectedRows = currentPageItems.filter((r) =>
												selectedSet.has(r.id),
											);
											setDeleteTarget({
												ids: selectedIds,
												label: `选中的 ${selectedIds.length} 个资源`,
												hasActiveShares:
													selectedRows.some((r) => r.activeShareCount > 0) ||
													selectedIds.length > selectedRows.length,
											});
										}}
									>
										<Trash2 className="mr-1.5 size-3.5" />
										批量删除 ({selectedIds.length})
									</Button>
									<Button
										size="sm"
										variant="ghost"
										disabled={batchBusy}
										onClick={() => setSelectedIds([])}
									>
										清空选择
									</Button>
								</div>
							)}
						</div>
					</CardHeader>

					<CardContent className="space-y-4">
						{filesRes.loading && !filesData ? (
							<LoadingState label="正在加载存储资源列表…" />
						) : filesRes.error && !filesData ? (
							<ErrorState
								message="无法加载存储资源列表"
								onRetry={filesRes.reload}
							/>
						) : !filesData || filesData.data.length === 0 ? (
							<div className="rounded-lg border border-dashed border-border/60 p-10 text-center text-sm text-muted-foreground">
								当前筛选条件下没有存储资源。您可以点击右上角「上传文件」或直接拖拽文件到此页面。
							</div>
						) : viewMode === "list" ? (
							<div className="divide-y divide-border/50 rounded-lg border border-border/60">
								{filesData.data.map((item) => (
									<div
										key={item.id}
										className={`flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-sm hover:bg-secondary/20 ${
											selectedSet.has(item.id) ? "bg-primary/5" : ""
										}`}
									>
										<div className="flex min-w-0 flex-1 items-start gap-3">
											<input
												type="checkbox"
												aria-label={`选择 ${item.filename}`}
												checked={selectedSet.has(item.id)}
												onChange={() => toggleSelect(item.id)}
												className="mt-1 size-4 cursor-pointer accent-primary"
											/>
											<div className="mt-0.5 text-muted-foreground">
												<CategoryIcon
													category={item.category}
													className="size-5"
												/>
											</div>
											<div className="min-w-0 flex-1 space-y-1">
												<div className="flex flex-wrap items-center gap-2">
													<span className="truncate font-medium">
														{item.filename}
													</span>
													<span className="rounded bg-secondary px-1.5 py-0.5 text-xs text-secondary-foreground">
														{item.namespace}
													</span>
													<span className="rounded border border-border/60 px-1.5 py-0.5 text-xs text-muted-foreground">
														{item.purpose}
													</span>
													{item.pinned && (
														<span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs text-amber-300">
															<Lock className="size-3" />
															已锁定
														</span>
													)}
													{item.activeShareCount > 0 && (
														<span className="inline-flex items-center gap-1 rounded bg-sky-500/15 px-1.5 py-0.5 text-xs text-sky-300">
															<Link2 className="size-3" />
															{item.activeShareCount} 分享
														</span>
													)}
													{item.expired && (
														<StatusChip tone="warning" label="已过期" />
													)}
													{item.status !== "completed" && (
														<StatusChip tone="warning" label={item.status} />
													)}
												</div>
												<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
													<span>{formatBytes(item.size)}</span>
													<span>上传于 {formatDateTime(item.createdAt)}</span>
													{item.expiresAt && (
														<span>到期：{formatDateTime(item.expiresAt)}</span>
													)}
													{item.note && (
														<span className="max-w-xs truncate text-foreground/80">
															备注：{item.note}
														</span>
													)}
													{item.tags.map((tag) => (
														<span
															key={tag}
															className="rounded border border-border/50 px-1.5 py-0.2 text-[11px]"
														>
															#{tag}
														</span>
													))}
												</div>
											</div>
										</div>

										<div className="flex shrink-0 flex-wrap items-center gap-1">
											{item.status === "completed" && item.previewable && (
												<Button
													size="sm"
													variant="ghost"
													title="预览"
													aria-label={`预览 ${item.filename}`}
													onClick={() => setPreviewItem(item)}
												>
													<Eye className="size-4" />
												</Button>
											)}
											{item.status === "completed" && (
												<Button
													size="sm"
													variant="ghost"
													title="下载"
													aria-label={`下载 ${item.filename}`}
													onClick={() =>
														startBrowserDownload(
															sdk.storage.downloadUrl(item.key),
															item.filename,
														)
													}
												>
													<Download className="size-4" />
												</Button>
											)}
											{item.status === "completed" && (
												<Button
													size="sm"
													variant="ghost"
													title="生成公开分享"
													aria-label={`分享 ${item.filename}`}
													onClick={() => void handleCreateShare(item)}
												>
													<Share2 className="size-4" />
												</Button>
											)}
											<Button
												size="sm"
												variant="ghost"
												title={item.pinned ? "解除锁定" : "锁定防误删"}
												aria-label={
													item.pinned
														? `解锁 ${item.filename}`
														: `锁定 ${item.filename}`
												}
												onClick={() => void handleTogglePin(item)}
											>
												{item.pinned ? (
													<Unlock className="size-4 text-amber-300" />
												) : (
													<Lock className="size-4" />
												)}
											</Button>
											<Button
												size="sm"
												variant="ghost"
												title="编辑元数据"
												aria-label={`编辑 ${item.filename}`}
												onClick={() => setEditItem(item)}
											>
												<Pencil className="size-4" />
											</Button>
											<Button
												size="sm"
												variant="ghost"
												title="删除"
												aria-label={`删除 ${item.filename}`}
												disabled={item.pinned}
												onClick={() =>
													setDeleteTarget({
														ids: [item.id],
														label: item.filename,
														hasActiveShares: item.activeShareCount > 0,
													})
												}
											>
												<Trash2 className="size-4 text-red-400" />
											</Button>
										</div>
									</div>
								))}
							</div>
						) : (
							<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
								{filesData.data.map((item) => (
									<div
										key={item.id}
										className={`flex flex-col overflow-hidden rounded-lg border bg-secondary/10 ${
											selectedSet.has(item.id)
												? "border-primary ring-1 ring-primary/40"
												: "border-border/60"
										}`}
									>
										<div className="relative flex h-36 items-center justify-center bg-background/50">
											{item.status === "completed" &&
											item.category === "image" ? (
												<img
													src={sdk.storage.previewUrl(item.key)}
													alt={item.filename}
													loading="lazy"
													className="h-full w-full object-cover"
												/>
											) : (
												<CategoryIcon
													category={item.category}
													className="size-10 text-muted-foreground"
												/>
											)}
											<input
												type="checkbox"
												aria-label={`选择 ${item.filename}`}
												checked={selectedSet.has(item.id)}
												onChange={() => toggleSelect(item.id)}
												className="absolute left-2 top-2 size-4 cursor-pointer accent-primary"
											/>
											{item.pinned && (
												<span className="absolute right-2 top-2 rounded bg-background/80 p-1 text-amber-300">
													<Lock className="size-3.5" />
												</span>
											)}
										</div>
										<div className="flex flex-1 flex-col justify-between gap-2 p-3 text-xs">
											<div className="space-y-1">
												<p className="truncate text-sm font-medium">
													{item.filename}
												</p>
												<p className="text-muted-foreground">
													{formatBytes(item.size)} · {item.namespace} ·{" "}
													{item.purpose}
												</p>
											</div>
											<div className="flex items-center justify-between border-t border-border/40 pt-2">
												<div className="flex items-center gap-1">
													{item.status === "completed" &&
														item.previewable && (
															<Button
																size="sm"
																variant="ghost"
																onClick={() => setPreviewItem(item)}
															>
																<Eye className="size-3.5" />
															</Button>
														)}
													{item.status === "completed" && (
														<Button
															size="sm"
															variant="ghost"
															onClick={() =>
																startBrowserDownload(
																	sdk.storage.downloadUrl(item.key),
																	item.filename,
																)
															}
														>
															<Download className="size-3.5" />
														</Button>
													)}
													{item.status === "completed" && (
														<Button
															size="sm"
															variant="ghost"
															onClick={() => void handleCreateShare(item)}
														>
															<Share2 className="size-3.5" />
														</Button>
													)}
												</div>
												<div className="flex items-center gap-1">
													<Button
														size="sm"
														variant="ghost"
														onClick={() => setEditItem(item)}
													>
														<Pencil className="size-3.5" />
													</Button>
													<Button
														size="sm"
														variant="ghost"
														disabled={item.pinned}
														onClick={() =>
															setDeleteTarget({
																ids: [item.id],
																label: item.filename,
																hasActiveShares: item.activeShareCount > 0,
															})
														}
													>
														<Trash2 className="size-3.5 text-red-400" />
													</Button>
												</div>
											</div>
										</div>
									</div>
								))}
							</div>
						)}

						{filesData && (
							<PaginationBar
								label="资源库分页"
								page={filesData.page}
								pageSize={filesData.pageSize}
								total={filesData.total}
								totalPages={filesData.totalPages}
								onPageChange={setPage}
								onPageSizeChange={(nextSize) => {
									setPageSize(nextSize);
									setPage(1);
								}}
							/>
						)}
					</CardContent>
				</Card>
			)}

			{/* Tab 2: 公开分享 */}
			{tab === "shares" && (
				<SharesTab
					shares={sharesRes.data?.data ?? []}
					total={sharesRes.data?.total ?? 0}
					page={sharesRes.data?.page ?? sharePage}
					pageSize={sharesRes.data?.pageSize ?? sharePageSize}
					totalPages={sharesRes.data?.totalPages ?? 1}
					q={shareQ}
					statusFilter={shareStatus}
					sortOrder={shareSortOrder}
					loading={sharesRes.loading}
					error={sharesRes.error}
					onQChange={setShareQ}
					onStatusFilterChange={(next) => {
						setShareStatus(next);
						setSharePage(1);
					}}
					onSortOrderChange={(next) => {
						setShareSortOrder(next);
						setSharePage(1);
					}}
					onPageChange={setSharePage}
					onPageSizeChange={(nextSize) => {
						setSharePageSize(nextSize);
						setSharePage(1);
					}}
					onRetry={sharesRes.reload}
					onPreviewFile={(s) => {
						if (!s.fileKey) return;
						setPreviewItem({
							id: s.fileId ?? s.id,
							key: s.fileKey,
							filename: s.filename,
							mimeType: s.mimeType,
							category: classifyStorageMimeCategory(s.mimeType, s.filename),
							size: s.fileSize ?? 0,
							sha256: "",
							status: "completed",
							storageKind: s.storageKind,
							purpose: "share",
							namespace: s.fileNamespace ?? "default",
							tags: [],
							note: null,
							pinned: false,
							jobId: null,
							clientId: "",
							expiresAt: null,
							expired: false,
							createdAt: s.createdAt,
							updatedAt: s.createdAt,
							activeShareCount: s.status === "active" ? 1 : 0,
							previewable: s.previewable,
							previewUrl: sdk.storage.previewUrl(s.fileKey),
							downloadUrl: sdk.storage.downloadUrl(s.fileKey),
						});
					}}
					onReissueShare={async (fileId, filename) => {
						const res = await sdk.storageShares.create({ fileId });
						const fullUrl = new URL(res.sharePath, window.location.origin).toString();
						setShareResult({ filename, url: fullUrl });
						reloadAll();
					}}
					onRevoke={async (id) => {
						await sdk.storageShares.revoke(id);
						showNotice("公开分享已撤销");
						reloadAll();
					}}
					onBatchRevoke={async (ids) => {
						let revokedTotal = 0;
						let skippedTotal = 0;
						for (const chunk of chunkItems(ids, 100)) {
							const res = await sdk.storageShares.batchRevoke({ ids: chunk });
							revokedTotal += res.revokedIds.length;
							skippedTotal += res.skipped.length;
						}
						showNotice(
							`批量撤销分享完成：已撤销 ${revokedTotal} 条${
								skippedTotal > 0 ? `，跳过 ${skippedTotal} 条` : ""
							}`,
						);
						reloadAll();
					}}
					onPurgeInactive={async (req) => {
						const res = await sdk.storageShares.purgeInactive(req);
						showNotice(`已清理 ${res.purgedCount} 条历史失效分享记录`);
						reloadAll();
						return res.purgedCount;
					}}
				/>
			)}

			{/* Tab 3: 发版归档 */}
			{tab === "releases" && (
				<div className="space-y-4">
					<ReleaseCleanupCard api={sdk.releases} />
					<ReleaseArchivesCard
						summary={releaseArchivesRes.data}
						loading={releaseArchivesRes.loading}
						error={releaseArchivesRes.error}
						onRetry={releaseArchivesRes.reload}
						onCleanupVersions={async (versions) => {
							const res = await sdk.releases.cleanupVersions(versions);
							showNotice(
								`已清理 ${res.cleanedVersions.length} 个历史版本的归档正文，释放 ${formatBytes(res.cleanedBytes)}${
									res.skipped.length > 0 ? `（跳过 ${res.skipped.length} 版）` : ""
								}`,
							);
							reloadAll();
							return res;
						}}
					/>
				</div>
			)}

			{/* Tab 4: 回收与对账 */}
			{tab === "gc" && (
				<GcTab
					preview={gcRes.data}
					loading={gcRes.loading}
					error={gcRes.error}
					onRefresh={gcRes.reload}
					onRun={async (req) => {
						const res = await sdk.storage.runGc(req);
						reloadAll();
						return res;
					}}
				/>
			)}

			{/* 上传弹窗 */}
			<UploadDialog
				open={uploadOpen}
				initialFile={uploadFileObj}
				onClose={() => setUploadOpen(false)}
				onUploaded={(res) => {
					setUploadOpen(false);
					showNotice(
						res.duplicateOf.length > 0
							? `已上传 ${res.item.filename}（检测到 ${res.duplicateOf.length} 个同内容文件）`
							: `已上传 ${res.item.filename}`,
					);
					reloadAll();
				}}
			/>

			{/* 预览弹窗 */}
			<PreviewDialog
				item={previewItem}
				onClose={() => setPreviewItem(null)}
			/>

			{/* 单个编辑元数据弹窗 */}
			<EditMetadataDialog
				item={editItem}
				onClose={() => setEditItem(null)}
				onSaved={() => {
					setEditItem(null);
					showNotice("资源元数据已更新");
					reloadAll();
				}}
			/>

			{/* 批量编辑元数据弹窗 */}
			<BatchEditDialog
				open={batchEditOpen}
				ids={selectedIds}
				onClose={() => setBatchEditOpen(false)}
				onSaved={(updatedCount, skippedCount) => {
					setBatchEditOpen(false);
					showNotice(
						`批量编辑完成：已更新 ${updatedCount} 项${
							skippedCount > 0 ? `，跳过 ${skippedCount} 项` : ""
						}`,
					);
					reloadAll();
				}}
			/>

			{/* 删除确认弹窗 */}
			<DeleteConfirmDialog
				target={deleteTarget}
				onClose={() => setDeleteTarget(null)}
				onConfirm={async (force) => {
					if (!deleteTarget) return;
					if (deleteTarget.ids.length === 1) {
						await sdk.storage.deleteFile(deleteTarget.ids[0]!, { force });
						showNotice(`已删除 ${deleteTarget.label}`);
						setSelectedIds((prev) =>
							prev.filter((id) => id !== deleteTarget.ids[0]),
						);
					} else {
						let deletedTotal = 0;
						let skippedTotal = 0;
						const deletedSet = new Set<string>();
						for (const chunk of chunkItems(deleteTarget.ids, 100)) {
							const res = await sdk.storage.batchDeleteFiles({
								ids: chunk,
								force,
							});
							deletedTotal += res.deletedIds.length;
							skippedTotal += res.skipped.length;
							for (const id of res.deletedIds) deletedSet.add(id);
						}
						showNotice(
							`批量删除完成：成功 ${deletedTotal}，跳过 ${skippedTotal}`,
						);
						setSelectedIds((prev) => prev.filter((id) => !deletedSet.has(id)));
					}
					setDeleteTarget(null);
					reloadAll();
				}}
			/>

			{/* 分享成功弹窗 */}
			<Dialog
				open={shareResult !== null}
				onOpenChange={(open) => {
					if (!open) setShareResult(null);
				}}
			>
				<DialogContent>
					<DialogTitle>公开分享链接已生成</DialogTitle>
					<DialogDescription>
						文件「{shareResult?.filename}」的公开下载链如下（创建后仅展示本次完整路径）：
					</DialogDescription>
					{shareResult && (
						<div className="mt-3 space-y-3">
							<Input
								readOnly
								value={shareResult.url}
								aria-label="公开分享链接"
							/>
							<div className="flex justify-end gap-2">
								<Button
									variant="outline"
									onClick={async () => {
										await navigator.clipboard?.writeText(shareResult.url);
										showNotice("分享链接已复制到剪贴板");
									}}
								>
									<Copy className="mr-1.5 size-4" />
									复制链接
								</Button>
								<Button onClick={() => setShareResult(null)}>完成</Button>
							</div>
						</div>
					)}
				</DialogContent>
			</Dialog>
		</div>
	);
}

function SharesTab({
	shares,
	total,
	page,
	pageSize,
	totalPages,
	q,
	statusFilter,
	sortOrder,
	loading,
	error,
	onQChange,
	onStatusFilterChange,
	onSortOrderChange,
	onPageChange,
	onPageSizeChange,
	onRetry,
	onPreviewFile,
	onReissueShare,
	onRevoke,
	onBatchRevoke,
	onPurgeInactive,
}: {
	shares: StorageShareInfo[];
	total: number;
	page: number;
	pageSize: number;
	totalPages: number;
	q: string;
	statusFilter: StorageShareStatus | "";
	sortOrder: "desc" | "asc";
	loading: boolean;
	error: unknown;
	onQChange: (q: string) => void;
	onStatusFilterChange: (status: StorageShareStatus | "") => void;
	onSortOrderChange: (sort: "desc" | "asc") => void;
	onPageChange: (page: number) => void;
	onPageSizeChange: (pageSize: number) => void;
	onRetry: () => void;
	onPreviewFile: (share: StorageShareInfo) => void;
	onReissueShare: (fileId: string, filename: string) => Promise<void>;
	onRevoke: (id: string) => Promise<void>;
	onBatchRevoke: (ids: string[]) => Promise<void>;
	onPurgeInactive: (req: PurgeInactiveStorageSharesRequest) => Promise<number>;
}) {
	const sdk = useSdk();
	const [selectedShareIds, setSelectedShareIds] = useState<string[]>([]);
	const [batchBusy, setBatchBusy] = useState(false);
	const [purgeAllConfirmOpen, setPurgeAllConfirmOpen] = useState(false);

	const pageIds = useMemo(() => shares.map((s) => s.id), [shares]);
	const selectedSet = useMemo(
		() => new Set(selectedShareIds),
		[selectedShareIds],
	);
	const selectedRowsOnPage = useMemo(
		() => shares.filter((s) => selectedSet.has(s.id)),
		[shares, selectedSet],
	);
	const selectedActiveIds = useMemo(
		() =>
			selectedRowsOnPage
				.filter((s) => s.status === "active")
				.map((s) => s.id),
		[selectedRowsOnPage],
	);
	const selectedInactiveIds = useMemo(
		() =>
			selectedRowsOnPage
				.filter((s) => s.status !== "active")
				.map((s) => s.id),
		[selectedRowsOnPage],
	);

	const pageSelectedCount = pageIds.filter((id) => selectedSet.has(id)).length;
	const allPageSelected =
		pageIds.length > 0 && pageSelectedCount === pageIds.length;
	const somePageSelected = pageSelectedCount > 0 && !allPageSelected;

	function toggleSelectShare(id: string) {
		setSelectedShareIds((prev) =>
			prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
		);
	}

	function toggleSelectAllPage() {
		if (pageIds.length === 0) return;
		if (allPageSelected) {
			const pageSet = new Set(pageIds);
			setSelectedShareIds((prev) => prev.filter((id) => !pageSet.has(id)));
		} else {
			setSelectedShareIds((prev) => {
				const next = new Set(prev);
				for (const id of pageIds) next.add(id);
				return Array.from(next);
			});
		}
	}

	async function runBatchRevoke() {
		const targets =
			selectedActiveIds.length > 0 ? selectedActiveIds : selectedShareIds;
		if (targets.length === 0) return;
		setBatchBusy(true);
		try {
			await onBatchRevoke(targets);
			const targetSet = new Set(targets);
			setSelectedShareIds((prev) => prev.filter((id) => !targetSet.has(id)));
		} finally {
			setBatchBusy(false);
		}
	}

	async function runBatchPurgeSelected() {
		if (selectedInactiveIds.length === 0) return;
		setBatchBusy(true);
		try {
			for (const chunk of chunkItems(selectedInactiveIds, 100)) {
				await onPurgeInactive({ ids: chunk });
			}
			const targetSet = new Set(selectedInactiveIds);
			setSelectedShareIds((prev) => prev.filter((id) => !targetSet.has(id)));
		} finally {
			setBatchBusy(false);
		}
	}

	async function runPurgeAllInactive() {
		setBatchBusy(true);
		try {
			await onPurgeInactive({ statuses: ["revoked", "invalid"] });
			setPurgeAllConfirmOpen(false);
			setSelectedShareIds([]);
		} finally {
			setBatchBusy(false);
		}
	}

	if (loading && shares.length === 0) {
		return <LoadingState label="正在加载公开分享列表…" />;
	}
	if (error !== undefined && error !== null && shares.length === 0) {
		return <ErrorState message="无法加载公开分享列表" onRetry={onRetry} />;
	}
	return (
		<Card>
			<CardHeader className="space-y-3">
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div>
						<CardTitle>公开分享台账</CardTitle>
						<CardDescription>
							共 {total} 条公开分享记录；出于安全策略，原公开 Token 仅在创建时展示，支持随时对可用原文件重新签发新链接。
						</CardDescription>
					</div>
					<Button
						size="sm"
						variant="outline"
						disabled={batchBusy}
						onClick={() => setPurgeAllConfirmOpen(true)}
					>
						<Trash2 className="mr-1.5 size-3.5" />
						清理历史失效记录
					</Button>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<Input
						aria-label="搜索公开分享"
						placeholder="搜索文件名、创建者或失效原因…"
						value={q}
						onChange={(e) => onQChange(e.target.value)}
						className="h-9 w-64"
					/>
					<select
						aria-label="按分享状态筛选"
						className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
						value={statusFilter}
						onChange={(e) =>
							onStatusFilterChange(e.target.value as StorageShareStatus | "")
						}
					>
						<option value="">全部状态</option>
						<option value="active">有效 (active)</option>
						<option value="revoked">已撤销 (revoked)</option>
						<option value="invalid">已失效 (invalid)</option>
					</select>
					<select
						aria-label="分享排序方式"
						className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
						value={sortOrder}
						onChange={(e) =>
							onSortOrderChange(e.target.value as "desc" | "asc")
						}
					>
						<option value="desc">最新创建优先</option>
						<option value="asc">最早创建优先</option>
					</select>
				</div>

				<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-secondary/15 px-3 py-2 text-sm">
					<label className="inline-flex cursor-pointer items-center gap-2">
						<TriStateCheckbox
							ariaLabel="全选本页分享"
							checked={allPageSelected}
							indeterminate={somePageSelected}
							disabled={pageIds.length === 0}
							onChange={toggleSelectAllPage}
						/>
						<span>
							{allPageSelected ? "取消全选本页" : "全选本页"}（本页{" "}
							{pageSelectedCount}/{pageIds.length}
							{selectedShareIds.length > pageSelectedCount
								? ` · 跨页共选 ${selectedShareIds.length}`
								: ""}
							）
						</span>
					</label>

					{selectedShareIds.length > 0 && (
						<div className="flex flex-wrap items-center gap-2">
							{(selectedActiveIds.length > 0 ||
								selectedRowsOnPage.length === 0) && (
								<Button
									size="sm"
									variant="destructive"
									disabled={batchBusy}
									onClick={() => void runBatchRevoke()}
								>
									{batchBusy
										? "处理中…"
										: `批量撤销 (${selectedActiveIds.length || selectedShareIds.length})`}
								</Button>
							)}
							{selectedInactiveIds.length > 0 && (
								<Button
									size="sm"
									variant="outline"
									disabled={batchBusy}
									onClick={() => void runBatchPurgeSelected()}
								>
									批量移除历史 ({selectedInactiveIds.length})
								</Button>
							)}
							<Button
								size="sm"
								variant="ghost"
								disabled={batchBusy}
								onClick={() => setSelectedShareIds([])}
							>
								清空选择
							</Button>
						</div>
					)}
				</div>
			</CardHeader>
			<CardContent className="space-y-4">
				{shares.length === 0 ? (
					<p className="text-sm text-muted-foreground">暂无匹配的公开分享记录。</p>
				) : (
					<div className="divide-y divide-border/50 rounded-lg border border-border/60">
						{shares.map((s) => (
							<div
								key={s.id}
								className={`flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-sm ${
									selectedSet.has(s.id) ? "bg-primary/5" : ""
								}`}
							>
								<div className="flex min-w-0 flex-1 items-start gap-3">
									<input
										type="checkbox"
										aria-label={`选择分享 ${s.filename}`}
										checked={selectedSet.has(s.id)}
										onChange={() => toggleSelectShare(s.id)}
										className="mt-1 size-4 cursor-pointer accent-primary"
									/>
									<div className="min-w-0 flex-1 space-y-1">
										<div className="flex flex-wrap items-center gap-2">
											<span className="truncate font-medium">{s.filename}</span>
											<StatusChip
												tone={
													s.status === "active"
														? "success"
														: s.status === "revoked"
															? "neutral"
															: "warning"
												}
												label={s.status}
											/>
											{s.fileNamespace && (
												<span className="rounded bg-secondary px-1.5 py-0.5 text-xs text-secondary-foreground">
													{s.fileNamespace}
												</span>
											)}
											{!s.fileId && (
												<span className="text-xs text-muted-foreground">
													(源文件已移除)
												</span>
											)}
										</div>
										<p className="text-xs text-muted-foreground">
											{s.fileSize != null ? `${formatBytes(s.fileSize)} · ` : ""}
											后端：{s.storageKind} · 创建于{" "}
											{formatDateTime(s.createdAt)}
											{s.createdByName ? ` · 创建者：${s.createdByName}` : ""}
											{s.invalidReason
												? ` · 失效原因：${s.invalidReason}`
												: ""}
										</p>
									</div>
								</div>

								<div className="flex shrink-0 flex-wrap items-center gap-1">
									{s.fileKey && s.previewable && (
										<Button
											size="sm"
											variant="ghost"
											title="预览原文件"
											aria-label={`预览分享原文件 ${s.filename}`}
											onClick={() => onPreviewFile(s)}
										>
											<Eye className="size-4" />
										</Button>
									)}
									{s.fileKey && (
										<Button
											size="sm"
											variant="ghost"
											title="下载原文件"
											aria-label={`下载分享原文件 ${s.filename}`}
											onClick={() =>
												startBrowserDownload(
													sdk.storage.downloadUrl(s.fileKey!),
													s.filename,
												)
											}
										>
											<Download className="size-4" />
										</Button>
									)}
									{s.fileId && s.fileKey && (
										<Button
											size="sm"
											variant="ghost"
											title="重新签发新公开链接"
											aria-label={`重签分享 ${s.filename}`}
											onClick={() => void onReissueShare(s.fileId!, s.filename)}
										>
											<Share2 className="size-4" />
										</Button>
									)}
									{s.status === "active" ? (
										<Button
											size="sm"
											variant="outline"
											onClick={() => void onRevoke(s.id)}
										>
											撤销分享
										</Button>
									) : (
										<Button
											size="sm"
											variant="ghost"
											title="移除历史记录"
											aria-label={`移除历史分享 ${s.filename}`}
											onClick={() => void onPurgeInactive({ ids: [s.id] })}
										>
											<Trash2 className="size-4 text-muted-foreground" />
										</Button>
									)}
								</div>
							</div>
						))}
					</div>
				)}

				<PaginationBar
					label="公开分享分页"
					page={page}
					pageSize={pageSize}
					total={total}
					totalPages={totalPages}
					onPageChange={onPageChange}
					onPageSizeChange={onPageSizeChange}
				/>
			</CardContent>

			<Dialog
				open={purgeAllConfirmOpen}
				onOpenChange={(v) => !v && setPurgeAllConfirmOpen(false)}
			>
				<DialogContent>
					<DialogTitle>清理历史失效分享记录</DialogTitle>
					<DialogDescription>
						将永久移除所有状态为 revoked（已撤销）与 invalid（已失效）的历史台账记录，不会影响任何仍在有效期内的 active 分享。
					</DialogDescription>
					<div className="mt-3 flex justify-end gap-2">
						<Button
							variant="outline"
							onClick={() => setPurgeAllConfirmOpen(false)}
						>
							取消
						</Button>
						<Button
							variant="destructive"
							disabled={batchBusy}
							onClick={() => void runPurgeAllInactive()}
						>
							{batchBusy ? "清理中…" : "确认清理"}
						</Button>
					</div>
				</DialogContent>
			</Dialog>
		</Card>
	);
}

const HARD_PROTECTED_REASON_LABELS: Record<
	"current_server" | "active_release" | "latest_client_target",
	string
> = {
	current_server: "当前运行版本",
	active_release: "正在更新中",
	latest_client_target: "最新客户端补更目标",
};

function ReleaseArchivesCard({
	summary,
	loading,
	error,
	onRetry,
	onCleanupVersions,
}: {
	summary: StorageReleaseArchivesSummary | undefined;
	loading: boolean;
	error: unknown;
	onRetry: () => void;
	onCleanupVersions: (versions: string[]) => Promise<CleanupReleaseVersionsResult>;
}) {
	const [filter, setFilter] = useState<
		"all" | "manual" | "auto_cleanable" | "hard_protected"
	>("all");
	const [sortBy, setSortBy] = useState<"createdAt_desc" | "size_desc" | "createdAt_asc">(
		"createdAt_desc",
	);
	const [versionQ, setVersionQ] = useState("");
	const [relPage, setRelPage] = useState(1);
	const [relPageSize, setRelPageSize] = useState(10);
	const [selectedVersions, setSelectedVersions] = useState<string[]>([]);
	const [confirmVersions, setConfirmVersions] = useState<string[] | null>(null);
	const [cleaning, setCleaning] = useState(false);
	const [cleanupError, setCleanupError] = useState("");

	const filtered = useMemo(() => {
		const groups = summary?.groups ?? [];
		const qLower = versionQ.trim().toLowerCase();
		const list = groups.filter((g) => {
			const isHard = Boolean(g.hardProtected);
			if (filter === "manual" && isHard) return false;
			if (filter === "auto_cleanable" && g.protected) return false;
			if (filter === "hard_protected" && !isHard) return false;
			if (qLower && !g.version.toLowerCase().includes(qLower)) return false;
			return true;
		});
		return [...list].sort((a, b) => {
			if (sortBy === "size_desc") return b.totalBytes - a.totalBytes;
			if (sortBy === "createdAt_asc") {
				return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
			}
			return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
		});
	}, [summary, filter, sortBy, versionQ]);

	const hardProtectedGroups = useMemo(
		() => (summary?.groups ?? []).filter((g) => g.hardProtected),
		[summary],
	);

	const totalPages = Math.max(1, Math.ceil(filtered.length / relPageSize));
	const safePage = Math.min(relPage, totalPages);
	const paged = filtered.slice(
		(safePage - 1) * relPageSize,
		safePage * relPageSize,
	);

	const selectedSet = useMemo(
		() => new Set(selectedVersions),
		[selectedVersions],
	);
	const cleanableOnPage = useMemo(
		() => paged.filter((g) => !g.hardProtected).map((g) => g.version),
		[paged],
	);
	const pageSelectedCount = cleanableOnPage.filter((v) =>
		selectedSet.has(v),
	).length;
	const allPageSelected =
		cleanableOnPage.length > 0 && pageSelectedCount === cleanableOnPage.length;
	const somePageSelected = pageSelectedCount > 0 && !allPageSelected;

	const selectedBytesEstimate = useMemo(() => {
		const map = new Map((summary?.groups ?? []).map((g) => [g.version, g.totalBytes]));
		return selectedVersions.reduce((sum, v) => sum + (map.get(v) ?? 0), 0);
	}, [summary, selectedVersions]);

	const confirmBytesEstimate = useMemo(() => {
		if (!confirmVersions) return 0;
		const map = new Map((summary?.groups ?? []).map((g) => [g.version, g.totalBytes]));
		return confirmVersions.reduce((sum, v) => sum + (map.get(v) ?? 0), 0);
	}, [summary, confirmVersions]);

	function toggleVersion(version: string) {
		setSelectedVersions((prev) =>
			prev.includes(version)
				? prev.filter((v) => v !== version)
				: [...prev, version],
		);
	}

	function toggleSelectPageVersions() {
		if (cleanableOnPage.length === 0) return;
		if (allPageSelected) {
			const pageSet = new Set(cleanableOnPage);
			setSelectedVersions((prev) => prev.filter((v) => !pageSet.has(v)));
		} else {
			setSelectedVersions((prev) => {
				const next = new Set(prev);
				for (const v of cleanableOnPage) next.add(v);
				return Array.from(next);
			});
		}
	}

	async function executeVersionCleanup() {
		if (!confirmVersions || confirmVersions.length === 0) return;
		setCleaning(true);
		setCleanupError("");
		try {
			for (const chunk of chunkItems(confirmVersions, 50)) {
				await onCleanupVersions(chunk);
			}
			const cleanedSet = new Set(confirmVersions);
			setSelectedVersions((prev) => prev.filter((v) => !cleanedSet.has(v)));
			setConfirmVersions(null);
		} catch (err) {
			setCleanupError(err instanceof Error ? err.message : "清理发版归档失败");
		} finally {
			setCleaning(false);
		}
	}

	if (loading && !summary) {
		return <LoadingState label="正在统计发版归档占用…" />;
	}
	if (error !== undefined && error !== null && !summary) {
		return <ErrorState message="无法加载发版归档占用" onRetry={onRetry} />;
	}
	if (!summary) return null;

	return (
		<Card>
			<CardHeader className="space-y-3">
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div className="space-y-1">
						<CardTitle>当前后端发版归档明细（支持手动选择瘦身）</CardTitle>
						<CardDescription>
							共 {summary.versionCount} 个版本 / {summary.archiveCount} 个构件，合计{" "}
							{formatBytes(summary.totalBytes)}；清理后仅移除存储包体并标记为 cleaned，发版历史审计记录完整保留。
						</CardDescription>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<Input
							aria-label="搜索发版版本号"
							placeholder="搜索版本号…"
							value={versionQ}
							onChange={(e) => {
								setVersionQ(e.target.value);
								setRelPage(1);
							}}
							className="h-9 w-36"
						/>
						<select
							aria-label="按保护状态筛选发版归档"
							className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
							value={filter}
							onChange={(e) => {
								setFilter(
									e.target.value as
										| "all"
										| "manual"
										| "auto_cleanable"
										| "hard_protected",
								);
								setRelPage(1);
							}}
						>
							<option value="all">全部版本</option>
							<option value="manual">可手动清理</option>
							<option value="auto_cleanable">自动策略候选</option>
							<option value="hard_protected">硬保护锁定</option>
						</select>
						<select
							aria-label="发版归档排序"
							className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
							value={sortBy}
							onChange={(e) => {
								setSortBy(
									e.target.value as
										| "createdAt_desc"
										| "size_desc"
										| "createdAt_asc",
								);
								setRelPage(1);
							}}
						>
							<option value="createdAt_desc">最新发布优先</option>
							<option value="size_desc">占用体积从大到小</option>
							<option value="createdAt_asc">最早发布优先</option>
						</select>
					</div>
				</div>

				{hardProtectedGroups.length > 0 && (
					<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
						<span>硬保护版本（禁止删除）：</span>
						{hardProtectedGroups.map((g) => (
							<span
								key={g.version}
								className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-300"
							>
								<Lock className="size-3" />v{g.version}
								{g.hardProtectedReason
									? `（${HARD_PROTECTED_REASON_LABELS[g.hardProtectedReason]}）`
									: ""}
							</span>
						))}
					</div>
				)}

				<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-secondary/15 px-3 py-2 text-sm">
					<label className="inline-flex cursor-pointer items-center gap-2">
						<TriStateCheckbox
							ariaLabel="全选本页可清理版本"
							checked={allPageSelected}
							indeterminate={somePageSelected}
							disabled={cleanableOnPage.length === 0}
							onChange={toggleSelectPageVersions}
						/>
						<span>
							{allPageSelected ? "取消全选本页" : "全选本页可清理版本"}（本页{" "}
							{pageSelectedCount}/{cleanableOnPage.length}
							{selectedVersions.length > pageSelectedCount
								? ` · 跨页共选 ${selectedVersions.length}`
								: ""}
							）
						</span>
					</label>

					{selectedVersions.length > 0 && (
						<div className="flex flex-wrap items-center gap-2">
							<Button
								size="sm"
								variant="destructive"
								disabled={cleaning}
								onClick={() => {
									setCleanupError("");
									setConfirmVersions(selectedVersions);
								}}
							>
								<Trash2 className="mr-1.5 size-3.5" />
								清理选中归档 ({selectedVersions.length} 版 ·{" "}
								{formatBytes(selectedBytesEstimate)})
							</Button>
							<Button
								size="sm"
								variant="ghost"
								disabled={cleaning}
								onClick={() => setSelectedVersions([])}
							>
								清空选择
							</Button>
						</div>
					)}
				</div>
			</CardHeader>
			<CardContent className="space-y-4">
				{paged.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						当前筛选条件下暂无 Release 归档记录。
					</p>
				) : (
					<div className="divide-y divide-border/50 rounded-lg border border-border/60">
						{paged.map((g) => (
							<div
								key={g.version}
								className={`flex flex-wrap items-center justify-between gap-3 px-3 py-3 text-sm ${
									selectedSet.has(g.version) ? "bg-primary/5" : ""
								}`}
							>
								<div className="flex min-w-0 flex-1 items-start gap-3">
									<input
										type="checkbox"
										aria-label={`选择发版 v${g.version}`}
										disabled={g.hardProtected}
										checked={selectedSet.has(g.version)}
										onChange={() => toggleVersion(g.version)}
										className="mt-1 size-4 cursor-pointer accent-primary disabled:opacity-40"
									/>
									<div className="min-w-0 flex-1 space-y-2">
										<div className="flex flex-wrap items-center gap-2">
											<span className="font-semibold">v{g.version}</span>
											{g.hardProtected ? (
												<StatusChip
													tone="success"
													label={
														g.hardProtectedReason
															? HARD_PROTECTED_REASON_LABELS[
																	g.hardProtectedReason
																]
															: "硬保护锁定"
													}
												/>
											) : g.protected ? (
												<StatusChip tone="neutral" label="策略保留（可手动清理）" />
											) : (
												<StatusChip tone="warning" label="自动清理候选" />
											)}
											<span className="text-xs text-muted-foreground">
												状态：{g.status} · {formatDateTime(g.createdAt)}
											</span>
										</div>
										<div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
											{g.platforms.map((p) => (
												<span
													key={p.platform}
													className="rounded border border-border/60 px-2 py-0.5"
												>
													{p.platform}: {formatBytes(p.size)}
													{p.deltaCount > 0
														? ` (+${p.deltaCount} delta / ${formatBytes(p.deltaBytes)})`
														: ""}
												</span>
											))}
										</div>
									</div>
								</div>

								<div className="flex shrink-0 items-center gap-3">
									<span className="font-medium">
										{formatBytes(g.totalBytes)}
									</span>
									{!g.hardProtected && (
										<Button
											size="sm"
											variant="outline"
											disabled={cleaning}
											aria-label={`清理发版 v${g.version} 归档`}
											onClick={() => {
												setCleanupError("");
												setConfirmVersions([g.version]);
											}}
										>
											清理归档
										</Button>
									)}
								</div>
							</div>
						))}
					</div>
				)}

				<PaginationBar
					label="发版归档分页"
					page={safePage}
					pageSize={relPageSize}
					pageSizeOptions={[10, 20, 50]}
					total={filtered.length}
					totalPages={totalPages}
					onPageChange={setRelPage}
					onPageSizeChange={(nextSize) => {
						setRelPageSize(nextSize);
						setRelPage(1);
					}}
				/>
			</CardContent>

			<Dialog
				open={confirmVersions !== null}
				onOpenChange={(v) => !v && setConfirmVersions(null)}
			>
				<DialogContent>
					<DialogTitle>确认清理发版归档包体</DialogTitle>
					<DialogDescription>
						即将从当前存储后端删除 {confirmVersions?.length ?? 0} 个历史版本的全量与增量构件正文（预计释放{" "}
						{formatBytes(confirmBytesEstimate)}）。Release 历史记录与版本号审计将继续保留，已清理版本将无法再用于新客户端增量/补更。
					</DialogDescription>
					{confirmVersions && confirmVersions.length <= 12 && (
						<p className="mt-2 text-xs text-muted-foreground">
							目标版本：{confirmVersions.map((v) => `v${v}`).join("、")}
						</p>
					)}
					{cleanupError && (
						<p role="alert" className="mt-2 text-sm text-red-400">
							{cleanupError}
						</p>
					)}
					<div className="mt-3 flex justify-end gap-2">
						<Button
							variant="outline"
							onClick={() => setConfirmVersions(null)}
						>
							取消
						</Button>
						<Button
							variant="destructive"
							disabled={cleaning}
							onClick={() => void executeVersionCleanup()}
						>
							{cleaning ? "清理中…" : "确认清理包体"}
						</Button>
					</div>
				</DialogContent>
			</Dialog>
		</Card>
	);
}

function GcTab({
	preview,
	loading,
	error,
	onRefresh,
	onRun,
}: {
	preview: StorageGcPreview | undefined;
	loading: boolean;
	error: unknown;
	onRefresh: () => void;
	onRun: (req: StorageGcRunRequest) => Promise<StorageGcRunResult>;
}) {
	const [cleanExpired, setCleanExpired] = useState(true);
	const [cleanStalePending, setCleanStalePending] = useState(true);
	const [cleanDbGhosts, setCleanDbGhosts] = useState(false);
	const [cleanDiskOrphans, setCleanDiskOrphans] = useState(false);
	const [inspectKind, setInspectKind] = useState<GcInspectKind>("expired");
	const [gcPage, setGcPage] = useState(1);
	const [gcPageSize, setGcPageSize] = useState(20);
	const [selectedOrphanKeys, setSelectedOrphanKeys] = useState<string[]>([]);
	const [running, setRunning] = useState(false);
	const [runResult, setRunResult] = useState<StorageGcRunResult | null>(null);
	const [runError, setRunError] = useState("");

	useEffect(() => {
		if (!preview) return;
		if (preview.diskOrphanFiles.length > 0 && preview.expiredFiles.length === 0) {
			setInspectKind("orphans");
		}
	}, [preview]);

	const orphanKeySet = useMemo(
		() => new Set(selectedOrphanKeys),
		[selectedOrphanKeys],
	);

	const activeList: Array<StorageGcFileCandidate | StorageGcDiskOrphan> =
		useMemo(() => {
			if (!preview) return [];
			switch (inspectKind) {
				case "expired":
					return preview.expiredFiles;
				case "pending":
					return preview.stalePendingFiles;
				case "ghosts":
					return preview.dbGhostFiles;
				case "orphans":
					return preview.diskOrphanFiles;
			}
		}, [preview, inspectKind]);

	const totalPages = Math.max(1, Math.ceil(activeList.length / gcPageSize));
	const safePage = Math.min(gcPage, totalPages);
	const pagedItems = activeList.slice(
		(safePage - 1) * gcPageSize,
		safePage * gcPageSize,
	);

	if (loading && !preview) {
		return <LoadingState label="正在巡检存储与对账差异…" />;
	}
	if (error !== undefined && error !== null && !preview) {
		return <ErrorState message="无法加载 GC 巡检预览" onRetry={onRefresh} />;
	}
	if (!preview) return null;

	const currentPageOrphans =
		inspectKind === "orphans"
			? (pagedItems as StorageGcDiskOrphan[]).map((o) => o.key)
			: [];
	const pageOrphanSelectedCount = currentPageOrphans.filter((k) =>
		orphanKeySet.has(k),
	).length;
	const allPageOrphansSelected =
		currentPageOrphans.length > 0 &&
		pageOrphanSelectedCount === currentPageOrphans.length;
	const somePageOrphansSelected =
		pageOrphanSelectedCount > 0 && !allPageOrphansSelected;

	function toggleOrphanKey(key: string) {
		setSelectedOrphanKeys((prev) =>
			prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
		);
	}

	function toggleSelectPageOrphans() {
		if (currentPageOrphans.length === 0) return;
		if (allPageOrphansSelected) {
			const pageSet = new Set(currentPageOrphans);
			setSelectedOrphanKeys((prev) => prev.filter((k) => !pageSet.has(k)));
		} else {
			setSelectedOrphanKeys((prev) => {
				const next = new Set(prev);
				for (const k of currentPageOrphans) next.add(k);
				return Array.from(next);
			});
		}
	}

	async function executeGc() {
		setRunning(true);
		setRunError("");
		try {
			const willCleanOrphans =
				Boolean(preview?.diskScanSupported) &&
				(cleanDiskOrphans || selectedOrphanKeys.length > 0);
			const res = await onRun({
				cleanExpired,
				cleanStalePending,
				cleanDbGhosts: preview?.diskScanSupported ? cleanDbGhosts : false,
				cleanDiskOrphans: willCleanOrphans,
				...(willCleanOrphans && selectedOrphanKeys.length > 0
					? { orphanKeys: selectedOrphanKeys }
					: {}),
			});
			setRunResult(res);
			setSelectedOrphanKeys([]);
		} catch (err) {
			setRunError(err instanceof Error ? err.message : "GC 执行失败");
		} finally {
			setRunning(false);
		}
	}

	return (
		<Card>
			<CardHeader>
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div>
						<CardTitle>空间回收与对账巡检</CardTitle>
						<CardDescription>
							检查已过期文件、超过 {preview.stalePendingHours} 小时的 pending 僵尸记录
							{preview.diskScanSupported
								? "，以及 Local 磁盘孤儿文件与 DB 幽灵记录。"
								: "（当前外部后端不支持磁盘扫描）。"}
						</CardDescription>
					</div>
					<div className="flex gap-2">
						<Button variant="outline" size="sm" onClick={onRefresh}>
							重新扫描
						</Button>
						<Button size="sm" disabled={running} onClick={() => void executeGc()}>
							{running
								? "清理中…"
								: selectedOrphanKeys.length > 0
									? `执行清理（含 ${selectedOrphanKeys.length} 个选中孤儿）`
									: "执行选中清理"}
						</Button>
					</div>
				</div>
			</CardHeader>
			<CardContent className="space-y-4 text-sm">
				<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
					<label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/60 p-3">
						<input
							type="checkbox"
							checked={cleanExpired}
							onChange={(e) => setCleanExpired(e.target.checked)}
							className="mt-1"
						/>
						<div>
							<p className="font-medium">已过期文件</p>
							<p className="text-xs text-muted-foreground">
								{preview.expiredFiles.length} 个
							</p>
						</div>
					</label>
					<label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/60 p-3">
						<input
							type="checkbox"
							checked={cleanStalePending}
							onChange={(e) => setCleanStalePending(e.target.checked)}
							className="mt-1"
						/>
						<div>
							<p className="font-medium">超时 pending 记录</p>
							<p className="text-xs text-muted-foreground">
								{preview.stalePendingFiles.length} 个
							</p>
						</div>
					</label>
					<label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/60 p-3">
						<input
							type="checkbox"
							disabled={!preview.diskScanSupported}
							checked={preview.diskScanSupported && cleanDbGhosts}
							onChange={(e) => setCleanDbGhosts(e.target.checked)}
							className="mt-1"
						/>
						<div>
							<p className="font-medium">DB 幽灵记录</p>
							<p className="text-xs text-muted-foreground">
								{preview.diskScanSupported
									? `${preview.dbGhostFiles.length} 条（本地文件已失）`
									: "仅 Local 后端可用"}
							</p>
						</div>
					</label>
					<label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/60 p-3">
						<input
							type="checkbox"
							disabled={!preview.diskScanSupported}
							checked={preview.diskScanSupported && cleanDiskOrphans}
							onChange={(e) => setCleanDiskOrphans(e.target.checked)}
							className="mt-1"
						/>
						<div>
							<p className="font-medium">磁盘孤儿文件</p>
							<p className="text-xs text-muted-foreground">
								{preview.diskScanSupported
									? `${preview.diskOrphanFiles.length} 个（无 DB 索引）`
									: "仅 Local 后端可用"}
							</p>
						</div>
					</label>
				</div>

				<p className="text-xs text-muted-foreground">
					预计可释放空间：{formatBytes(preview.estimatedReclaimableBytes)}
					（pinned 锁定文件及挂有活跃公开分享的文件不会在自动清理中被移除）。
				</p>

				{/* 候选项明细切换与分页 */}
				<div className="space-y-3 rounded-lg border border-border/60 p-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex flex-wrap gap-1.5">
							{(
								[
									["expired", `过期 (${preview.expiredFiles.length})`],
									["pending", `pending (${preview.stalePendingFiles.length})`],
									["ghosts", `DB 幽灵 (${preview.dbGhostFiles.length})`],
									["orphans", `磁盘孤儿 (${preview.diskOrphanFiles.length})`],
								] as const
							).map(([kind, label]) => (
								<Button
									key={kind}
									type="button"
									size="sm"
									variant={inspectKind === kind ? "secondary" : "ghost"}
									className="h-8 min-h-8 text-xs"
									onClick={() => {
										setInspectKind(kind);
										setGcPage(1);
									}}
								>
									{label}
								</Button>
							))}
						</div>

						{inspectKind === "orphans" && currentPageOrphans.length > 0 && (
							<div className="flex items-center gap-2 text-xs">
								<label className="inline-flex cursor-pointer items-center gap-1.5">
									<TriStateCheckbox
										ariaLabel="全选本页孤儿文件"
										checked={allPageOrphansSelected}
										indeterminate={somePageOrphansSelected}
										onChange={toggleSelectPageOrphans}
									/>
									<span>
										全选本页孤儿（已选 {selectedOrphanKeys.length} 个）
									</span>
								</label>
								{selectedOrphanKeys.length > 0 && (
									<Button
										type="button"
										size="sm"
										variant="ghost"
										className="h-7 min-h-7 px-2 text-xs"
										onClick={() => setSelectedOrphanKeys([])}
									>
										清空
									</Button>
								)}
							</div>
						)}
					</div>

					{pagedItems.length === 0 ? (
						<p className="py-4 text-center text-xs text-muted-foreground">
							该类别当前暂无待清理项。
						</p>
					) : inspectKind === "orphans" ? (
						<div className="divide-y divide-border/40">
							{(pagedItems as StorageGcDiskOrphan[]).map((o) => (
								<label
									key={o.key}
									className="flex cursor-pointer items-center justify-between gap-2 py-2 text-xs"
								>
									<span className="flex min-w-0 items-center gap-2">
										<input
											type="checkbox"
											aria-label={`选择孤儿 ${o.key}`}
											checked={orphanKeySet.has(o.key)}
											onChange={() => toggleOrphanKey(o.key)}
											className="size-4 accent-primary"
										/>
										<span className="truncate font-mono">{o.key}</span>
									</span>
									<span className="shrink-0 text-muted-foreground">
										{formatBytes(o.size)}
									</span>
								</label>
							))}
						</div>
					) : (
						<div className="divide-y divide-border/40">
							{(pagedItems as StorageGcFileCandidate[]).map((f) => (
								<div
									key={f.id}
									className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
								>
									<span className="min-w-0 truncate font-medium">
										{f.filename}{" "}
										<span className="font-normal text-muted-foreground">
											({f.namespace} · {f.purpose})
										</span>
									</span>
									<span className="shrink-0 text-muted-foreground">
										{formatBytes(f.size)} · {formatDateTime(f.createdAt)}
									</span>
								</div>
							))}
						</div>
					)}

					<PaginationBar
						label="GC 明细分页"
						page={safePage}
						pageSize={gcPageSize}
						total={activeList.length}
						totalPages={totalPages}
						onPageChange={setGcPage}
						onPageSizeChange={(nextSize) => {
							setGcPageSize(nextSize);
							setGcPage(1);
						}}
					/>
				</div>

				{runError && (
					<p role="alert" className="text-sm text-red-400">
						{runError}
					</p>
				)}
				{runResult && (
					<div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
						清理完成：过期 {runResult.cleanedExpiredCount} · pending{" "}
						{runResult.cleanedPendingCount} · 幽灵{" "}
						{runResult.cleanedGhostCount} · 孤儿{" "}
						{runResult.cleanedOrphanCount} · 释放{" "}
						{formatBytes(runResult.reclaimedBytes)}
						{runResult.skipped.length > 0
							? `（跳过 ${runResult.skipped.length} 项受保护文件）`
							: ""}
					</div>
				)}
			</CardContent>
		</Card>
	);
}

function UploadDialog({
	open,
	initialFile,
	onClose,
	onUploaded,
}: {
	open: boolean;
	initialFile: File | null;
	onClose: () => void;
	onUploaded: (res: { item: StorageResourceItem; duplicateOf: string[] }) => void;
}) {
	const sdk = useSdk();
	const fileInputRef = useRef<HTMLInputElement>(null);
	const [file, setFile] = useState<File | null>(null);
	const [namespace, setNamespace] = useState("default");
	const [tagsInput, setTagsInput] = useState("");
	const [note, setNote] = useState("");
	const [ttlSeconds, setTtlSeconds] = useState("");
	const [pinned, setPinned] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	useEffect(() => {
		if (open) {
			setFile(initialFile);
			setError("");
		}
	}, [open, initialFile]);

	async function handleSubmit(e: FormEvent) {
		e.preventDefault();
		if (!file) {
			setError("请选择要上传的文件");
			return;
		}
		setBusy(true);
		setError("");
		try {
			const tags = tagsInput
				.split(",")
				.map((t) => t.trim())
				.filter(Boolean);
			const ttlNum = ttlSeconds.trim() ? Number(ttlSeconds.trim()) : undefined;
			const res = await sdk.storage.uploadFile({
				filename: file.name,
				body: file,
				mimeType: file.type || undefined,
				namespace: namespace.trim() || "default",
				purpose: "manual",
				tags,
				note: note.trim() || undefined,
				pinned,
				ttlSeconds: ttlNum && Number.isFinite(ttlNum) ? ttlNum : undefined,
			});
			onUploaded(res);
		} catch (err) {
			setError(err instanceof Error ? err.message : "上传失败");
		} finally {
			setBusy(false);
		}
	}

	return (
		<Dialog open={open} onOpenChange={(v) => !v && onClose()}>
			<DialogContent>
				<DialogTitle>上传资源到存储</DialogTitle>
				<DialogDescription>
					直接上传文件到当前激活后端，支持自定义命名空间、标签、备注与保护锁。
				</DialogDescription>
				<form onSubmit={(e) => void handleSubmit(e)} className="mt-3 space-y-3">
					<div className="space-y-1.5">
						<Label htmlFor="storage-upload-file">选择文件</Label>
						<Input
							ref={fileInputRef}
							id="storage-upload-file"
							type="file"
							onChange={(e) => setFile(e.target.files?.[0] ?? null)}
						/>
						{file && (
							<p className="text-xs text-muted-foreground">
								已选：{file.name} ({formatBytes(file.size)})
							</p>
						)}
					</div>
					<div className="grid gap-3 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="storage-upload-ns">命名空间</Label>
							<Input
								id="storage-upload-ns"
								value={namespace}
								onChange={(e) => setNamespace(e.target.value)}
								placeholder="default / docs / assets"
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="storage-upload-ttl">过期秒数（留空永久）</Label>
							<Input
								id="storage-upload-ttl"
								type="number"
								min={1}
								value={ttlSeconds}
								onChange={(e) => setTtlSeconds(e.target.value)}
								placeholder="例如 86400"
							/>
						</div>
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="storage-upload-tags">标签（逗号分隔）</Label>
						<Input
							id="storage-upload-tags"
							value={tagsInput}
							onChange={(e) => setTagsInput(e.target.value)}
							placeholder="例如：backup, 2027"
						/>
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="storage-upload-note">备注</Label>
						<Input
							id="storage-upload-note"
							value={note}
							onChange={(e) => setNote(e.target.value)}
							placeholder="可选简短说明"
						/>
					</div>
					<label className="flex items-center gap-2 text-sm">
						<input
							type="checkbox"
							checked={pinned}
							onChange={(e) => setPinned(e.target.checked)}
						/>
						开启保护锁（禁止自动清理与误删）
					</label>
					{error && (
						<p role="alert" className="text-sm text-red-400">
							{error}
						</p>
					)}
					<div className="flex justify-end gap-2 pt-2">
						<Button type="button" variant="outline" onClick={onClose}>
							取消
						</Button>
						<Button type="submit" disabled={busy}>
							{busy ? "正在上传…" : "开始上传"}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function PreviewDialog({
	item,
	onClose,
}: {
	item: StorageResourceItem | null;
	onClose: () => void;
}) {
	const sdk = useSdk();
	const [textContent, setTextContent] = useState<string | null>(null);
	const [textLoading, setTextLoading] = useState(false);

	useEffect(() => {
		if (!item) {
			setTextContent(null);
			return;
		}
		const lower = item.filename.toLowerCase();
		const isText = item.category === "document" && !lower.endsWith(".pdf");
		if (!isText) {
			setTextContent(null);
			return;
		}
		const controller = new AbortController();
		setTextLoading(true);
		fetch(sdk.storage.previewUrl(item.key), {
			credentials: "include",
			signal: controller.signal,
		})
			.then((res) => (res.ok ? res.text() : Promise.reject(new Error())))
			.then((txt) => setTextContent(txt.slice(0, 100_000)))
			.catch(() => setTextContent("无法加载文本预览，请直接下载查看。"))
			.finally(() => setTextLoading(false));
		return () => controller.abort();
	}, [item, sdk]);

	if (!item) return null;
	const previewUrl = sdk.storage.previewUrl(item.key);
	const lower = item.filename.toLowerCase();

	return (
		<Dialog open={true} onOpenChange={(v) => !v && onClose()}>
			<DialogContent className="max-w-3xl">
				<DialogTitle>{item.filename}</DialogTitle>
				<DialogDescription>
					{formatBytes(item.size)} · {item.namespace} · sha256:{" "}
					{item.sha256 ? item.sha256.slice(0, 16) : "—"}
				</DialogDescription>
				<div className="mt-3 max-h-[70vh] overflow-auto rounded-lg border border-border/60 bg-background/60 p-3">
					{item.category === "image" ? (
						<img
							src={previewUrl}
							alt={item.filename}
							className="mx-auto max-h-[60vh] object-contain"
						/>
					) : item.category === "video" ? (
						<video
							controls
							src={previewUrl}
							className="mx-auto max-h-[60vh] w-full"
						/>
					) : item.category === "audio" ? (
						<audio controls src={previewUrl} className="w-full" />
					) : lower.endsWith(".pdf") ? (
						<iframe
							title={item.filename}
							src={previewUrl}
							className="h-[60vh] w-full rounded"
						/>
					) : textLoading ? (
						<p className="text-sm text-muted-foreground">正在加载文本预览…</p>
					) : (
						<pre className="whitespace-pre-wrap break-all font-mono text-xs">
							{textContent ?? ""}
						</pre>
					)}
				</div>
				<div className="flex justify-end gap-2">
					<Button
						variant="outline"
						onClick={() =>
							startBrowserDownload(
								sdk.storage.downloadUrl(item.key),
								item.filename,
							)
						}
					>
						<Download className="mr-1.5 size-4" />
						下载
					</Button>
					<Button onClick={onClose}>关闭</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}

function EditMetadataDialog({
	item,
	onClose,
	onSaved,
}: {
	item: StorageResourceItem | null;
	onClose: () => void;
	onSaved: () => void;
}) {
	const sdk = useSdk();
	const [filename, setFilename] = useState("");
	const [namespace, setNamespace] = useState("default");
	const [tagsInput, setTagsInput] = useState("");
	const [note, setNote] = useState("");
	const [pinned, setPinned] = useState(false);
	const [clearExpiry, setClearExpiry] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	useEffect(() => {
		if (!item) return;
		setFilename(item.filename);
		setNamespace(item.namespace);
		setTagsInput(item.tags.join(", "));
		setNote(item.note ?? "");
		setPinned(item.pinned);
		setClearExpiry(false);
		setError("");
	}, [item]);

	if (!item) return null;

	async function handleSave(e: FormEvent) {
		e.preventDefault();
		if (!item) return;
		setBusy(true);
		setError("");
		try {
			await sdk.storage.updateFile(item.id, {
				filename: filename.trim(),
				namespace: namespace.trim(),
				tags: tagsInput
					.split(",")
					.map((t) => t.trim())
					.filter(Boolean),
				note: note.trim() ? note.trim() : null,
				pinned,
				...(clearExpiry ? { expiresAt: null } : {}),
			});
			onSaved();
		} catch (err) {
			setError(err instanceof Error ? err.message : "更新失败");
		} finally {
			setBusy(false);
		}
	}

	return (
		<Dialog open={true} onOpenChange={(v) => !v && onClose()}>
			<DialogContent>
				<DialogTitle>编辑资源元数据</DialogTitle>
				<DialogDescription>
					调整显示名称、命名空间、标签、备注与保护锁。
				</DialogDescription>
				<form onSubmit={(e) => void handleSave(e)} className="mt-3 space-y-3">
					<div className="space-y-1.5">
						<Label htmlFor="edit-filename">文件名</Label>
						<Input
							id="edit-filename"
							value={filename}
							onChange={(e) => setFilename(e.target.value)}
						/>
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="edit-namespace">命名空间</Label>
						<Input
							id="edit-namespace"
							value={namespace}
							onChange={(e) => setNamespace(e.target.value)}
						/>
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="edit-tags">标签（逗号分隔）</Label>
						<Input
							id="edit-tags"
							value={tagsInput}
							onChange={(e) => setTagsInput(e.target.value)}
						/>
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="edit-note">备注</Label>
						<Input
							id="edit-note"
							value={note}
							onChange={(e) => setNote(e.target.value)}
						/>
					</div>
					<label className="flex items-center gap-2 text-sm">
						<input
							type="checkbox"
							checked={pinned}
							onChange={(e) => setPinned(e.target.checked)}
						/>
						锁定防误删（pinned）
					</label>
					{item.expiresAt && (
						<label className="flex items-center gap-2 text-sm">
							<input
								type="checkbox"
								checked={clearExpiry}
								onChange={(e) => setClearExpiry(e.target.checked)}
							/>
							清除过期时间（改为永久保留）
						</label>
					)}
					{error && (
						<p role="alert" className="text-sm text-red-400">
							{error}
						</p>
					)}
					<div className="flex justify-end gap-2 pt-2">
						<Button type="button" variant="outline" onClick={onClose}>
							取消
						</Button>
						<Button type="submit" disabled={busy}>
							{busy ? "保存中…" : "保存"}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function BatchEditDialog({
	open,
	ids,
	onClose,
	onSaved,
}: {
	open: boolean;
	ids: string[];
	onClose: () => void;
	onSaved: (updatedCount: number, skippedCount: number) => void;
}) {
	const sdk = useSdk();
	const [applyNs, setApplyNs] = useState(false);
	const [namespace, setNamespace] = useState("default");
	const [applyTags, setApplyTags] = useState(false);
	const [tagsInput, setTagsInput] = useState("");
	const [applyPin, setApplyPin] = useState(false);
	const [pinned, setPinned] = useState(true);
	const [clearExpiry, setClearExpiry] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	useEffect(() => {
		if (open) {
			setApplyNs(false);
			setApplyTags(false);
			setApplyPin(false);
			setClearExpiry(false);
			setError("");
		}
	}, [open]);

	async function handleSave(e: FormEvent) {
		e.preventDefault();
		if (!applyNs && !applyTags && !applyPin && !clearExpiry) {
			setError("请至少勾选一项要批量修改的属性");
			return;
		}
		setBusy(true);
		setError("");
		try {
			let updatedTotal = 0;
			let skippedTotal = 0;
			for (const chunk of chunkItems(ids, 100)) {
				const res = await sdk.storage.batchUpdateFiles({
					ids: chunk,
					...(applyNs ? { namespace: namespace.trim() } : {}),
					...(applyTags
						? {
								tags: tagsInput
									.split(",")
									.map((t) => t.trim())
									.filter(Boolean),
							}
						: {}),
					...(applyPin ? { pinned } : {}),
					...(clearExpiry ? { expiresAt: null } : {}),
				});
				updatedTotal += res.updatedIds.length;
				skippedTotal += res.skipped.length;
			}
			onSaved(updatedTotal, skippedTotal);
		} catch (err) {
			setError(err instanceof Error ? err.message : "批量修改失败");
		} finally {
			setBusy(false);
		}
	}

	return (
		<Dialog open={open} onOpenChange={(v) => !v && onClose()}>
			<DialogContent>
				<DialogTitle>批量编辑元数据（{ids.length} 项）</DialogTitle>
				<DialogDescription>
					仅应用您明确勾选的字段，未勾选字段保持原值不变。
				</DialogDescription>
				<form onSubmit={(e) => void handleSave(e)} className="mt-3 space-y-3">
					<div className="space-y-1.5">
						<label className="flex items-center gap-2 text-sm font-medium">
							<input
								type="checkbox"
								checked={applyNs}
								onChange={(e) => setApplyNs(e.target.checked)}
							/>
							修改命名空间
						</label>
						{applyNs && (
							<Input
								aria-label="批量目标命名空间"
								value={namespace}
								onChange={(e) => setNamespace(e.target.value)}
							/>
						)}
					</div>

					<div className="space-y-1.5">
						<label className="flex items-center gap-2 text-sm font-medium">
							<input
								type="checkbox"
								checked={applyTags}
								onChange={(e) => setApplyTags(e.target.checked)}
							/>
							覆盖标签（逗号分隔）
						</label>
						{applyTags && (
							<Input
								aria-label="批量目标标签"
								value={tagsInput}
								onChange={(e) => setTagsInput(e.target.value)}
								placeholder="留空则清空标签"
							/>
						)}
					</div>

					<div className="space-y-1.5">
						<label className="flex items-center gap-2 text-sm font-medium">
							<input
								type="checkbox"
								checked={applyPin}
								onChange={(e) => setApplyPin(e.target.checked)}
							/>
							批量设置保护锁
						</label>
						{applyPin && (
							<select
								aria-label="批量锁定值"
								className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm"
								value={pinned ? "true" : "false"}
								onChange={(e) => setPinned(e.target.value === "true")}
							>
								<option value="true">锁定防误删</option>
								<option value="false">解除锁定</option>
							</select>
						)}
					</div>

					<label className="flex items-center gap-2 text-sm font-medium">
						<input
							type="checkbox"
							checked={clearExpiry}
							onChange={(e) => setClearExpiry(e.target.checked)}
						/>
						清除过期时间（转为永久保留）
					</label>

					{error && (
						<p role="alert" className="text-sm text-red-400">
							{error}
						</p>
					)}
					<div className="flex justify-end gap-2 pt-2">
						<Button type="button" variant="outline" onClick={onClose}>
							取消
						</Button>
						<Button type="submit" disabled={busy}>
							{busy ? "批量保存中…" : "应用修改"}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function DeleteConfirmDialog({
	target,
	onClose,
	onConfirm,
}: {
	target: { ids: string[]; label: string; hasActiveShares: boolean } | null;
	onClose: () => void;
	onConfirm: (force: boolean) => Promise<void>;
}) {
	const [force, setForce] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	useEffect(() => {
		setForce(false);
		setError("");
	}, [target]);

	if (!target) return null;

	async function submit() {
		setBusy(true);
		setError("");
		try {
			await onConfirm(force);
		} catch (err) {
			setError(err instanceof Error ? err.message : "删除失败");
		} finally {
			setBusy(false);
		}
	}

	return (
		<Dialog open={true} onOpenChange={(v) => !v && onClose()}>
			<DialogContent>
				<DialogTitle>确认删除存储资源</DialogTitle>
				<DialogDescription>
					即将永久删除「{target.label}」及其底层存储对象，此操作不可恢复（已锁定项将自动跳过）。
				</DialogDescription>
				{target.hasActiveShares && (
					<label className="mt-2 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-300">
						<input
							type="checkbox"
							checked={force}
							onChange={(e) => setForce(e.target.checked)}
							className="mt-1"
						/>
						<span>
							选中的资源可能挂有有效公开分享链接；勾选此项以在删除时同时使关联分享链接失效。
						</span>
					</label>
				)}
				{error && (
					<p role="alert" className="text-sm text-red-400">
						{error}
					</p>
				)}
				<div className="flex justify-end gap-2 pt-2">
					<Button variant="outline" onClick={onClose}>
						取消
					</Button>
					<Button
						variant="destructive"
						disabled={
							busy ||
							(target.ids.length === 1 && target.hasActiveShares && !force)
						}
						onClick={() => void submit()}
					>
						{busy ? "删除中…" : "确认删除"}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
