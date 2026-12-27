export interface SseEvent {
  event: string;
  data: string;
  id?: string;
}

export class SseParser {
  private buffer = "";
  private eventName = "message";
  private dataLines: string[] = [];
  private eventId: string | undefined;

  push(chunk: string): SseEvent[] {
    this.buffer += chunk;
    const events: SseEvent[] = [];
    while (true) {
      const match = this.buffer.match(/\r\n|\n|\r/);
      if (!match || match.index === undefined) break;
      const line = this.buffer.slice(0, match.index);
      this.buffer = this.buffer.slice(match.index + match[0].length);
      const emitted = this.consumeLine(line);
      if (emitted) events.push(emitted);
    }
    return events;
  }

  flush(): SseEvent[] {
    const events: SseEvent[] = [];
    if (this.buffer) {
      const emitted = this.consumeLine(this.buffer);
      this.buffer = "";
      if (emitted) events.push(emitted);
    }
    const tail = this.dispatch();
    if (tail) events.push(tail);
    return events;
  }

  private consumeLine(line: string): SseEvent | undefined {
    if (line === "") return this.dispatch();
    if (line.startsWith(":")) return undefined;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") this.eventName = value || "message";
    else if (field === "data") this.dataLines.push(value);
    else if (field === "id") this.eventId = value;
    return undefined;
  }

  private dispatch(): SseEvent | undefined {
    if (this.dataLines.length === 0) {
      this.eventName = "message";
      this.eventId = undefined;
      return undefined;
    }
    const event: SseEvent = {
      event: this.eventName || "message",
      data: this.dataLines.join("\n"),
      id: this.eventId,
    };
    this.eventName = "message";
    this.dataLines = [];
    this.eventId = undefined;
    return event;
  }
}

export async function* iterateSse(
  stream: ReadableStream<Uint8Array> | null,
  signal?: AbortSignal,
): AsyncGenerator<SseEvent> {
  if (!stream) return;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  try {
    while (true) {
      if (signal?.aborted) break;
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      for (const event of parser.push(chunk)) yield event;
    }
    const rest = decoder.decode();
    if (rest) {
      for (const event of parser.push(rest)) yield event;
    }
    for (const event of parser.flush()) yield event;
  } finally {
    reader.releaseLock();
  }
}
