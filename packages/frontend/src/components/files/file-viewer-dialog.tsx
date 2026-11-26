import {
	FILE_PREVIEW_MAX_BYTES,
	FILE_TEXT_MAX_BYTES,
	FileErrorCode,
	type FileEntry,
} from "@vcpdeck/shared";
import {
	AlertTriangle,
	FileCode2,
	LoaderCircle,
	Maximize2,
	Minimize2,
	RefreshCw,
	X,
	ZoomIn,
	ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { useSdk } from "@/api/context";
import { startBrowserDownload } from "@/api/download-file";
import { CodeEditor } from "@/components/files/code-editor";
import { formatFileError } from "@/components/files/file-error-message";
import { Button } from "@/components/ui/button";

type ViewerKind = "image" | "pdf" | "audio" | "video" | "markdown" | "text";

function detectViewerKind(name: string): ViewerKind {
	const lower = name.toLowerCase();
	if (
		/\.(png|jpe?g|webp|gif|svg|avif|bmp|ico)$/.test(lower)
	) {
		return "image";
	}
	if (lower.endsWith(".pdf")) return "pdf";
	if (/\.(mp3|wav|ogg)$/.test(lower)) return "audio";
	if (/\.(mp4|webm)$/.test(lower)) return "video";
	if (/\.(md|markdown)$/.test(lower)) return "markdown";
	return "text";
}

function formatSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	if (bytes < 1024 * 1024 * 1024) {
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}
	return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

const TAIL_CHUNK_BYTES = 128 * 1024;

interface FileViewerDialogProps {
	clientId: string;
	rootDir: string;
	path: string;
	entry: FileEntry;
	onClose: () => void;
	onChanged: () => void;
	onDelete?: () => void;
}

/** 统一文件查看 / 编辑 / 富媒体 / 大日志尾查弹窗。 */
export function FileViewerDialog({
	clientId,
	rootDir,
	path,
	entry,
	onClose,
	onChanged,
	onDelete,
}: FileViewerDialogProps) {
	const sdk = useSdk();
	const viewerKind = detectViewerKind(entry.name);
	const [fullscreen, setFullscreen] = useState(false);
	const [loading, setLoading] = useState(true);
	const [errorMsg, setErrorMsg] = useState("");
	const [saving, setSaving] = useState(false);
	const [saveNotice, setSaveNotice] = useState("");
	const [conflictPrompt, setConflictPrompt] = useState(false);

	// 文本编辑状态
	const [content, setContent] = useState("");
	const [initialContent, setInitialContent] = useState("");
	const [mtimeMs, setMtimeMs] = useState<number | undefined>();
	const [isBinary, setIsBinary] = useState(false);
	const [mimeGuess, setMimeGuess] = useState<string>();
	const [mdMode, setMdMode] = useState<"edit" | "preview" | "split">("split");

	// 大日志尾查模式状态
	const [tailMode, setTailMode] = useState(false);
	const [tailRange, setTailRange] = useState<{
		offset: number;
		length: number;
		totalSize: number;
		hasMoreBefore: boolean;
	} | null>(null);

	// 富媒体预览状态
	const [previewUrl, setPreviewUrl] = useState<string | null>(null);
	const [zoom, setZoom] = useState(1);

	const isDirty = !tailMode && !isBinary && content !== initialContent;

	const loadTailRange = useCallback(
		async (
			opts: { offset?: number; fromEnd?: boolean },
			signal?: AbortSignal,
		) => {
			setLoading(true);
			setErrorMsg("");
			try {
				const res = await sdk.files.readRange(
					clientId,
					{
						rootDir,
						path,
						length: TAIL_CHUNK_BYTES,
						...(opts.fromEnd ? { fromEnd: true } : { offset: opts.offset }),
					},
					signal,
				);
				if (res.isBinary) {
					setIsBinary(true);
					setTailMode(false);
					return;
				}
				setTailMode(true);
				setContent(res.content);
				setInitialContent(res.content);
				setTailRange({
					offset: res.offset,
					length: res.length,
					totalSize: res.totalSize,
					hasMoreBefore: res.hasMoreBefore,
				});
			} catch (reason) {
				if (signal?.aborted) return;
				setErrorMsg(formatFileError(reason).message);
			} finally {
				if (!signal?.aborted) setLoading(false);
			}
		},
		[clientId, path, rootDir, sdk],
	);

	const loadInitial = useCallback(
		async (signal?: AbortSignal) => {
			setLoading(true);
			setErrorMsg("");
			setSaveNotice("");
			setConflictPrompt(false);
			setIsBinary(false);
			setTailMode(false);
			setPreviewUrl(null);

			if (
				viewerKind === "image" ||
				viewerKind === "pdf" ||
				viewerKind === "audio" ||
				viewerKind === "video"
			) {
				if (entry.size > FILE_PREVIEW_MAX_BYTES) {
					setErrorMsg("文件超过 50 MiB 预览上限，请使用导出下载");
					setLoading(false);
					return;
				}
				try {
					const exported = await sdk.files.export(
						clientId,
						{ rootDir, path, purpose: "preview" },
						signal,
					);
					setPreviewUrl(sdk.storage.previewUrl(exported.key));
				} catch (reason) {
					if (signal?.aborted) return;
					setErrorMsg(formatFileError(reason).message);
				} finally {
					if (!signal?.aborted) setLoading(false);
				}
				return;
			}

			if (entry.size > FILE_TEXT_MAX_BYTES) {
				if (typeof sdk.files.readRange === "function") {
					await loadTailRange({ fromEnd: true }, signal);
				} else {
					setErrorMsg("文件超过在线编辑上限，请使用导出下载");
					setLoading(false);
				}
				return;
			}

			try {
				const res = await sdk.files.readText(
					clientId,
					rootDir,
					path,
					FILE_TEXT_MAX_BYTES,
					signal,
				);
				if (res.isBinary) {
					setIsBinary(true);
					setMimeGuess(res.mimeGuess);
					setContent("");
					setInitialContent("");
				} else {
					setContent(res.content);
					setInitialContent(res.content);
					setMtimeMs(res.mtimeMs);
				}
			} catch (reason) {
				if (signal?.aborted) return;
				const err = formatFileError(reason);
				if (
					err.code === FileErrorCode.SIZE_EXCEEDED &&
					typeof sdk.files.readRange === "function"
				) {
					await loadTailRange({ fromEnd: true }, signal);
					return;
				}
				setErrorMsg(
					err.code === FileErrorCode.SIZE_EXCEEDED
						? "文本超过在线编辑上限，请使用导出下载"
						: err.message,
				);
			} finally {
				if (!signal?.aborted) setLoading(false);
			}
		},
		[clientId, entry.size, loadTailRange, path, rootDir, sdk, viewerKind],
	);

	useEffect(() => {
		const controller = new AbortController();
		void loadInitial(controller.signal);
		return () => controller.abort();
	}, [loadInitial]);

	const requestClose = useCallback(() => {
		if (isDirty && !window.confirm("当前有未保存的修改，确定放弃并关闭吗？")) {
			return;
		}
		onClose();
	}, [isDirty, onClose]);

	const handleSave = useCallback(
		async (force = false) => {
			if (tailMode || isBinary || previewUrl !== null || errorMsg) return;
			setSaving(true);
			setSaveNotice("");
			setErrorMsg("");
			try {
				const res = await sdk.files.writeText(clientId, {
					rootDir,
					path,
					content,
					...(mtimeMs !== undefined && !force ? { expectedMtimeMs: mtimeMs } : {}),
					...(force ? { force: true } : {}),
				});
				setInitialContent(content);
				setMtimeMs(res.mtimeMs ?? Date.now());
				setConflictPrompt(false);
				setSaveNotice("已保存");
				onChanged();
			} catch (reason) {
				const err = formatFileError(reason);
				if (err.code === FileErrorCode.FILE_MODIFIED) {
					setConflictPrompt(true);
				} else {
					setErrorMsg(err.message);
				}
			} finally {
				setSaving(false);
			}
		},
		[
			clientId,
			content,
			errorMsg,
			isBinary,
			mtimeMs,
			onChanged,
			path,
			previewUrl,
			rootDir,
			sdk,
			tailMode,
		],
	);

	useEffect(() => {
		function onKey(e: KeyboardEvent) {
			if (e.key === "Escape") requestClose();
			if ((e.ctrlKey || e.metaKey) && e.key === "s") {
				e.preventDefault();
				void handleSave(false);
			}
		}
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [handleSave, requestClose]);

	const canEditText =
		!loading && !errorMsg && !isBinary && !tailMode && previewUrl === null;

	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: 遮罩点击关闭为有意设计
		// biome-ignore lint/a11y/noStaticElementInteractions: 同上
		<div
			className={`fixed inset-0 z-50 flex items-center justify-center bg-black/50 ${
				fullscreen ? "p-0" : "p-6"
			}`}
			onClick={(e) => {
				if (e.target === e.currentTarget) requestClose();
			}}
		>
			<div
				className={`flex flex-col rounded-lg border border-border bg-card shadow-2xl ${
					fullscreen
						? "h-full w-full rounded-none"
						: "h-[85vh] max-h-[90vh] w-full max-w-5xl"
				}`}
			>
				{/* 标题栏 */}
				<div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
					<div className="min-w-0">
						<div className="flex items-center gap-2">
							<h2 className="truncate font-semibold">{entry.name}</h2>
							{isDirty && (
								<span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-500">
									未保存
								</span>
							)}
							{tailMode && (
								<span className="rounded bg-primary/15 px-1.5 py-0.5 text-[11px] font-medium text-primary">
									大文件尾查（只读）
								</span>
							)}
						</div>
						<p className="text-xs text-muted-foreground">
							{formatSize(entry.size)}
							{entry.mode ? ` · ${entry.mode}` : ""}
							{entry.owner ? ` · ${entry.owner}` : ""}
							{` · ${entry.mtime}`}
						</p>
					</div>

					<div className="flex items-center gap-1">
						{canEditText && viewerKind === "markdown" && (
							<div className="mr-2 flex rounded-md border border-border p-0.5 text-xs">
								{(["edit", "split", "preview"] as const).map((m) => (
									<button
										key={m}
										type="button"
										className={`rounded px-2 py-1 ${
											mdMode === m
												? "bg-secondary font-medium text-foreground"
												: "text-muted-foreground hover:text-foreground"
										}`}
										onClick={() => setMdMode(m)}
									>
										{m === "edit" ? "源码" : m === "split" ? "分屏" : "预览"}
									</button>
								))}
							</div>
						)}
						{viewerKind === "image" && previewUrl && (
							<div className="mr-2 flex items-center gap-1">
								<Button
									size="icon"
									variant="ghost"
									aria-label="缩小"
									onClick={() => setZoom((z) => Math.max(0.25, z - 0.25))}
								>
									<ZoomOut className="size-4" />
								</Button>
								<span className="w-12 text-center text-xs text-muted-foreground">
									{Math.round(zoom * 100)}%
								</span>
								<Button
									size="icon"
									variant="ghost"
									aria-label="放大"
									onClick={() => setZoom((z) => Math.min(4, z + 0.25))}
								>
									<ZoomIn className="size-4" />
								</Button>
							</div>
						)}
						<Button
							size="icon"
							variant="ghost"
							aria-label={fullscreen ? "退出最大化" : "最大化"}
							onClick={() => setFullscreen(!fullscreen)}
						>
							{fullscreen ? (
								<Minimize2 className="size-4" />
							) : (
								<Maximize2 className="size-4" />
							)}
						</Button>
						<Button
							size="icon"
							variant="ghost"
							aria-label="关闭"
							onClick={requestClose}
						>
							<X className="size-4" />
						</Button>
					</div>
				</div>

				{/* 并发冲突提示条 */}
				{conflictPrompt && (
					<div
						role="alert"
						className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-amber-400"
					>
						<span className="flex items-center gap-1.5">
							<AlertTriangle className="size-4 shrink-0" />
							文件在编辑期间已在磁盘被修改，是否重新加载或强制覆盖？
						</span>
						<div className="flex gap-2">
							<Button
								size="sm"
								variant="outline"
								onClick={() => void loadInitial()}
							>
								重新加载
							</Button>
							<Button
								size="sm"
								variant="destructive"
								disabled={saving}
								onClick={() => void handleSave(true)}
							>
								强制覆盖
							</Button>
						</div>
					</div>
				)}

				{/* 内容区 */}
				<div className="flex min-h-80 flex-1 overflow-hidden bg-background/50">
					{loading ? (
						<div
							aria-busy="true"
							className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
						>
							<LoaderCircle className="size-4 animate-spin" />
							正在加载内容…
						</div>
					) : errorMsg ? (
						<div className="flex flex-1 items-center justify-center p-12">
							<p role="alert" className="text-sm text-amber-400">
								{errorMsg}
							</p>
						</div>
					) : previewUrl ? (
						<div className="flex flex-1 items-center justify-center overflow-auto p-4">
							{viewerKind === "image" && (
								<img
									src={previewUrl}
									alt={entry.name}
									style={{ transform: `scale(${zoom})` }}
									className="max-h-full max-w-full origin-center rounded object-contain transition-transform"
								/>
							)}
							{viewerKind === "pdf" && (
								<iframe
									title={entry.name}
									src={previewUrl}
									className="h-full w-full rounded border border-border bg-white"
								/>
							)}
							{viewerKind === "audio" && (
								<audio controls src={previewUrl} className="w-full max-w-md">
									<track kind="captions" />
								</audio>
							)}
							{viewerKind === "video" && (
								<video
									controls
									src={previewUrl}
									className="max-h-full max-w-full rounded"
								>
									<track kind="captions" />
								</video>
							)}
						</div>
					) : isBinary ? (
						<div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
							<FileCode2 className="size-10 text-muted-foreground" />
							<p className="text-sm font-medium">二进制文件不支持在线文本编辑</p>
							<p className="text-xs text-muted-foreground">
								大小 {formatSize(entry.size)}
								{mimeGuess ? ` · 类型 ${mimeGuess}` : ""}
							</p>
						</div>
					) : tailMode ? (
						<div className="flex flex-1 flex-col overflow-hidden">
							<div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
								<span>
									当前片段：{tailRange?.offset ?? 0} –{" "}
									{(tailRange?.offset ?? 0) + (tailRange?.length ?? 0)} /{" "}
									{formatSize(tailRange?.totalSize ?? entry.size)}
								</span>
								<div className="flex gap-2">
									{tailRange?.hasMoreBefore && (
										<Button
											size="sm"
											variant="outline"
											onClick={() =>
												void loadTailRange({
													offset: Math.max(
														0,
														(tailRange?.offset ?? 0) - TAIL_CHUNK_BYTES,
													),
												})
											}
										>
											加载更早片段
										</Button>
									)}
									<Button
										size="sm"
										variant="outline"
										onClick={() => void loadTailRange({ fromEnd: true })}
									>
										<RefreshCw className="mr-1 size-3.5" />
										刷新尾部
									</Button>
								</div>
							</div>
							<CodeEditor
								value={content}
								filename={entry.name}
								readOnly
							/>
						</div>
					) : viewerKind === "markdown" ? (
						<div className="flex flex-1 overflow-hidden">
							{mdMode !== "preview" && (
								<div
									className={`flex min-w-0 flex-1 overflow-hidden ${
										mdMode === "split" ? "border-r border-border" : ""
									}`}
								>
									<CodeEditor
										value={content}
										filename={entry.name}
										onChange={(next) => {
											setContent(next);
											setSaveNotice("");
										}}
										onSave={() => void handleSave(false)}
									/>
								</div>
							)}
							{mdMode !== "edit" && (
								<div
									data-testid="markdown-preview"
									className="prose prose-sm dark:prose-invert min-w-0 flex-1 overflow-y-auto p-6"
								>
									<ReactMarkdown
										remarkPlugins={[remarkGfm]}
										rehypePlugins={[rehypeSanitize]}
									>
										{content}
									</ReactMarkdown>
								</div>
							)}
						</div>
					) : (
						<CodeEditor
							value={content}
							filename={entry.name}
							onChange={(next) => {
								setContent(next);
								setSaveNotice("");
							}}
							onSave={() => void handleSave(false)}
						/>
					)}
				</div>

				{/* 底部操作栏 */}
				<div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
					<div className="flex items-center gap-2">
						{canEditText && (
							<Button
								size="sm"
								disabled={saving}
								onClick={() => void handleSave(false)}
							>
								{saving ? "保存中…" : "保存 (Ctrl+S)"}
							</Button>
						)}
						<Button
							size="sm"
							variant="outline"
							onClick={async () => {
								const exported = await sdk.files.export(clientId, {
									rootDir,
									path,
								});
								startBrowserDownload(
									sdk.storage.downloadUrl(exported.key),
									entry.name,
								);
							}}
						>
							导出下载
						</Button>
						<Button
							size="sm"
							variant="destructive"
							onClick={() => {
								onClose();
								onDelete?.();
							}}
						>
							删除
						</Button>
						{saveNotice && (
							<span className="text-xs text-emerald-500">{saveNotice}</span>
						)}
					</div>
					<span className="text-xs text-muted-foreground">Esc 关闭</span>
				</div>
			</div>
		</div>
	);
}
