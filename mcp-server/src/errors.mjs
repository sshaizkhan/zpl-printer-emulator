export const CONTRACT = 1; // the version of docs/mcp-contracts.md

const MAX_MESSAGE = 500; // characters. It must never repeat the whole ZPL

/** Why a call has no answer. code is one of docs/mcp-contracts.md. The agent reads the message. */
export class ToolError extends Error {
  constructor(code, message) {
    super(message.length > MAX_MESSAGE ? `${message.slice(0, MAX_MESSAGE)}...` : message);
    this.code = code;
  }
}

/** The result of a call that has failed. */
export function toErrorResult({ code, message }) {
  const structuredContent = { contract: CONTRACT, error: { code, message } };
  return { isError: true, structuredContent, content: [{ type: 'text', text: `${code}: ${message}` }] };
}
