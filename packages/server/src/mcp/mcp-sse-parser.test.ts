import { describe, expect, it } from "vitest";
import { parseSseStream } from "./mcp-sse-parser.js";

function streamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
	const encoder = new TextEncoder();
	return new ReadableStream({
		start(controller) {
			for (const chunk of chunks) {
				controller.enqueue(encoder.encode(chunk));
			}
			controller.close();
		},
	});
}

describe("parseSseStream", () => {
	it("decodes chunk-split events, multi-line data, and CRLF", async () => {
		const stream = streamFromChunks([
			": keep-alive\r\n\r\n",
			"event: endpoint\r\n",
			"data: /messages?sid=1\r\n\r\n",
			"id: 42\n",
			'data: {"jsonrpc":"2.0",',
			'"id":1}\n\n',
			"data: line1\n",
			"data: line2\n\n",
		]);

		const events = [];
		for await (const evt of parseSseStream(stream)) {
			events.push(evt);
		}

		expect(events).toEqual([
			{ event: "endpoint", data: "/messages?sid=1" },
			{ event: "message", id: "42", data: '{"jsonrpc":"2.0","id":1}' },
			{ event: "message", data: "line1\nline2" },
		]);
	});
});
