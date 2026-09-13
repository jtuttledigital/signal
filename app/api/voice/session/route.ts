import { createOpenAISessionHandlers } from "@/lib/voice/openai-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function handlers() {
  return createOpenAISessionHandlers({ environment: process.env, fetch });
}

export function GET(request: Request): Response {
  return handlers().GET(request);
}

export function POST(request: Request): Promise<Response> {
  return handlers().POST(request);
}
