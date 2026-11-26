import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
	EditorView,
	highlightActiveLine,
	highlightActiveLineGutter,
	keymap,
	lineNumbers,
} from "@codemirror/view";
import {
	defaultKeymap,
	history,
	historyKeymap,
	indentWithTab,
} from "@codemirror/commands";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import {
	defaultHighlightStyle,
	syntaxHighlighting,
} from "@codemirror/language";
import { useEffect, useRef } from "react";

interface CodeEditorProps {
	value: string;
	filename: string;
	readOnly?: boolean;
	onChange?: (next: string) => void;
	onSave?: () => void;
}

const isJsdomFallback =
	typeof Range === "undefined" ||
	typeof Range.prototype.getClientRects !== "function";

async function loadLanguageExtension(filename: string): Promise<Extension> {
	const lower = filename.toLowerCase();
	if (
		lower.endsWith(".ts") ||
		lower.endsWith(".tsx") ||
		lower.endsWith(".js") ||
		lower.endsWith(".jsx") ||
		lower.endsWith(".mjs") ||
		lower.endsWith(".cjs")
	) {
		const { javascript } = await import("@codemirror/lang-javascript");
		return javascript({
			typescript: lower.endsWith(".ts") || lower.endsWith(".tsx"),
			jsx: lower.endsWith(".tsx") || lower.endsWith(".jsx"),
		});
	}
	if (lower.endsWith(".json") || lower.endsWith(".jsonc")) {
		const { json } = await import("@codemirror/lang-json");
		return json();
	}
	if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
		const { markdown } = await import("@codemirror/lang-markdown");
		return markdown();
	}
	if (lower.endsWith(".yml") || lower.endsWith(".yaml")) {
		const { yaml } = await import("@codemirror/lang-yaml");
		return yaml();
	}
	if (lower.endsWith(".py")) {
		const { python } = await import("@codemirror/lang-python");
		return python();
	}
	if (lower.endsWith(".html") || lower.endsWith(".htm")) {
		const { html } = await import("@codemirror/lang-html");
		return html();
	}
	if (lower.endsWith(".css") || lower.endsWith(".scss")) {
		const { css } = await import("@codemirror/lang-css");
		return css();
	}
	if (lower.endsWith(".sql")) {
		const { sql } = await import("@codemirror/lang-sql");
		return sql();
	}
	if (lower.endsWith(".xml") || lower.endsWith(".svg")) {
		const { xml } = await import("@codemirror/lang-xml");
		return xml();
	}
	return [];
}

const editorTheme = EditorView.theme({
	"&": {
		height: "100%",
		width: "100%",
		fontSize: "13px",
		backgroundColor: "transparent",
		color: "inherit",
	},
	".cm-scroller": {
		overflow: "auto",
		fontFamily:
			'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
		lineHeight: "1.6",
	},
	".cm-gutters": {
		backgroundColor: "transparent",
		color: "var(--muted-foreground)",
		borderRight: "1px solid var(--border)",
	},
	".cm-activeLine, .cm-activeLineGutter": {
		backgroundColor: "color-mix(in srgb, var(--secondary) 45%, transparent)",
	},
	"&.cm-focused": {
		outline: "none",
	},
});

/** 基于 CodeMirror 6 的轻量代码编辑器（按文件后缀懒加载语法高亮）。 */
export function CodeEditor({
	value,
	filename,
	readOnly = false,
	onChange,
	onSave,
}: CodeEditorProps) {
	const hostRef = useRef<HTMLDivElement>(null);
	const viewRef = useRef<EditorView | null>(null);
	const langCompartmentRef = useRef(new Compartment());
	const onChangeRef = useRef(onChange);
	const onSaveRef = useRef(onSave);
	onChangeRef.current = onChange;
	onSaveRef.current = onSave;

	useEffect(() => {
		if (isJsdomFallback || !hostRef.current) return;

		const langCompartment = langCompartmentRef.current;
		const state = EditorState.create({
			doc: value,
			extensions: [
				lineNumbers(),
				highlightActiveLineGutter(),
				highlightActiveLine(),
				history(),
				highlightSelectionMatches(),
				syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
				editorTheme,
				EditorState.readOnly.of(readOnly),
				EditorView.editable.of(!readOnly),
				EditorView.contentAttributes.of({ "aria-label": "文件内容" }),
				langCompartment.of([]),
				keymap.of([
					{
						key: "Mod-s",
						run: () => {
							if (!readOnly) onSaveRef.current?.();
							return true;
						},
					},
					indentWithTab,
					...defaultKeymap,
					...historyKeymap,
					...searchKeymap,
				]),
				EditorView.updateListener.of((update) => {
					if (update.docChanged) {
						onChangeRef.current?.(update.state.doc.toString());
					}
				}),
			],
		});

		const view = new EditorView({ state, parent: hostRef.current });
		viewRef.current = view;

		let cancelled = false;
		void loadLanguageExtension(filename).then((ext) => {
			if (cancelled || !viewRef.current) return;
			viewRef.current.dispatch({
				effects: langCompartment.reconfigure(ext),
			});
		});

		return () => {
			cancelled = true;
			view.destroy();
			viewRef.current = null;
		};
		// 仅在文件切换或只读模式变化时重建编辑器实例；内容变更由下方受控同步处理
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [filename, readOnly]);

	useEffect(() => {
		const view = viewRef.current;
		if (!view) return;
		const current = view.state.doc.toString();
		if (current !== value) {
			view.dispatch({
				changes: { from: 0, to: current.length, insert: value },
			});
		}
	}, [value]);

	if (isJsdomFallback) {
		return (
			<textarea
				aria-label="文件内容"
				readOnly={readOnly}
				className="min-h-80 w-full flex-1 resize-none bg-transparent p-4 font-mono text-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
				value={value}
				onChange={(event) => onChange?.(event.target.value)}
				onKeyDown={(event) => {
					if ((event.ctrlKey || event.metaKey) && event.key === "s") {
						event.preventDefault();
						if (!readOnly) onSave?.();
					}
				}}
				spellCheck={false}
			/>
		);
	}

	return (
		<div
			ref={hostRef}
			className="min-h-80 w-full flex-1 overflow-hidden"
		/>
	);
}
