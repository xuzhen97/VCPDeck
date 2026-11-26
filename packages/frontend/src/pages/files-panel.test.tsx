import type { VcpDeckClient } from "@vcpdeck/sdk";
import { FILE_TEXT_MAX_BYTES, FileErrorCode } from "@vcpdeck/shared";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SdkProvider } from "@/api/context";
import { uploadDirect, uploadFile } from "@/api/upload-file";
import { FilesPanel } from "./files-panel";

vi.mock("@/api/upload-file", () => ({
	uploadFile: vi.fn().mockResolvedValue(undefined),
	uploadDirect: vi.fn().mockResolvedValue(undefined),
}));

function renderFiles(overrides: Record<string, unknown> = {}) {
	const files = {
		roots: vi.fn().mockResolvedValue(["D:\\"]),
		rootsInfo: vi.fn().mockResolvedValue({
			roots: ["D:\\"],
			shortcuts: [{ label: "工作区", rootDir: "D:\\", path: "work" }],
			executionContext: {
				elevated: true,
				mode: "sudo-helper",
				runAs: "root",
			},
		}),
		list: vi.fn().mockResolvedValue({
			entries: [
				{
					name: "README.md",
					kind: "file",
					size: 300000,
					mtime: "2026-07-26T00:00:00.000Z",
				},
			],
		}),
		stat: vi.fn().mockResolvedValue({
			name: "README.md",
			kind: "file",
			size: 300000,
			mtime: "2026-07-26T00:00:00.000Z",
		}),
		readText: vi.fn().mockResolvedValue({
			content: "hello",
			size: 5,
			mtimeMs: 1000,
			isBinary: false,
		}),
		readRange: vi.fn().mockResolvedValue({
			content: "tail line 1\ntail line 2\n",
			offset: 100,
			length: 24,
			totalSize: 3_000_000,
			hasMoreBefore: true,
			hasMoreAfter: false,
			mtimeMs: 1000,
		}),
		writeText: vi.fn().mockResolvedValue({ path: "D:/README.md", mtimeMs: 2000 }),
		createFile: vi.fn().mockResolvedValue({ path: "D:/notes.txt", mtimeMs: 2000 }),
		mkdir: vi.fn(),
		delete: vi.fn().mockResolvedValue({ path: "README.md" }),
		move: vi.fn().mockResolvedValue({ path: "D:/renamed.md" }),
		export: vi.fn().mockResolvedValue({ key: "preview-key" }),
		createUploadSession: vi.fn().mockResolvedValue({
			jobId: "upload-job",
			fileId: "file-1",
			status: "waiting_input",
			upload: { kind: "proxy", url: "/api/storage/upload/key", expiresAt: 123 },
		}),
		completeUpload: vi.fn().mockResolvedValue({
			jobId: "upload-job",
			status: "running",
			type: "file.import",
		}),
		refreshUploadPartUrls: vi.fn(),
		updateUploadProgress: vi.fn().mockResolvedValue(undefined),
		import: vi.fn(),
		...overrides,
	};
	const jobs = {
		wait: vi.fn().mockResolvedValue({
			jobId: "upload-job",
			status: "done",
			type: "file.import",
			progress: { loaded: 5, total: 5 },
		}),
	};
	const storage = {
		downloadUrl: vi.fn(
			(key: string) =>
				`/api/storage/download-redirect/${encodeURIComponent(key)}`,
		),
		previewUrl: vi.fn(
			(key: string) => `/api/storage/preview/${encodeURIComponent(key)}`,
		),
	};
	const client = {
		files,
		jobs,
		storage,
	} as unknown as VcpDeckClient;
	(files as Record<string, unknown>).jobs = jobs;
	(files as Record<string, unknown>).storage = storage;
	render(
		<SdkProvider client={client}>
			<FilesPanel clientId="client-1" />
		</SdkProvider>,
	);
	return files;
}

describe("FilesPanel", () => {
	it("自动选中首个文件根并展示超管执行身份徽章", async () => {
		const files = renderFiles();
		expect(files.rootsInfo).toHaveBeenCalledWith(
			"client-1",
			expect.any(AbortSignal),
		);
		expect(await screen.findByText("README.md")).toBeVisible();
		expect(files.list).toHaveBeenCalledWith(
			"client-1",
			"D:\\",
			".",
			expect.any(AbortSignal),
		);
		expect(screen.getByTestId("file-privilege-badge")).toHaveTextContent(
			"超管 · root (sudo-helper)",
		);
		expect(screen.getByTestId("file-browser-panel")).toHaveClass(
			"h-full",
			"min-h-0",
		);
		expect(screen.getByTestId("file-list-region")).toHaveClass(
			"overflow-y-auto",
			"lg:min-h-0",
		);
	});

	it("shows a blocking loading overlay while changing directories", async () => {
		let resolveList!: (value: { entries: [] }) => void;
		const files = renderFiles({
			list: vi.fn().mockImplementation(
				() =>
					new Promise<{ entries: [] }>((resolve) => {
						resolveList = resolve;
					}),
			),
		});

		expect(
			await screen.findByRole("status", { name: "正在读取目录" }),
		).toBeVisible();

		await act(async () => resolveList({ entries: [] }));
		expect(
			screen.queryByRole("status", { name: "正在读取目录" }),
		).not.toBeInTheDocument();
		expect(files.list).toHaveBeenCalledOnce();
	});

	it("支持面包屑导航与路径地址栏直达", async () => {
		const files = renderFiles({
			rootsInfo: vi.fn().mockResolvedValue({
				roots: ["/"],
				shortcuts: [{ label: "系统配置", rootDir: "/", path: "etc" }],
			}),
			list: vi
				.fn()
				.mockResolvedValueOnce({
					entries: [
						{
							name: "projects",
							kind: "dir",
							size: 0,
							mtime: "2026-07-26T00:00:00.000Z",
						},
					],
				})
				.mockResolvedValue({ entries: [] }),
		});

		await userEvent.dblClick(
			await screen.findByRole("button", { name: /^projects/ }),
		);
		await userEvent.click(screen.getByRole("button", { name: "编辑路径" }));
		const pathInput = screen.getByLabelText("跳转路径");
		await userEvent.clear(pathInput);
		await userEvent.type(pathInput, "/etc/nginx{enter}");

		expect(files.list).toHaveBeenLastCalledWith(
			"client-1",
			"/",
			"etc/nginx",
			expect.any(AbortSignal),
		);
	});

	it("支持新建文件与新建文件夹", async () => {
		const files = renderFiles();
		await screen.findByText("README.md");

		await userEvent.click(screen.getByRole("button", { name: "新建文件" }));
		await userEvent.type(screen.getByLabelText("文件名称"), "app.env");
		await userEvent.click(screen.getByRole("button", { name: "创建" }));
		expect(files.createFile).toHaveBeenCalledWith("client-1", {
			rootDir: "D:\\",
			path: "app.env",
			content: "",
		});

		await userEvent.click(screen.getByRole("button", { name: "新建文件夹" }));
		await userEvent.type(screen.getByLabelText("文件夹名称"), "reports");
		await userEvent.click(screen.getByRole("button", { name: "创建" }));
		expect(files.mkdir).toHaveBeenCalledWith("client-1", {
			rootDir: "D:\\",
			path: "reports",
		});
	});

	it("双击读取文本与 Markdown 预览切换", async () => {
		const files = renderFiles();
		const file = await screen.findByRole("button", { name: /^README\.md/ });

		await userEvent.click(file);
		expect(files.readText).not.toHaveBeenCalled();

		await userEvent.dblClick(file);
		expect(files.readText).toHaveBeenCalledWith(
			"client-1",
			"D:\\",
			"README.md",
			FILE_TEXT_MAX_BYTES,
			expect.any(AbortSignal),
		);
		expect(
			await screen.findByRole("textbox", { name: "文件内容" }),
		).toHaveValue("hello");
		expect(screen.getByTestId("markdown-preview")).toBeVisible();
	});

	it("右键支持重命名与普通文件一键确认删除，并展示 PROTECTED_PATH 拦截提示", async () => {
		const files = renderFiles({
			delete: vi.fn().mockRejectedValueOnce({
				errorCode: FileErrorCode.PROTECTED_PATH,
				errorMessage: "受保护的系统或核心路径禁止删除",
			}),
		});
		fireEvent.contextMenu(
			await screen.findByRole("button", { name: /^README\.md/ }),
		);

		await userEvent.click(screen.getByRole("menuitem", { name: "重命名" }));
		const renameInput = screen.getByLabelText("新名称");
		await userEvent.clear(renameInput);
		await userEvent.type(renameInput, "CHANGELOG.md");
		await userEvent.click(screen.getByRole("button", { name: "保存重命名" }));
		expect(files.move).toHaveBeenCalledWith("client-1", {
			rootDir: "D:\\",
			source: "README.md",
			destination: "CHANGELOG.md",
			overwrite: false,
		});

		fireEvent.contextMenu(
			await screen.findByRole("button", { name: /^README\.md/ }),
		);
		await userEvent.click(screen.getByRole("menuitem", { name: "删除" }));
		// 一键确认删除，无需手敲全路径
		await userEvent.click(screen.getByRole("button", { name: "删除" }));
		expect(
			await screen.findByText("受保护的系统或核心路径禁止删除"),
		).toBeVisible();
	});

	it("顶层一级目录删除需要勾选高危确认框", async () => {
		const files = renderFiles({
			list: vi.fn().mockResolvedValue({
				entries: [
					{
						name: "etc",
						kind: "dir",
						size: 0,
						mtime: "2026-07-26T00:00:00.000Z",
					},
				],
			}),
		});
		fireEvent.contextMenu(await screen.findByRole("button", { name: /^etc/ }));
		await userEvent.click(screen.getByRole("menuitem", { name: "删除" }));

		const deleteBtn = screen.getByRole("button", { name: "删除" });
		expect(deleteBtn).toBeDisabled();
		await userEvent.click(
			screen.getByLabelText(/我确认以超管权限递归删除该顶层目录/),
		);
		expect(deleteBtn).toBeEnabled();
		await userEvent.click(deleteBtn);
		expect(files.delete).toHaveBeenCalledWith("client-1", {
			rootDir: "D:\\",
			path: "etc",
			recursive: true,
		});
	});

	it("超大日志自动进入只读尾查模式并支持加载更早片段", async () => {
		const files = renderFiles({
			list: vi.fn().mockResolvedValue({
				entries: [
					{
						name: "app.log",
						kind: "file",
						size: FILE_TEXT_MAX_BYTES + 1024,
						mtime: "2026-07-26T00:00:00.000Z",
					},
				],
			}),
		});
		await userEvent.dblClick(
			await screen.findByRole("button", { name: /^app\.log/ }),
		);

		expect(await screen.findByText("大文件尾查（只读）")).toBeVisible();
		expect(files.readRange).toHaveBeenCalledWith(
			"client-1",
			{
				rootDir: "D:\\",
				path: "app.log",
				length: 131072,
				fromEnd: true,
			},
			expect.any(AbortSignal),
		);
		await userEvent.click(
			screen.getByRole("button", { name: "加载更早片段" }),
		);
		expect(files.readRange).toHaveBeenCalledTimes(2);
	});

	it("图片文件走受鉴权预览导出与内联预览 URL", async () => {
		const files = renderFiles({
			list: vi.fn().mockResolvedValue({
				entries: [
					{
						name: "shot.png",
						kind: "file",
						size: 1024,
						mtime: "2026-07-26T00:00:00.000Z",
					},
				],
			}),
			export: vi.fn().mockResolvedValue({ key: "img-key-1" }),
		});
		await userEvent.dblClick(
			await screen.findByRole("button", { name: /^shot\.png/ }),
		);

		expect(files.export).toHaveBeenCalledWith(
			"client-1",
			{ rootDir: "D:\\", path: "shot.png", purpose: "preview" },
			expect.any(AbortSignal),
		);
		const img = await screen.findByRole("img", { name: "shot.png" });
		expect(img).toHaveAttribute(
			"src",
			"/api/storage/preview/img-key-1",
		);
	});

	it("保存遇到 FILE_MODIFIED 并发冲突时提示重新加载或强制覆盖", async () => {
		const files = renderFiles({
			writeText: vi
				.fn()
				.mockRejectedValueOnce({ errorCode: FileErrorCode.FILE_MODIFIED })
				.mockResolvedValueOnce({ path: "D:/README.md", mtimeMs: 3000 }),
		});
		await userEvent.dblClick(
			await screen.findByRole("button", { name: /^README\.md/ }),
		);
		const box = await screen.findByRole("textbox", { name: "文件内容" });
		await userEvent.type(box, "!");
		await userEvent.click(screen.getByRole("button", { name: "保存 (Ctrl+S)" }));

		expect(
			await screen.findByText(/文件在编辑期间已在磁盘被修改/),
		).toBeVisible();
		await userEvent.click(screen.getByRole("button", { name: "强制覆盖" }));
		expect(files.writeText).toHaveBeenLastCalledWith("client-1", {
			rootDir: "D:\\",
			path: "README.md",
			content: "hello!",
			force: true,
		});
	});

	it("uploads one file to the current remote directory and handles direct upload", async () => {
		const files = renderFiles();
		await screen.findByText("README.md");
		const file = new File(["hello"], "report.txt", { type: "text/plain" });

		await userEvent.upload(screen.getByLabelText("选择上传文件"), file);

		await waitFor(() =>
			expect(files.createUploadSession).toHaveBeenCalledWith(
				{
					clientId: "client-1",
					rootDir: "D:\\",
					targetPath: "report.txt",
					filename: "report.txt",
					size: 5,
					mimeType: "text/plain",
					overwrite: false,
				},
				expect.any(AbortSignal),
			),
		);
		expect(uploadFile).toHaveBeenCalledWith(
			`${window.location.origin}/api/storage/upload/key`,
			file,
			expect.objectContaining({ onProgress: expect.any(Function) }),
		);
		expect(await screen.findByText("导入完成：report.txt")).toBeVisible();
		await userEvent.click(screen.getByRole("button", { name: "关闭上传提示" }));
		expect(screen.queryByText("导入完成：report.txt")).not.toBeInTheDocument();

		vi.mocked(uploadDirect).mockImplementationOnce(
			async (_parts, _size, _file, opts) => {
				opts.onProgress?.(5, 5);
			},
		);
		const directFiles = renderFiles({
			createUploadSession: vi.fn().mockResolvedValue({
				jobId: "upload-job-2",
				fileId: "file-2",
				status: "waiting_input",
				upload: {
					kind: "direct",
					fileId: "aliyun-file",
					uploadId: "up-1",
					partSize: 5,
					parts: [{ partNumber: 1, url: "https://oss.example/p1" }],
				},
			}),
		});
		await screen.findByText("README.md");
		await userEvent.upload(
			screen.getAllByLabelText("选择上传文件")[1]!,
			new File(["hello"], "direct.txt", { type: "text/plain" }),
		);
		await waitFor(() => expect(uploadDirect).toHaveBeenCalled());
		expect(directFiles.completeUpload).toHaveBeenCalled();
	});

	it("右键导出使用稳定下载地址", async () => {
		const anchorClick = vi
			.spyOn(HTMLAnchorElement.prototype, "click")
			.mockImplementation(() => {});
		const files = renderFiles({
			export: vi.fn().mockResolvedValue({ key: "aliyun-file" }),
		});
		fireEvent.contextMenu(
			await screen.findByRole("button", { name: /^README\.md/ }),
		);

		await userEvent.click(screen.getByRole("menuitem", { name: "导出下载" }));
		await waitFor(() => expect(anchorClick).toHaveBeenCalledOnce());
		expect(
			(files as Record<string, any>).storage.downloadUrl,
		).toHaveBeenCalledWith("aliyun-file");
	});
});
