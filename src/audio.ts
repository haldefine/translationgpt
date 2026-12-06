import fs from "node:fs";
import path from "node:path";
import { Buffer } from "node:buffer";
import OpenAI from "openai";

const openai = new OpenAI({
  apiKey: "",
});
const speechFile = path.resolve("./speech.mp3");

const mp3 = await openai.audio.speech.create({
  model: "gpt-4o-mini-tts",
  voice: "nova",
  input: "der Wagen",
  // speed: 0.8,
});

const buffer = Buffer.from(await mp3.arrayBuffer());
await fs.promises.writeFile(speechFile, buffer);

