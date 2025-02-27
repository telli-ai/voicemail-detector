import {
  ResponseFormatJSONObject,
  ResponseFormatJSONSchema,
  ResponseFormatText,
} from "openai/resources/shared";

import { getOpenAI } from "./services";

export async function askAI({
  systemPrompt,
  argument,
  responseFormat = { type: "text" },
  openAiModel = "gpt-4o",
}: {
  systemPrompt: string;
  argument: string;
  responseFormat?:
    | ResponseFormatText
    | ResponseFormatJSONObject
    | ResponseFormatJSONSchema;
  openAiModel?: "gpt-4o" | "o3-mini";
}) {
  const openai = getOpenAI();
  const traceId = crypto.randomUUID();

  const chatCompletion = await openai.chat.completions.create({
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: argument },
    ],
    model: openAiModel,
    response_format: responseFormat,
  });

  const messageContent = chatCompletion.choices?.[0]?.message?.content?.trim();
  if (!messageContent) {
    throw new Error(
      `Failed to get a valid response from OpenAI. Trace ID: ${traceId}`,
    );
  }
  return messageContent;
}
