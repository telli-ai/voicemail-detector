import { GoogleGenerativeAI } from "@google/generative-ai";
import { croak } from "./util";
import {
  createClient as createDeepgramClient,
  DeepgramClient,
} from "@deepgram/sdk";
import { OpenAI } from "openai";

class GoogleGenerativeAISingleton {
  static googleGenerativeAI: GoogleGenerativeAI;

  static getSingleton(): GoogleGenerativeAI {
    if (this.googleGenerativeAI === undefined) {
      this.googleGenerativeAI = new GoogleGenerativeAI(
        process.env["GOOGLE_GENERATIVE_AI_API_KEY"] ??
          croak("Need GOOGLE_GENERATIVE_AI_API_KEY"),
      );
    }
    return this.googleGenerativeAI;
  }
}

export const getGoogleGenerativeAI = () =>
  GoogleGenerativeAISingleton.getSingleton();

class DeepgramSingleton {
  static deepgramClient: DeepgramClient;

  static getSingleton(): DeepgramClient {
    if (this.deepgramClient === undefined) {
      this.deepgramClient = createDeepgramClient(
        process.env["DEEPGRAM_API_KEY"] ?? croak("Need DEEPGRAM_API_KEY"),
      );
    }
    return this.deepgramClient;
  }
}

export const getDeepgram = () => DeepgramSingleton.getSingleton();

class OpenAISingleton {
  static openai: OpenAI;

  static getSingleton(): OpenAI {
    if (this.openai === undefined) {
      this.openai = new OpenAI({
        apiKey: process.env["OPENAI_API_KEY"] ?? croak("Need OPENAI_API_KEY"),
      });
    }
    return this.openai;
  }
}

export const getOpenAI = () => OpenAISingleton.getSingleton();
