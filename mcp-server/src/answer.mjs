/** What a tool returns, as the client gets it. */
import { CONTRACT } from './errors.mjs';
import { checkLimit } from './limits.mjs';

function toResult({ result, text, png }) {
  const content = [{ type: 'text', text }];
  if (png) content.push({ type: 'image', data: Buffer.from(png).toString('base64'), mimeType: 'image/png' });
  return { structuredContent: { contract: CONTRACT, ...result }, content };
}

const countBytes = (answer) => Buffer.byteLength(JSON.stringify(answer));

/** Whether what a tool returns is within the limit, for a tool that can leave something out. */
export const fits = (limits, returned) => countBytes(toResult(returned)) <= limits.responseBytes;

/** Throws if it is larger than the limit allows. */
export function toAnswer(limits, returned) {
  const answer = toResult(returned);
  checkLimit(limits, 'responseBytes', countBytes(answer), 'The response has', 'bytes');
  return answer;
}

/** Runs a tool. What it saves is only saved once its answer is within the limit, because an error means that nothing has changed. */
export async function runTool(tool, args, context, limits) {
  const { save, ...returned } = await tool.run(args, context);
  const answer = toAnswer(limits, returned);
  save?.();
  return answer;
}
