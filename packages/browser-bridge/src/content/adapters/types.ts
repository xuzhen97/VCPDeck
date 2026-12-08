/** 用户气泡 DOM 句柄。 */
export interface UserTurnHandle {
	id: string;
	root: HTMLElement;
	textEl: HTMLElement;
	rawText: string;
}

/** 模型回复气泡 DOM 句柄（已排除思维链/工具卡片噪声）。 */
export interface ModelTurnHandle {
	id: string;
	root: HTMLElement;
	textEl: HTMLElement;
	cleanText: string;
	hasManualOneRingSync?: boolean;
}

/** 站点 DOM 适配器的最小契约（一期实现 gemini，留出二期多站扩展边界）。 */
export interface SiteAdapter {
	readonly id: "gemini";
	matchUrl(url: URL): boolean;
	getConversationId(url: URL): string | null;

	/** 最小 4 类 DOM 锚点：编辑器、发送按钮、生成态、气泡列表。 */
	isReady(): boolean;
	getEditor(): HTMLElement | null;
	getEditorText(): string;
	setEditorText(text: string): boolean;
	matchesSendButton(target: EventTarget | null): boolean;
	triggerNativeSend(): boolean;
	isGenerating(): boolean;

	listUserTurns(): UserTurnHandle[];
	listModelTurns(): ModelTurnHandle[];
	getFloatingAnchor(): HTMLElement | null;
}
