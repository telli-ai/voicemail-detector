import assert from "node:assert";
import test from "node:test";
import {
  determineIfVoicemailDeepgram,
  determineIfVoicemailGemini,
  LanguageSchema,
} from "./voicemail";
import { basename, join } from "node:path";
import fs from "node:fs";
import { DeepgramApiError, DeepgramUnknownError } from "@deepgram/sdk";
import { GoogleGenerativeAIFetchError } from "@google/generative-ai";
import { Value } from "@sinclair/typebox/value";
import { Type } from "@sinclair/typebox";
import { croak } from "./util";

const MAX = Infinity;
const LANGUAGE = Value.Parse(LanguageSchema, process.env["LANGUAGE"] ?? "de");

async function batch(jobs: (() => Promise<void>)[], concurrency: number) {
  for (let i = 0; i < jobs.length; ) {
    console.log(".");
    await Promise.all(jobs.slice(i, i + concurrency).map((f) => f()));
    i += concurrency;
  }
}

const StrategySchema = Type.Union(
  [Type.Literal("deepgram"), Type.Literal("gemini")],
  { description: "Should be a valid strategy" },
);

test("voicemail check", async function () {
  const strategy = Value.Parse(StrategySchema, process.env["STRATEGY"]);

  let determine: typeof determineIfVoicemailGemini;

  if (strategy === "gemini") {
    determine = determineIfVoicemailGemini;
  } else if (strategy === "deepgram") {
    determine = determineIfVoicemailDeepgram;
  } else {
    throw new Error("shouldn't get here");
  }

  let transcription_ms: number[] = [];
  let inference_ms: number[] = [];
  let total_ms: number[] = [];

  async function check({
    filename,
  }: {
    filename: string;
  }): Promise<{ isVoicemail: boolean }> {
    const buffer = fs.readFileSync(filename);
    const maxRetries = 5;
    const baseDelay = 2000; // 2 seconds

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        const result = await determine({
          buffer,
          language: LANGUAGE,
        });
        transcription_ms.push(result.timings.transcription);
        inference_ms.push(result.timings.inference);
        total_ms.push(result.timings.transcription + result.timings.inference);
        return result;
      } catch (err) {
        if (
          !(
            (err instanceof DeepgramApiError && err.status === 429) ||
            err instanceof DeepgramUnknownError ||
            err instanceof GoogleGenerativeAIFetchError ||
            (err instanceof TypeError && err.message.includes("fetch failed"))
          )
        )
          throw err;

        console.warn(String(err));

        if (attempt === maxRetries - 1) throw err;

        // Calculate delay with exponential backoff and jitter
        const jitter = Math.random() * 1000; // Random value between 0-1000ms
        const delay = baseDelay * Math.pow(2, attempt) + jitter;

        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }

    throw new Error("Failed after max retries");
  }

  fs.rmSync(join(__dirname, "..", "tmp", "failures"), {
    recursive: true,
    force: true,
  });
  const humanSamples = fs.readdirSync(
    join(__dirname, "..", "tmp", "samples", "human"),
  );
  const machineSamples = fs.readdirSync(
    join(__dirname, "..", "tmp", "samples", "machine"),
  );

  const true_human: string[] = [];
  const true_machine: string[] = [];
  const false_human: string[] = [];
  const false_machine: string[] = [];

  const jobs: (() => Promise<void>)[] = [];
  for (const sample of humanSamples.slice(0, MAX)) {
    async function run(filename: string, expected: boolean) {
      try {
        const { isVoicemail } = await check({
          filename,
        });
        if (isVoicemail) false_machine.push(filename);
        else true_human.push(filename);
      } catch (e) {
        console.error(filename, e);
        throw e;
      }
    }
    jobs.push(() =>
      run(join(__dirname, "..", "tmp", "samples", "human", sample), false),
    );
  }
  for (const sample of machineSamples.slice(0, MAX)) {
    async function run(filename: string, expected: boolean) {
      try {
        const { isVoicemail } = await check({
          filename,
        });
        if (isVoicemail) true_machine.push(filename);
        else false_human.push(filename);
      } catch (e) {
        console.error(filename, e);
        throw e;
      }
    }
    jobs.push(() =>
      run(join(__dirname, "..", "tmp", "samples", "machine", sample), true),
    );
  }
  await batch(jobs, 100);

  console.log(
    `HUMAN SAMPLES:
    true_human=${true_human.length} of ${Math.min(humanSamples.length, MAX)}
    false_machine=${false_machine.length} of ${Math.min(
      humanSamples.length,
      MAX,
    )} (${formatPercentage(false_machine.length / Math.min(humanSamples.length, MAX))}%)

MACHINE SAMPLES:
    true_machine=${true_machine.length} of ${Math.min(
      machineSamples.length,
      MAX,
    )}
    false_human=${false_human.length} of ${Math.min(
      machineSamples.length,
      MAX,
    )} (${formatPercentage(false_human.length / Math.min(machineSamples.length, MAX))}%)

  `,
  );

  const score = false_machine.length / Math.min(humanSamples.length, MAX);
  const THRESHOLD = 0.02;
  fs.mkdirSync(join(__dirname, "..", "tmp", "failures", "false_machine"), {
    recursive: true,
  });
  for (const filename of false_machine) {
    fs.copyFileSync(
      filename,
      join(
        __dirname,
        "..",
        "tmp",
        "failures",
        "false_machine",
        basename(filename),
      ),
    );
  }

  fs.mkdirSync(join(__dirname, "..", "tmp", "failures", "false_human"), {
    recursive: true,
  });
  for (const filename of false_human) {
    fs.copyFileSync(
      filename,
      join(
        __dirname,
        "..",
        "tmp",
        "failures",
        "false_human",
        basename(filename),
      ),
    );
  }

  console.log("transcription P50:", percentile(transcription_ms, 0.5));
  console.log("transcription P95:", percentile(transcription_ms, 0.95));
  console.log("transcription P99:", percentile(transcription_ms, 0.99));

  console.log("inference P50:", percentile(inference_ms, 0.5));
  console.log("inference P95:", percentile(inference_ms, 0.95));
  console.log("inference P99:", percentile(inference_ms, 0.99));

  console.log("total P50:", percentile(total_ms, 0.5));
  console.log("total P95:", percentile(total_ms, 0.95));
  console.log("total P99:", percentile(total_ms, 0.99));
  assert.ok(score <= 0.02, `didn't meet requirement: ${score} < ${THRESHOLD}`);
});

function formatPercentage(value: number) {
  return (value * 100).toFixed(2);
}

function percentile(arr: number[], percentile: number) {
  if (arr.length === 0) return null;

  const sortedArr = [...arr].sort((a, b) => a - b);
  const index = Math.floor(percentile * sortedArr.length);
  return sortedArr[Math.min(index, sortedArr.length - 1)];
}
