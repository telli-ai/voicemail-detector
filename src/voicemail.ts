import { Static, Type } from "@sinclair/typebox";
import { TypeCompiler } from "@sinclair/typebox/compiler";
import { askAI } from "./openai";
import { getDeepgram, getGoogleGenerativeAI } from "./services";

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

export const LanguageSchema = Type.Union([
  Type.Literal("de"),
  Type.Literal("en"),
  Type.Literal("pl"),
]);

export type Language = Static<typeof LanguageSchema>;

const LANGUAGE_HINTS: Record<
  Language,
  { name: string; voicemail: string[]; human: string[] }
> = {
  en: {
    name: "English",
    voicemail: [
      "You have reached [name]",
      "Please leave a message at the beep",
      "Welcome to voicemail",
      "The person you're calling",
      "can't take your call",
      "Hello, this is [name] at [phone number]",
      "Vodafone",
    ],
    human: ["Hello?", "Yes, hello", "Speaking", "[surname] speaking"],
  },
  de: {
    name: "German",
    voicemail: [
      "Der Teilnehmer ist zur Zeit nicht erreichbar",
      "Sprechen Sie nach dem Signalton",
      "Hinterlassen Sie eine Nachricht",
      "Mailbox",
      "Vodafone",
    ],
    human: ["Hallo?", "Ja, hallo", "Ja bitte?", "[Nachname]?"],
  },
  pl: {
    name: "Polish",
    voicemail: [
      "Abonent jest czasowo niedostępny",
      "Abonent ma wyłączony telefon",
      "Zostaw wiadomość po sygnale",
      "Nagraj wiadomość",
      "Poczta głosowa",
      "Witamy w poczcie głosowej",
      "Przekierowanie do poczty głosowej",
    ],
    human: ["Tak, słucham", "Słucham", "Halo", "Halo?", "Tak?"],
  },
};

function languageGuidance(language: Language) {
  const hints = LANGUAGE_HINTS[language];

  return `
  The call is expected to be in ${hints.name}.

  Typical ${hints.name} voicemail greetings contain phrases like:
${hints.voicemail.map((phrase) => `  - "${phrase}"`).join("\n")}

  Typical ways a live ${hints.name}-speaking person answers the phone:
${hints.human.map((phrase) => `  - "${phrase}"`).join("\n")}

  A short utterance that simply answers the call - a greeting, the person's own
  name, or a phrase meaning "yes" or "I'm listening" - is a live human, never a
  voicemail. Prerecorded greetings are longer and explicitly invite the caller to
  leave a message or state that the person is unavailable.

  Never answer {"type": "voicemail"} merely because the speech is in an
  unexpected language, is hard to make out, or is too short to interpret. In
  those cases answer {"type": "unknown"}.`;
}

export async function determineIfVoicemailGemini({
  buffer,
  language,
}: {
  buffer: Buffer;
  language: Language;
}): Promise<{
  isVoicemail: boolean;
  timings: { transcription: number; inference: number };
}> {
  const genAI = getGoogleGenerativeAI();

  const base64AudioFile = buffer.toString("base64");

  const prompt = `
  You are an expert in voicemail detection. You will receive a short audio recording capturing the very start of a phone call. Your task is to determine whether the audio is a prerecorded voicemail message or a live human answer.

${languageGuidance(language)}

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

  const inferenceStart = Date.now();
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
  const inferenceTime = Date.now() - inferenceStart;

  const result = JSON.parse(response);

  if (!validateVoicemailResult.Check(result)) {
    throw new Error("Incorrect structured output: " + response);
  }

  const isVoicemail = result.type === "voicemail";
  return {
    isVoicemail,
    timings: { inference: inferenceTime, transcription: 0 },
  };
}

export async function determineIfVoicemailDeepgram({
  buffer,
  language,
}: {
  buffer: Buffer;
  language: Language;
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
  const inferenceResult = await inferVoicmail({ transcript, language });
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
  language,
}: {
  transcript: string;
  language: Language;
}): Promise<VoicemailResult> {
  const systemPrompt = `
  You are an expert in voicemail detection. You will receive a short transcript of a audio recording capturing the very start of a phone call. Your task is to determine whether the audio is a prerecorded voicemail message or a live human answer.

${languageGuidance(language)}

  Guidelines:
  - Default to {"type": "unknown"}
  - If the transcript is clearly a voicemail greeting including spoken language, respond with {"type": "voicemail"}
  - If the transcript is clearly a human answering the call, respond with {"type": "human"}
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
