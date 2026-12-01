/**
 * 纯标准库增量 SSE（Server-Sent Events）解码器。
 *
 * 兼容 LF 与 CRLF 换行、跨 chunk 拆分以及多行 `data:` 字段拼接；
 * 供远程 Streamable HTTP 与 Legacy SSE 上游客户端共用。
 */

export interface SseEvent {
	event: string;
	data: string;
	id?: string;
}

/** 从 ReadableStream<Uint8Array> 逐事件异步产出的 SSE 解析器。 */
export async function* parseSseStream(
	stream: ReadableStream<Uint8Array>,
	signal?: AbortSignal,
): AsyncGenerator<SseEvent> {
	const reader = stream.getReader();
	const decoder = new TextDecoder("utf-8");
	let buffer = "";
	let eventType = "message";
	let dataLines: string[] = [];
	let eventId: string | undefined;

	const flushEvent = (): SseEvent | null => {
		if (dataLines.length === 0) {
			eventType = "message";
			eventId = undefined;
			return null;
		}
		const out: SseEvent = {
			event: eventType || "message",
			data: dataLines.join("\n"),
			...(eventId !== undefined ? { id: eventId } : {}),
		};
		eventType = "message";
		dataLines = [];
		eventId = undefined;
		return out;
	};

	const processLine = (rawLine: string): SseEvent | null => {
		const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
		if (line === "") {
			return flushEvent();
		}
		if (line.startsWith(":")) {
			return null;
		}
		const colonIdx = line.indexOf(":");
		const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
		let value = colonIdx === -1 ? "" : line.slice(colonIdx + 1);
		if (value.startsWith(" ")) value = value.slice(1);

		if (field === "event") {
			eventType = value;
		} else if (field === "data") {
			dataLines.push(value);
		} else if (field === "id") {
			if (!value.includes("\0")) eventId = value;
		}
		return null;
	};

	try {
		for (;;) {
			if (signal?.aborted) break;
			const { value, done } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			for (;;) {
				const nl = buffer.indexOf("\n");
				if (nl === -1) break;
				const line = buffer.slice(0, nl);
				buffer = buffer.slice(nl + 1);
				const evt = processLine(line);
				if (evt) yield evt;
			}
		}
		buffer += decoder.decode();
		if (buffer.length > 0) {
			const lines = buffer.split("\n");
			for (const line of lines) {
				const evt = processLine(line);
				if (evt) yield evt;
			}
		}
		const trailing = flushEvent();
		if (trailing) yield trailing;
	} finally {
		reader.releaseLock();
	}
}
