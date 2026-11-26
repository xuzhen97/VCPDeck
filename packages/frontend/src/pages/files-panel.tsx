import type { ClientInfo, FileEntry } from "@vcpdeck/shared";
import {
	CheckCircle2,
	Eye,
	EyeOff,
	File,
	FilePlus,
	Folder,
	FolderPlus,
	Link2,
	LoaderCircle,
	ChevronLeft,
	RefreshCw,
	Upload,
	X,
} from "lucide-react";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { useSdk } from "@/api/context";
import { startBrowserDownload } from "@/api/download-file";
import { uploadDirect, uploadFile } from "@/api/upload-file";
import { useFileBrowser } from "@/api/hooks/use-file-browser";
import { ConfirmTargetDialog } from "@/components/confirm-target-dialog";
import { formatFileError } from "@/components/files/file-error-message";
import { FilePathBar } from "@/components/files/file-path-bar";
import { FileViewerDialog } from "@/components/files/file-viewer-dialog";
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

type PendingUpload = {
	file: File;
	targetPath: string;
	fileId?: string;
};

type UploadState = {
	phase: "uploading" | "finalizing" | "importing" | "done" | "error";
	filename: string;
	loaded: number;
	total: number;
	storage?: "alibaba";
	message?: string;
};

function isPreviewMediaName(name: string): boolean {
	return /\.(png|jpe?g|webp|gif|svg|avif|bmp|ico|pdf|mp3|wav|ogg|mp4|webm)$/i.test(
		name,
	);
}

export function FilesPanel({
	clientId,
	client,
}: {
	clientId: string;
	client?: ClientInfo;
}) {
	const sdk = useSdk();
	const browser = useFileBrowser(clientId);

	const [confirmDelete, setConfirmDelete] = useState(false);
	const [deleteTarget, setDeleteTarget] = useState<FileEntry | null>(null);
	const [deleteBusy, setDeleteBusy] = useState(false);
	const [deleteError, setDeleteError] = useState("");

	const [newDirectoryOpen, setNewDirectoryOpen] = useState(false);
	const [newDirectory, setNewDirectory] = useState("");
	const [newFileOpen, setNewFileOpen] = useState(false);
	const [newFileName, setNewFileName] = useState("");
	const [createFileError, setCreateFileError] = useState("");

	const [renameTarget, setRenameTarget] = useState<FileEntry | null>(null);
	const [renameDraft, setRenameDraft] = useState("");
	const [renameError, setRenameError] = useState("");

	const [moveTarget, setMoveTarget] = useState<FileEntry | null>(null);
	const [destination, setDestination] = useState("");
	const [moveError, setMoveError] = useState("");
	const [confirmOverwrite, setConfirmOverwrite] = useState(false);
	const [overwriteBusy, setOverwriteBusy] = useState(false);

	const [contextMenu, setContextMenu] = useState<{
		x: number;
		y: number;
		entry: FileEntry;
	} | null>(null);
	const [menuPosition, setMenuPosition] = useState<{
		x: number;
		y: number;
	} | null>(null);
	const menuRef = useRef<HTMLDivElement>(null);

	const [actionError, setActionError] = useState("");
	const [actionNotice, setActionNotice] = useState("");
	const [dragActive, setDragActive] = useState(false);

	const [uploadConfirm, setUploadConfirm] = useState<PendingUpload | null>(
		null,
	);
	const [uploadState, setUploadState] = useState<UploadState | null>(null);
	const uploadInputRef = useRef<HTMLInputElement>(null);
	const uploadControllerRef = useRef<AbortController | null>(null);

	const [viewEntry, setViewEntry] = useState<{
		entry: FileEntry;
		rootDir: string;
		path: string;
	} | null>(null);

	useLayoutEffect(() => {
		if (!contextMenu || !menuRef.current) return;
		const { width, height } = menuRef.current.getBoundingClientRect();
		setMenuPosition({
			x: Math.max(0, Math.min(contextMenu.x, window.innerWidth - width)),
			y: Math.max(0, Math.min(contextMenu.y, window.innerHeight - height)),
		});
	}, [contextMenu]);

	useEffect(() => () => uploadControllerRef.current?.abort(), []);

	const entry =
		deleteTarget ??
		moveTarget ??
		renameTarget ??
		browser.selectedEntry ??
		contextMenu?.entry ??
		null;

	function entryRelativePath(item: FileEntry | null): string {
		if (!item) return "";
		return browser.path === "." ? item.name : `${browser.path}/${item.name}`;
	}

	const relativePath = entryRelativePath(entry);
	const fullTarget = browser.selectedRoot
		? joinDisplayPath(browser.selectedRoot, relativePath)
		: relativePath;

	function uploadTargetPath(filename: string): string {
		return browser.path === "." ? filename : `${browser.path}/${filename}`;
	}

	function uploadUrl(url: string): string {
		return url.startsWith("http://") || url.startsWith("https://")
			? url
			: `${window.location.origin}${url}`;
	}

	function showNotice(msg: string) {
		setActionNotice(msg);
		window.setTimeout(() => setActionNotice(""), 2500);
	}

	async function runImport(
		file: File,
		targetPath: string,
		overwrite: boolean,
		fileId?: string,
	) {
		if (!browser.selectedRoot) return;
		const controller = new AbortController();
		uploadControllerRef.current?.abort();
		uploadControllerRef.current = controller;
		setUploadState({
			phase: fileId ? "importing" : "uploading",
			filename: file.name,
			loaded: 0,
			total: file.size,
		});
		let uploadedFileId = fileId;

		try {
			let job: {
				status: string;
				errorCode?: string | null;
				errorMessage?: string | null;
			};
			if (fileId) {
				await sdk.files.import(
					clientId,
					{
						rootDir: browser.selectedRoot,
						targetPath,
						fileId,
						overwrite: true,
					},
					controller.signal,
				);
				job = { status: "done" };
			} else {
				const session = await sdk.files.createUploadSession(
					{
						clientId,
						rootDir: browser.selectedRoot,
						targetPath,
						filename: file.name,
						size: file.size,
						mimeType: file.type || undefined,
						overwrite,
					},
					controller.signal,
				);
				uploadedFileId = session.fileId;
				if (session.upload.kind === "direct") {
					let lastReportAt = 0;
					let reportedLoaded = 0;
					let reportQueue = Promise.resolve();
					const reportProgress = (loaded: number, force = false) => {
						const now = Date.now();
						if (
							(!force && now - lastReportAt < 500) ||
							loaded <= reportedLoaded
						)
							return;
						lastReportAt = now;
						reportedLoaded = loaded;
						reportQueue = reportQueue
							.then(() =>
								sdk.files.updateUploadProgress(
									session.jobId,
									loaded,
									controller.signal,
								),
							)
							.catch(() => {});
					};
					await uploadDirect(session.upload.parts, file.size, file, {
						partSize: session.upload.partSize,
						signal: controller.signal,
						onProgress: (loaded, total) => {
							setUploadState({
								phase: "uploading",
								filename: file.name,
								loaded,
								total,
								storage: "alibaba",
							});
							reportProgress(loaded);
						},
						refreshPartUrl: async (partNumber) => {
							const parts = await sdk.files.refreshUploadPartUrls(
								session.jobId,
								[partNumber],
								controller.signal,
							);
							return parts.find((p) => p.partNumber === partNumber)?.url ?? "";
						},
					});
					reportProgress(file.size, true);
					await reportQueue;
					setUploadState({
						phase: "finalizing",
						filename: file.name,
						loaded: file.size,
						total: file.size,
						storage: "alibaba",
					});
				} else {
					await uploadFile(uploadUrl(session.upload.url), file, {
						signal: controller.signal,
						onProgress: (loaded, total) =>
							setUploadState({
								phase: "uploading",
								filename: file.name,
								loaded,
								total,
							}),
					});
				}
				const activated = await sdk.files.completeUpload(
					session.jobId,
					{ uploadedBytes: file.size },
					controller.signal,
				);
				setUploadState({
					phase: "importing",
					filename: file.name,
					loaded: 0,
					total: file.size,
				});
				job = await sdk.jobs.wait(activated.jobId, {
					signal: controller.signal,
					onUpdate: (next) =>
						setUploadState({
							phase: "importing",
							filename: file.name,
							loaded: next.progress?.loaded ?? 0,
							total: next.progress?.total ?? file.size,
						}),
				});
			}
			if (job.status !== "done") {
				const details = formatFileError(job);
				if (details.code === "PATH_CONFLICT" && uploadedFileId) {
					setUploadConfirm({ file, targetPath, fileId: uploadedFileId });
					return;
				}
				setUploadState({
					phase: "error",
					filename: file.name,
					loaded: 0,
					total: file.size,
					message: details.message,
				});
				return;
			}
			setUploadState({
				phase: "done",
				filename: file.name,
				loaded: file.size,
				total: file.size,
			});
			browser.refresh();
		} catch (reason) {
			if (controller.signal.aborted) return;
			const details = formatFileError(reason);
			if (details.code === "PATH_CONFLICT" && uploadedFileId) {
				setUploadConfirm({ file, targetPath, fileId: uploadedFileId });
				return;
			}
			setUploadState({
				phase: "error",
				filename: file.name,
				loaded: 0,
				total: file.size,
				message: details.message,
			});
		}
	}

	function selectUpload(file: File) {
		if (!browser.selectedRoot) return;
		const targetPath = uploadTargetPath(file.name);
		const conflict = browser.entries.some((item) => item.name === file.name);
		if (conflict) {
			setUploadConfirm({ file, targetPath });
			return;
		}
		void runImport(file, targetPath, false);
	}

	async function createDirectory() {
		if (!browser.selectedRoot || !newDirectory.trim()) return;
		const path =
			browser.path === "."
				? newDirectory.trim()
				: `${browser.path}/${newDirectory.trim()}`;
		try {
			await sdk.files.mkdir(clientId, { rootDir: browser.selectedRoot, path });
			setNewDirectory("");
			setNewDirectoryOpen(false);
			browser.refresh();
		} catch (reason) {
			setActionError(formatFileError(reason).message);
		}
	}

	async function createNewFile() {
		if (!browser.selectedRoot || !newFileName.trim()) return;
		const path =
			browser.path === "."
				? newFileName.trim()
				: `${browser.path}/${newFileName.trim()}`;
		setCreateFileError("");
		try {
			if (typeof sdk.files.createFile === "function") {
				await sdk.files.createFile(clientId, {
					rootDir: browser.selectedRoot,
					path,
					content: "",
				});
			} else {
				await sdk.files.writeText(clientId, {
					rootDir: browser.selectedRoot,
					path,
					content: "",
					createOnly: true,
				});
			}
			setNewFileName("");
			setNewFileOpen(false);
			browser.refresh();
		} catch (reason) {
			setCreateFileError(formatFileError(reason).message);
		}
	}

	function openDeleteFor(item: FileEntry) {
		setDeleteTarget(item);
		setDeleteError("");
		setConfirmDelete(true);
	}

	async function executeDelete() {
		const target = deleteTarget ?? entry;
		if (!browser.selectedRoot || !target) return;
		setDeleteBusy(true);
		setDeleteError("");
		try {
			await sdk.files.delete(clientId, {
				rootDir: browser.selectedRoot,
				path: entryRelativePath(target),
				recursive: target.kind === "dir",
			});
			setConfirmDelete(false);
			setDeleteTarget(null);
			browser.refresh();
		} catch (reason) {
			setDeleteError(formatFileError(reason).message);
		} finally {
			setDeleteBusy(false);
		}
	}

	async function submitRename() {
		if (!browser.selectedRoot || !renameTarget || !renameDraft.trim()) return;
		const newName = renameDraft.trim();
		if (newName === renameTarget.name) {
			setRenameTarget(null);
			return;
		}
		const source = entryRelativePath(renameTarget);
		const destPath =
			browser.path === "." ? newName : `${browser.path}/${newName}`;
		setRenameError("");
		try {
			await sdk.files.move(clientId, {
				rootDir: browser.selectedRoot,
				source,
				destination: destPath,
				overwrite: false,
			});
			setRenameTarget(null);
			setRenameDraft("");
			browser.refresh();
		} catch (reason) {
			setRenameError(formatFileError(reason).message);
		}
	}

	async function submitMove(overwrite = false) {
		if (!browser.selectedRoot || !moveTarget || !destination.trim()) return;
		setMoveError("");
		setOverwriteBusy(overwrite);
		try {
			await sdk.files.move(clientId, {
				rootDir: browser.selectedRoot,
				source: entryRelativePath(moveTarget),
				destination: destination.trim(),
				overwrite,
			});
			setConfirmOverwrite(false);
			setMoveTarget(null);
			setDestination("");
			browser.refresh();
		} catch (reason) {
			const details = formatFileError(reason);
			if (details.code === "PATH_CONFLICT" && !overwrite) {
				setConfirmOverwrite(true);
			} else {
				setMoveError(details.message);
			}
		} finally {
			setOverwriteBusy(false);
		}
	}

	const openViewer = useCallback(
		(e: FileEntry) => {
			if (!browser.selectedRoot || e.kind !== "file") return;
			setViewEntry({
				entry: e,
				rootDir: browser.selectedRoot,
				path: browser.path === "." ? e.name : `${browser.path}/${e.name}`,
			});
		},
		[browser.selectedRoot, browser.path],
	);

	// 过滤隐藏文件并排序：目录在前，文件在后，各自按名称排序
	const visibleEntries = browser.showHidden
		? browser.entries
		: browser.entries.filter((item) => !item.name.startsWith("."));

	const sorted = [...visibleEntries].sort((a, b) => {
		if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
		return a.name.localeCompare(b.name);
	});

	const isTopLevelDirDelete =
		browser.path === "." && (deleteTarget ?? entry)?.kind === "dir";

	return (
		<div data-testid="file-browser-panel" className="h-full min-h-0">
			<div
				data-testid="file-browser-layout"
				className="grid h-full min-h-[24rem] gap-4 lg:grid-cols-[13rem_1fr]"
			>
				{/* 左侧：文件根 + 常用快捷入口 */}
				<Card className="flex min-h-0 flex-col overflow-hidden">
					<CardHeader className="pb-2">
						<CardTitle>文件根</CardTitle>
					</CardHeader>
					<CardContent className="min-h-0 flex-1 space-y-4 overflow-y-auto">
						<div className="space-y-1">
							{browser.loading && browser.roots.length === 0 && (
								<p aria-busy="true" className="text-sm text-muted-foreground">
									正在发现文件根…
								</p>
							)}
							{browser.roots.map((root) => (
								<Button
									key={root}
									className="w-full justify-start font-mono"
									variant={
										browser.selectedRoot === root && browser.path === "."
											? "secondary"
											: "ghost"
									}
									onClick={() => browser.selectRoot(root)}
								>
									<Folder className="size-4" />
									{root}
								</Button>
							))}
						</div>

						{browser.shortcuts.length > 0 && (
							<div className="space-y-1 border-t border-border/60 pt-3">
								<p className="px-2 pb-1 text-xs font-medium text-muted-foreground">
									快捷入口
								</p>
								{browser.shortcuts.map((sc) => (
									<Button
										key={`${sc.rootDir}:${sc.path}`}
										size="sm"
										className="w-full justify-start text-xs"
										variant="ghost"
										onClick={() => browser.selectRoot(sc.rootDir, sc.path)}
									>
										<Folder className="size-3.5 text-muted-foreground" />
										<span className="truncate">{sc.label}</span>
									</Button>
								))}
							</div>
						)}
					</CardContent>
				</Card>

				{/* 右侧：文件列表 */}
				<Card
					className="relative flex min-h-0 flex-col overflow-hidden"
					onDragOver={(event) => {
						if (!browser.selectedRoot) return;
						event.preventDefault();
						setDragActive(true);
					}}
					onDragLeave={(event) => {
						if (
							event.currentTarget.contains(event.relatedTarget as Node | null)
						) {
							return;
						}
						setDragActive(false);
					}}
					onDrop={(event) => {
						event.preventDefault();
						setDragActive(false);
						if (!browser.selectedRoot) return;
						const file = event.dataTransfer.files?.[0];
						if (file) selectUpload(file);
					}}
				>
					<CardHeader className="border-b border-border/60 px-5 py-3">
						<FilePathBar
							selectedRoot={browser.selectedRoot}
							path={browser.path}
							executionContext={browser.executionContext}
							client={client}
							onGoTo={browser.goTo}
							onNavigateAbsolute={browser.navigateAbsolute}
						/>
					</CardHeader>

					<CardContent className="flex min-h-0 flex-1 flex-col pt-3">
						{browser.error !== undefined && (
							<div
								role="alert"
								className="mb-4 rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-400"
							>
								无法读取目录：
								{(() => {
									const d = formatFileError(browser.error);
									return (
										<>
											{d.code && (
												<code className="mx-1 rounded bg-red-500/20 px-1">
													{d.code}
												</code>
											)}
											<span>{d.message}</span>
										</>
									);
								})()}
							</div>
						)}
						{actionError && (
							<div
								role="alert"
								className="mb-4 rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-400"
							>
								操作失败：{actionError}
							</div>
						)}
						{actionNotice && (
							<div
								role="status"
								className="mb-4 rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-400"
							>
								{actionNotice}
							</div>
						)}

						{browser.selectedRoot && (
							<>
								<div className="mb-3 flex flex-wrap items-center gap-1">
									<input
										ref={uploadInputRef}
										type="file"
										aria-label="选择上传文件"
										className="hidden"
										onChange={(event) => {
											const file = event.target.files?.[0];
											event.currentTarget.value = "";
											if (file) selectUpload(file);
										}}
									/>
									<Button
										size="sm"
										variant="ghost"
										className="w-9 px-0"
										aria-label="上传文件"
										title="上传文件"
										onClick={() => uploadInputRef.current?.click()}
									>
										<Upload className="size-4" />
									</Button>
									<Button
										size="sm"
										variant="ghost"
										className="w-9 px-0"
										aria-label="上一级"
										title="上一级"
										onClick={browser.up}
									>
										<ChevronLeft className="size-4" />
									</Button>
									<Button
										size="sm"
										variant="ghost"
										className="w-9 px-0"
										aria-label="刷新目录"
										title="刷新目录"
										onClick={browser.refresh}
									>
										<RefreshCw className="size-4" />
									</Button>
									<Button
										size="sm"
										variant="ghost"
										className="w-9 px-0"
										aria-label="新建文件"
										title="新建文件"
										onClick={() => {
											setCreateFileError("");
											setNewFileOpen(true);
										}}
									>
										<FilePlus className="size-4" />
									</Button>
									<Button
										size="sm"
										variant="ghost"
										className="w-9 px-0"
										aria-label="新建文件夹"
										title="新建文件夹"
										onClick={() => setNewDirectoryOpen(true)}
									>
										<FolderPlus className="size-4" />
									</Button>
									<Button
										size="sm"
										variant="ghost"
										className="ml-auto gap-1.5 text-xs text-muted-foreground"
										aria-label={
											browser.showHidden ? "隐藏点文件" : "显示点文件"
										}
										onClick={() => browser.setShowHidden((prev) => !prev)}
									>
										{browser.showHidden ? (
											<Eye className="size-3.5" />
										) : (
											<EyeOff className="size-3.5" />
										)}
										<span className="hidden sm:inline">
											{browser.showHidden ? "隐藏文件已显示" : "隐藏文件已折叠"}
										</span>
									</Button>
								</div>

								{uploadState && (
									<div
										role={uploadState.phase === "error" ? "alert" : "status"}
										className={`mb-3 rounded border px-3 py-2 text-sm ${
											uploadState.phase === "error"
												? "border-red-500/40 bg-red-500/10 text-red-400"
												: uploadState.phase === "done"
													? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
													: "border-border bg-secondary/30 text-muted-foreground"
										}`}
									>
										<div className="flex items-center justify-between gap-2">
											<div className="flex min-w-0 items-center gap-2">
												{uploadState.phase === "done" && (
													<CheckCircle2
														aria-hidden="true"
														className="size-4 shrink-0"
													/>
												)}
												<span className="min-w-0 break-all">
													{uploadState.phase === "uploading" &&
														(uploadState.storage === "alibaba"
															? `正在上传到阿里云盘：${uploadState.filename}`
															: `正在上传 ${uploadState.filename}`)}
													{uploadState.phase === "finalizing" &&
														"正在保存到阿里云盘…"}
													{uploadState.phase === "importing" &&
														`正在导入远程机器：${uploadState.filename}`}
													{uploadState.phase === "done" &&
														`导入完成：${uploadState.filename}`}
													{uploadState.phase === "error" &&
														`导入失败：${uploadState.message ?? uploadState.filename}`}
												</span>
											</div>
											{uploadState.phase === "done" && (
												<Button
													type="button"
													size="icon"
													variant="ghost"
													className="size-11 min-h-11 shrink-0"
													aria-label="关闭上传提示"
													title="关闭上传提示"
													onClick={() => setUploadState(null)}
												>
													<X aria-hidden="true" className="size-4" />
												</Button>
											)}
										</div>
										{uploadState.phase !== "error" &&
											uploadState.phase !== "done" && (
												<progress
													className="mt-2 h-1.5 w-full"
													max={uploadState.total || undefined}
													value={uploadState.loaded}
												/>
											)}
									</div>
								)}

								<div
									data-testid="file-list-region"
									aria-busy={browser.loading}
									className={`relative min-h-32 flex-1 divide-y divide-border/60 overflow-y-auto lg:min-h-0 ${
										browser.loading ? "pointer-events-none" : ""
									}`}
								>
									{sorted.length === 0 && !browser.loading && (
										<p className="py-8 text-center text-sm text-muted-foreground">
											当前目录为空
										</p>
									)}
									{sorted.map((item) => {
										const selected =
											browser.selectedEntry?.name === item.name &&
											browser.selectedEntry?.kind === item.kind;
										return (
											// biome-ignore lint/a11y/useSemanticElements: 遗留 role=button 行样式，语义化重构另行处理
											<div
												key={item.name}
												role="button"
												tabIndex={0}
												className={`flex min-h-11 w-full cursor-pointer items-center justify-between gap-4 rounded-md px-2 py-2 text-left transition-colors select-none ${
													selected
														? "bg-secondary text-foreground"
														: "hover:bg-secondary/60"
												}`}
												onClick={() => browser.select(item)}
												onDoubleClick={() => {
													if (item.kind === "dir") browser.enter(item.name);
													else openViewer(item);
												}}
												onContextMenu={(e) => {
													e.preventDefault();
													browser.select(item);
													setContextMenu({
														x: e.clientX,
														y: e.clientY,
														entry: item,
													});
												}}
												onKeyDown={(e) => {
													if (e.key !== "Enter") return;
													if (item.kind === "dir") browser.enter(item.name);
													else openViewer(item);
												}}
											>
												<span className="flex min-w-0 items-center gap-2">
													{item.kind === "dir" ? (
														<Folder className="size-4 shrink-0 text-primary" />
													) : (
														<File className="size-4 shrink-0 text-muted-foreground" />
													)}
													<span
														className={`truncate ${
															item.brokenSymlink
																? "text-muted-foreground line-through"
																: ""
														}`}
													>
														{item.name}
													</span>
													{item.isSymlink && (
														<span
															title={
																item.linkTarget
																	? `符号链接 → ${item.linkTarget}`
																	: "符号链接"
															}
															className="inline-flex shrink-0 items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
														>
															<Link2 className="size-3" />
															{item.linkTarget
																? `→ ${item.linkTarget}`
																: "symlink"}
															{item.brokenSymlink ? " (失效)" : ""}
														</span>
													)}
												</span>
												<span className="flex shrink-0 items-center gap-4 text-xs text-muted-foreground">
													{item.mode && (
														<span className="hidden font-mono md:inline">
															{item.mode}
														</span>
													)}
													{item.owner && (
														<span className="hidden font-mono lg:inline">
															{item.owner}
														</span>
													)}
													<span className="w-16 text-right tabular-nums">
														{item.kind === "dir"
															? "目录"
															: formatSize(item.size)}
													</span>
												</span>
											</div>
										);
									})}
								</div>
							</>
						)}
					</CardContent>

					{dragActive && (
						<div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-background/85 text-sm font-medium text-primary backdrop-blur-[2px]">
							释放鼠标立即上传到当前远程目录
						</div>
					)}

					{browser.loading && (
						<div
							role="status"
							aria-label="正在读取目录"
							aria-live="polite"
							className="absolute inset-0 z-10 flex items-center justify-center gap-2 bg-background/80 text-sm text-muted-foreground backdrop-blur-[2px]"
						>
							<LoaderCircle className="size-5 animate-spin text-primary" />
							<span>正在读取目录…</span>
						</div>
					)}
				</Card>
			</div>

			{/* 右键菜单 */}
			{contextMenu && (
				// biome-ignore lint/a11y/useKeyWithClickEvents: 遮罩点击关闭为有意设计
				// biome-ignore lint/a11y/noStaticElementInteractions: 同上
				<div
					className="fixed inset-0 z-40"
					onClick={() => setContextMenu(null)}
					onContextMenu={(e) => {
						e.preventDefault();
						setContextMenu(null);
					}}
				>
					<div
						ref={menuRef}
						role="menu"
						aria-label={`${contextMenu.entry.name} 操作`}
						className="absolute z-50 min-w-44 rounded-lg border border-border bg-background p-1.5 text-foreground shadow-2xl ring-1 ring-black/10"
						style={{
							left: menuPosition?.x ?? contextMenu.x,
							top: menuPosition?.y ?? contextMenu.y,
						}}
					>
						{contextMenu.entry.kind === "file" && (
							<MenuItem
								label={
									isPreviewMediaName(contextMenu.entry.name)
										? "预览"
										: "查看 / 编辑"
								}
								onClick={() => openViewer(contextMenu.entry)}
								close={() => setContextMenu(null)}
							/>
						)}
						<MenuItem
							label="重命名"
							onClick={() => {
								setRenameTarget(contextMenu.entry);
								setRenameDraft(contextMenu.entry.name);
								setRenameError("");
							}}
							close={() => setContextMenu(null)}
						/>
						<MenuItem
							label="移动到"
							onClick={() => {
								setMoveTarget(contextMenu.entry);
								setDestination(entryRelativePath(contextMenu.entry));
								setMoveError("");
							}}
							close={() => setContextMenu(null)}
						/>
						<MenuItem
							label="复制路径"
							onClick={() => {
								if (!browser.selectedRoot) return;
								const p = joinDisplayPath(
									browser.selectedRoot,
									entryRelativePath(contextMenu.entry),
								);
								void navigator.clipboard?.writeText(p).then(() => {
									showNotice(`已复制路径：${p}`);
								});
							}}
							close={() => setContextMenu(null)}
						/>
						{contextMenu.entry.kind === "file" && (
							<MenuItem
								label="导出下载"
								onClick={async () => {
									const e = contextMenu.entry;
									const rp = entryRelativePath(e);
									setActionError("");
									try {
										const exported = await sdk.files.export(clientId, {
											rootDir: browser.selectedRoot!,
											path: rp,
										});
										startBrowserDownload(
											sdk.storage.downloadUrl(exported.key),
											e.name,
										);
										showNotice("正在开始下载，请查看浏览器下载栏");
									} catch (err) {
										setActionError(formatFileError(err).message);
									}
								}}
								close={() => setContextMenu(null)}
							/>
						)}
						<div className="my-1 border-t border-border" />
						<MenuItem
							label="删除"
							danger
							onClick={() => openDeleteFor(contextMenu.entry)}
							close={() => setContextMenu(null)}
						/>
					</div>
				</div>
			)}

			{/* 新建文件夹 */}
			<Dialog
				open={newDirectoryOpen}
				onOpenChange={(open) => {
					setNewDirectoryOpen(open);
					if (!open) setNewDirectory("");
				}}
			>
				<DialogContent>
					<form
						onSubmit={(event) => {
							event.preventDefault();
							void createDirectory();
						}}
					>
						<DialogTitle>新建文件夹</DialogTitle>
						<DialogDescription>在当前目录中创建一个文件夹。</DialogDescription>
						<div className="mt-5 space-y-2">
							<Label htmlFor="new-directory">文件夹名称</Label>
							<Input
								id="new-directory"
								value={newDirectory}
								onChange={(event) => setNewDirectory(event.target.value)}
								autoFocus
								autoComplete="off"
							/>
						</div>
						<div className="mt-6 flex justify-end gap-2">
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => setNewDirectoryOpen(false)}
							>
								取消
							</Button>
							<Button type="submit" size="sm" disabled={!newDirectory.trim()}>
								创建
							</Button>
						</div>
					</form>
				</DialogContent>
			</Dialog>

			{/* 新建文件 */}
			<Dialog
				open={newFileOpen}
				onOpenChange={(open) => {
					setNewFileOpen(open);
					if (!open) {
						setNewFileName("");
						setCreateFileError("");
					}
				}}
			>
				<DialogContent>
					<form
						onSubmit={(event) => {
							event.preventDefault();
							void createNewFile();
						}}
					>
						<DialogTitle>新建文件</DialogTitle>
						<DialogDescription>在当前目录中创建一个空白文件。</DialogDescription>
						<div className="mt-5 space-y-2">
							<Label htmlFor="new-file">文件名称</Label>
							<Input
								id="new-file"
								value={newFileName}
								onChange={(event) => setNewFileName(event.target.value)}
								autoFocus
								autoComplete="off"
							/>
						</div>
						{createFileError && (
							<p role="alert" className="mt-3 text-sm text-red-400">
								{createFileError}
							</p>
						)}
						<div className="mt-6 flex justify-end gap-2">
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => setNewFileOpen(false)}
							>
								取消
							</Button>
							<Button type="submit" size="sm" disabled={!newFileName.trim()}>
								创建
							</Button>
						</div>
					</form>
				</DialogContent>
			</Dialog>

			{/* 重命名 */}
			<Dialog
				open={renameTarget !== null}
				onOpenChange={(open) => {
					if (!open) {
						setRenameTarget(null);
						setRenameDraft("");
						setRenameError("");
					}
				}}
			>
				<DialogContent>
					<form
						onSubmit={(event) => {
							event.preventDefault();
							void submitRename();
						}}
					>
						<DialogTitle>重命名</DialogTitle>
						<DialogDescription>
							修改{" "}
							<strong className="font-mono text-foreground">
								{renameTarget?.name}
							</strong>{" "}
							的名称。
						</DialogDescription>
						<div className="mt-5 space-y-2">
							<Label htmlFor="rename-input">新名称</Label>
							<Input
								id="rename-input"
								value={renameDraft}
								onChange={(event) => setRenameDraft(event.target.value)}
								autoFocus
								autoComplete="off"
							/>
						</div>
						{renameError && (
							<p role="alert" className="mt-3 text-sm text-red-400">
								{renameError}
							</p>
						)}
						<div className="mt-6 flex justify-end gap-2">
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => setRenameTarget(null)}
							>
								取消
							</Button>
							<Button type="submit" size="sm" disabled={!renameDraft.trim()}>
								保存重命名
							</Button>
						</div>
					</form>
				</DialogContent>
			</Dialog>

			{/* 移动到弹窗 */}
			<Dialog
				open={moveTarget !== null && !confirmOverwrite}
				onOpenChange={(open) => {
					if (!open) {
						setMoveTarget(null);
						setDestination("");
						setMoveError("");
					}
				}}
			>
				<DialogContent>
					<form
						onSubmit={(event) => {
							event.preventDefault();
							void submitMove(false);
						}}
					>
						<DialogTitle>移动到</DialogTitle>
						<DialogDescription>
							输入相对于根路径{" "}
							<code className="font-mono">{browser.selectedRoot}</code>{" "}
							的目标路径。
						</DialogDescription>
						<div className="mt-5 space-y-2">
							<Label htmlFor="move-destination">目标路径</Label>
							<Input
								id="move-destination"
								value={destination}
								onChange={(event) => setDestination(event.target.value)}
								autoFocus
								autoComplete="off"
							/>
						</div>
						{moveError && (
							<p role="alert" className="mt-3 text-sm text-red-400">
								{moveError}
							</p>
						)}
						<div className="mt-6 flex justify-end gap-2">
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => setMoveTarget(null)}
							>
								取消
							</Button>
							<Button type="submit" size="sm" disabled={!destination.trim()}>
								确认移动
							</Button>
						</div>
					</form>
				</DialogContent>
			</Dialog>

			{/* 分级轻确认：删除 & 覆盖 */}
			{browser.selectedRoot && entry && (
				<>
					<ConfirmTargetDialog
						open={confirmDelete}
						mode="confirm"
						target={fullTarget}
						title={`删除${entry.kind === "dir" ? "目录" : "文件"}`}
						description={
							<span>
								此操作不可撤销
								{entry.kind === "dir" ? "（将递归删除目录下全部内容）" : ""}
								{browser.executionContext?.elevated
									? `，将以 ${browser.executionContext.runAs} 超管权限执行：`
									: "："}
							</span>
						}
						confirmCheckboxLabel={
							isTopLevelDirDelete
								? "我确认以超管权限递归删除该顶层目录及其下全部内容"
								: undefined
						}
						busy={deleteBusy}
						error={deleteError}
						onOpenChange={(open) => {
							setConfirmDelete(open);
							if (!open) {
								setDeleteTarget(null);
								setDeleteError("");
							}
						}}
						onConfirm={executeDelete}
					/>
					<ConfirmTargetDialog
						open={confirmOverwrite}
						mode="confirm"
						confirmLabel="确认覆盖"
						target={joinDisplayPath(browser.selectedRoot, destination)}
						title="覆盖目标"
						description={<span>目标已存在，是否覆盖？</span>}
						busy={overwriteBusy}
						error={moveError}
						onOpenChange={setConfirmOverwrite}
						onConfirm={() => submitMove(true)}
					/>
				</>
			)}

			<Dialog
				open={uploadConfirm !== null}
				onOpenChange={(open) => {
					if (!open) setUploadConfirm(null);
				}}
			>
				<DialogContent>
					<DialogTitle>确认覆盖</DialogTitle>
					<DialogDescription>
						覆盖当前目录中的{" "}
						<strong className="text-foreground">
							{uploadConfirm
								? joinDisplayPath(
										browser.selectedRoot ?? "",
										uploadConfirm.targetPath,
									)
								: ""}
							？
						</strong>
					</DialogDescription>
					<div className="mt-6 flex justify-end gap-2">
						<Button
							type="button"
							variant="ghost"
							onClick={() => setUploadConfirm(null)}
						>
							取消
						</Button>
						<Button
							type="button"
							onClick={() => {
								const pending = uploadConfirm;
								setUploadConfirm(null);
								if (!pending) return;
								void runImport(
									pending.file,
									pending.targetPath,
									true,
									pending.fileId,
								);
							}}
						>
							确认覆盖
						</Button>
					</div>
				</DialogContent>
			</Dialog>

			{/* 文件查看 / 编辑 / 预览弹窗 */}
			{viewEntry && (
				<FileViewerDialog
					clientId={clientId}
					rootDir={viewEntry.rootDir}
					path={viewEntry.path}
					entry={viewEntry.entry}
					onClose={() => setViewEntry(null)}
					onChanged={browser.refresh}
					onDelete={() => openDeleteFor(viewEntry.entry)}
				/>
			)}
		</div>
	);
}

// ── 右键菜单项 ──
function MenuItem({
	label,
	danger,
	onClick,
	close,
}: {
	label: string;
	danger?: boolean;
	onClick: () => void;
	close: () => void;
}) {
	return (
		<button
			type="button"
			role="menuitem"
			className={`min-h-10 w-full rounded-md px-3 py-2 text-left text-sm transition-colors ${
				danger ? "text-red-400 hover:bg-red-500/15" : "hover:bg-secondary"
			}`}
			onClick={() => {
				onClick();
				close();
			}}
		>
			{label}
		</button>
	);
}

// ── 工具函数 ──
function joinDisplayPath(root: string, relative: string): string {
	if (!relative || relative === ".") return root;
	const separator = root.includes("\\") ? "\\" : "/";
	return `${root.replace(/[\\/]$/, "")}${separator}${relative.replaceAll("/", separator)}`;
}

function formatSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	if (bytes < 1024 * 1024 * 1024)
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
