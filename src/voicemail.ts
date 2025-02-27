import { SchemaType } from "@google/generative-ai";
import { getDeepgram, getGoogleGenerativeAI } from "./services";
import { Static, Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { TypeCompiler } from "@sinclair/typebox/compiler";
import { say, shout } from "./utils";

import { safeParse } from "./calls";
import {
  InferSalutationResult,
  InferSalutationResultSchema,
  validateInferSalutationResult,
} from "./definitions";
import { askAI } from "./openai";
import { PromptReader } from "./prompt-reader";
import { DeepgramApiError, DeepgramUnknownError } from "@deepgram/sdk";
import { AgentLanguage } from "./agents";

const VoicemailResultSchema = Type.Object(
  {
    type: Type.Union([
      Type.Literal("human"),
      Type.Literal("voicemail"),
      Type.Literal("unknown"),
    ]),
  },
  { additionalProperties: false },
);

type VoicemailResult = Static<typeof VoicemailResultSchema>;

const validateVoicemailResult = TypeCompiler.Compile(VoicemailResultSchema);

export async function determineIfVoicemail(buffer: Buffer): Promise<boolean> {
  const genAI = getGoogleGenerativeAI();

  const base64AudioFile = buffer.toString("base64");

  const prompt = `
  You are an expert in voicemail detection. You will receive a short audio recording capturing the very start of a phone call. Your task is to determine whether the audio is a prerecorded voicemail message or a live human answer.

  The audio may be in different languages.

  Usual voicemail greetings are:
  - "You have reached [name]. Please leave a message at the beep."
  - "Welcome to voicemail. Please leave a message at the beep."
  
  Guidelines:
  - Analyze vocal characteristics, background sounds, and speech patterns.
  - Default to {"type": "unknown"}
  - If you only hear a ring tone, respond with {"type": "unknown"}.
  - If there's no spoken language, respond with {"type": "unknown"}.
  - If the audio is clearly a voicemail greeting including spoken language, respond with {"type": "voicemail"}
  - If the audio is clearly a human answering the call, respond with {"type": "human"}
  - It's much worse to incorrectly classify a recording as {"type": "voicemail"}. It's better to incorrectly classify a recording as {"type": "unknown"}". So when there's any doubt, respond with {"type": "unknown"}.

Follow JSON schema:

${JSON.stringify(VoicemailResultSchema)}
  `;

  const model = genAI.getGenerativeModel({
    model: "gemini-2.0-flash",
    generationConfig: {
      responseMimeType: "application/json",
    },
  });

  const response = (
    await model.generateContent([
      {
        inlineData: {
          mimeType: "audio/mp3",
          data: base64AudioFile,
        },
      },
      {
        text: prompt,
      },
    ])
  ).response.text();

  const result = JSON.parse(response);

  if (!validateVoicemailResult.Check(result)) {
    throw new Error("Incorrect structured output: " + response);
  }

  return result.type === "voicemail";
}

export async function determineIfVoicemailDeepgram({
  buffer,
  language,
}: {
  buffer: Buffer;
  language: AgentLanguage;
}): Promise<{
  isVoicemail: boolean;
  timings: { transcription: number; inference: number };
}> {
  const transcriptionStart = Date.now();
  const { result, error } =
    await getDeepgram().listen.prerecorded.transcribeFile(buffer, {
      model: "nova-2",
      language,
    });
  const transcriptionTime = Date.now() - transcriptionStart;
  if (error) throw error;

  const transcript = result.results.channels[0].alternatives[0].transcript;

  const inferenceStart = Date.now();
  const inferenceResult = await inferVoicmail({ transcript });
  const inferenceTime = Date.now() - inferenceStart;

  return {
    isVoicemail: inferenceResult.type === "voicemail",
    timings: {
      transcription: transcriptionTime,
      inference: inferenceTime,
    },
  };
}

async function inferVoicmail({
  transcript,
}: {
  transcript: string;
}): Promise<VoicemailResult> {
  const systemPrompt = `
  You are an expert in voicemail detection. You will receive a short transcript of a audio recording capturing the very start of a phone call. Your task is to determine whether the audio is a prerecorded voicemail message or a live human answer.

  Guidelines:
  - Default to {"type": "unknown"}
  - If the transcript is clearly a voicemail greeting including spoken language, respond with {"type": "voicemail"}
  - If the transcript is clearly a human answering the call, respond with {"type": "human"}
  - Some phrases are clear signs that this is a voicemail greeting: "Vodafone", "voicemail", "The person you're calling", "Hello, this is NAME at PHONE NUMBER", "can't take your"
  - If the transcript is only a series of digits, then that's a clear sign that it's a voicemail greeting.
  - It's much worse to incorrectly classify a recording as {"type": "voicemail"}. It's better to incorrectly classify a recording as {"type": "unknown"}". So when there's any doubt, respond with {"type": "unknown"}.
`;
  const resultRaw = await askAI({
    systemPrompt,
    argument: transcript,
    responseFormat: {
      type: "json_schema",
      json_schema: {
        name: "inferVoicemail",
        schema: VoicemailResultSchema,
        strict: true,
      },
    },
  });

  const result = JSON.parse(resultRaw);

  if (!validateVoicemailResult.Check(result)) {
    throw new Error(`Invalid voicemail result: ${JSON.stringify(result)}`);
  }

  return result;
}
