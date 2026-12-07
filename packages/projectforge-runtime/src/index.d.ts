import type { EventEmitter } from "node:events";

export interface ProjectForgeWorkspaceDescriptor {
	id: string;
	alias: string;
	path: string;
	enabled: boolean;
}

export interface ProjectForgeWorkspaceServiceFacade {
	list(): ProjectForgeWorkspaceDescriptor[];
	getActiveWorkspaceId?(): string | null;
}

export interface ProjectForgeRuntimeConfig {
	BASH_ENABLED?: boolean;
	BASH_EXECUTABLE?: string;
	QUERY_MAX_CONCURRENCY?: number;
	ALLOWED_DIRECTORIES?: string;
	PROJECTFORGE_DB_PATH?: string;
	MAX_EDIT_FILE_SIZE?: number;
	READ_MAX_FILES?: number;
	READ_MAX_TOTAL_BYTES?: number;
	AST_INDEX_ENABLED?: boolean;
	PROJECTFORGE_SERVICE_BINARY?: string;
	PROJECTFORGE_NODE_EXECUTABLE?: string;
}

export interface ProjectForgeInitializeOptions {
	config?: ProjectForgeRuntimeConfig;
	dbPath?: string;
	serviceBinaryPath?: string;
	indexerBinaryPath?: string;
	nodeExecutable?: string;
	logger?: Console | { info?: (...args: unknown[]) => void; warn?: (...args: unknown[]) => void; error?: (...args: unknown[]) => void };
	workspaceService?: ProjectForgeWorkspaceServiceFacade | null;
	services?: {
		workspaceService?: ProjectForgeWorkspaceServiceFacade | null;
	};
}

export interface ProjectForgeContentPart {
	type: string;
	text?: string;
	image_url?: { url: string; [key: string]: unknown };
	[key: string]: unknown;
}

export interface ProjectForgeToolResult {
	content: ProjectForgeContentPart[];
	details?: Record<string, unknown>;
}

export interface ProjectForgeGuiFacade {
	listProjects(options?: { includeDeleted?: boolean; query?: string }): Promise<Array<Record<string, unknown>>>;
	getProject(projectId: string, options?: { timelineLimit?: number }): Promise<Record<string, unknown>>;
	getTimeline(projectId: string, options?: { limit?: number; beforeBatch?: number | null }): Promise<Record<string, unknown>>;
	searchHistory(filters?: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
	getBatchNodes(projectId: string, batchId: number): Promise<Record<string, unknown>>;
	getNodeDetail(projectId: string, nodeId: number): Promise<Record<string, unknown>>;
	exportReport(projectId: string): Promise<{ filename: string; markdown: string }>;
	revertFileChange(input: Record<string, unknown>): Promise<Record<string, unknown>>;
	acceptProject(projectId: string): Promise<Record<string, unknown>>;
	deleteProject(projectId: string): Promise<Record<string, unknown>>;
}

export function initialize(options?: ProjectForgeInitializeOptions): unknown;
export function ensureRuntime(options?: ProjectForgeInitializeOptions): unknown;
export function processToolCall(
	args: Record<string, unknown>,
	executionContext?: { allowBash?: boolean; [key: string]: unknown },
): Promise<ProjectForgeToolResult>;
export function cleanup(): Promise<void>;
export const gui: ProjectForgeGuiFacade;
export const events: EventEmitter;
export function resolveDefaultBinaryPath(platform?: NodeJS.Platform, arch?: string): string;
export function binaryStampOf(filePath: string): string | null;
export function probeBinary(customBinaryPath?: string): { binaryFound: boolean; binaryPath: string };
