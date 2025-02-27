import { GoogleGenerativeAI } from "@google/generative-ai";
import { croak } from "./util";
import {
  createClient as createDeepgramClient,
  DeepgramClient,
} from "@deepgram/sdk";

class GoogleGenerativeAISingleton {
  static googleGenerativeAI: GoogleGenerativeAI;

  static getSingleton(): GoogleGenerativeAI {
    if (this.googleGenerativeAI === undefined) {
      this.googleGenerativeAI = new GoogleGenerativeAI(
        process.env["GOOGLE_GENERATIVE_AI_API_KEY"] ?? croak(),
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
        process.env["DEEPGRAM_API_KEY"] ?? croak(),
      );
    }
    return this.deepgramClient;
  }
}

export const getDeepgram = () => DeepgramSingleton.getSingleton();
