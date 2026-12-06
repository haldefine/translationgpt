import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { z } from "zod";
import { Buffer } from "node:buffer";
import process from "node:process";
import { withRateLimit } from "./rate-limiter.ts";

const imagesModel = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

const textModel = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

type FilterWordDetails = { fromLang: string };
type CorrectWordDetails = { fromLang: string };
type AskGPTDetails = FilterWordDetails | CorrectWordDetails;

export const models = {
  // lite: { name: "claude-haiku-4-5-20251001", credits: 5 },
  lite: { name: "claude-sonnet-5-5", thinking: false, credits: 5 },
  hard: { name: "claude-sonnet-5-5", thinking: true, credits: 10 },
  images: { name: "gpt-image-2.6-flare", credits: 20 },
} as const;

function stripJsonFences(text: string): string {
  return text
    .replace(/^```(?:json)?\s*\n?/, "")
    .replace(/\n?```\s*$/, "")
    .trim();
}

async function withRetry<T>(
  operation: () => Promise<T>,
  retries = 3,
): Promise<T> {
  for (let i = 0; i < retries; i++) {
    try {
      return await operation();
    } catch (error) {
      const isLastAttempt = i === retries - 1;
      if (isLastAttempt) throw error;

      const err = error as {
        status?: number;
        response?: { status?: number };
        message?: string;
      };
      const is500 =
        err?.status === 500 ||
        err?.response?.status === 500 ||
        err?.message?.includes("500") ||
        err?.message?.includes("Internal Server Error");

      if (is500) {
        console.log(`Retrying AI call (attempt ${i + 1}/${retries})...`);
        await new Promise((resolve) => setTimeout(resolve, 500 * (i + 1)));
        continue;
      }
      throw error;
    }
  }
  throw new Error("Unreachable");
}

async function callTextModel(
  model: { name: string; thinking?: boolean },
  systemPrompt: string,
  userMessage: string,
): Promise<string> {
  const response = await textModel.beta.messages.create({
    model: model.name,
    max_tokens: model.thinking ? 16000 : 2048,
    system: systemPrompt,
    messages: [{ role: "user", content: userMessage }],
    // Sonnet 5.5 rejects {type: "disabled"}; "between_tools" is its no-thinking mode.
    thinking: { type: model.thinking ? "adaptive" : "between_tools" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  } as unknown as Anthropic.Beta.MessageCreateParamsNonStreaming);
  if (response.stop_reason === "refusal") throw new Error("Model refused the request");
  const block = response.content.find((b) => b.type === "text");
  if (!block || block.type !== "text") throw new Error("No text response");
  return block.text;
}

async function internalAskGPT(
  action: "correct" | "explain" | "filter_word" | "correct_word",
  content: string,
  details?: AskGPTDetails,
): Promise<unknown> {
  return await withRetry(async () => {
    try {
      let query: string;
      let model;
      let question: string;
      let zodSchema: z.ZodTypeAny | undefined;

      if (action === "filter_word") {
        const filterDetails = details as FilterWordDetails;
        query = `# Make a decision should I learn this word using anki.
        ## Skip this word in case:
        - It consists of other words, for example: fünfundsechzig, Schreibtisch, Selbsthilfegruppe.
        - Word is not in ${filterDetails.fromLang} language.
        - Word is a name, for example: Emma, Sam.
        - Impossible to recognize what this word means in ${filterDetails.fromLang}.

        # Response Format
        Respond with a JSON object only, no markdown fences:
        {
        "reason": "[reason for skipping the word]",
        "skip_word": true | false
        }`;
        model = models.lite;
        zodSchema = z.object({
          reason: z.string(),
          skip_word: z.boolean(),
        });
        question = `Word: "${content}"`;
      } else if (action === "correct_word") {
        const correctDetails = details as CorrectWordDetails;
        query = `Correct the ${correctDetails.fromLang} word.

        # Steps
        1. Correct the word if it not correct ${correctDetails.fromLang} word.
        2. Add an article if it's a noun.
        3. Convert the word to its base or dictionary form.

        # Output Format
        Respond with a JSON object only, no markdown fences:
        {
        "corrected_word": "[corrected word]"
        }`;
        model = models.lite;
        zodSchema = z.object({
          corrected_word: z.string(),
        });
        question = `Word: "${content}"`;
      } else if (action === "correct") {
        query =
          'Review the following text for mistakes. If none, reply "Ошибок нет". Otherwise, provide the corrected version and briefly explain each mistake in Russian. Also suggest optional improvements to make the text sound more natural. Do not use any formatting in your response.';
        model = models.hard;
        question = content;
      } else if (action === "explain") {
        query = `Explain in Russian the hardest parts of the sentence for a language learner: grammar, idioms, phraseological units, fixed constructions. Skip anything obvious. Do not use any formatting in your response.`;
        model = models.hard;
        question = content;
      } else {
        throw new Error(`Invalid action: ${action}`);
      }

      const responseContent = await callTextModel(model, query, question);
      if (zodSchema)
        return zodSchema.parse(JSON.parse(stripJsonFences(responseContent)));
      return responseContent;
    } catch (e) {
      console.log(e);
      throw e;
    }
  });
}

export default async function askGPT(
  userId: number,
  action: "correct" | "explain" | "filter_word" | "correct_word",
  content: string,
  details?: AskGPTDetails,
): Promise<unknown> {
  const model =
    action === "correct" || action === "explain" ? models.hard : models.lite;

  return await withRateLimit(userId, model.credits, async () => {
    return await internalAskGPT(action, content, details);
  });
}

async function getAnkiCard(word: string, fromLang: string, toLang: string) {
  return await withRetry(async () => {
    const schema = z.object({
      corrected_word: z.string(),
      word_translation: z.string(),
      examples: z.string(),
      examples_translation: z.string(),
      language_level: z.string(),
      plural: z.string(),
      verb_forms: z.string(),
    });

    const systemPrompt = `Your goal is to create the best learning card for this word.
# Steps:
1. "corrected_word": Correct the word if it is not a correct ${fromLang} word, convert the word to its dictionary form, and add an article if needed.
2. "word_translation": Translate the ${fromLang} word to ${toLang}. If the word has multiple meanings, provide a translation for each distinct meaning.
3. "examples": Provide ${fromLang} example sentences for the word usage. Separate examples with new line.
4. "examples_translation": Translate the examples into ${toLang}. Separate examples with new line.
5. "language_level": Evaluate the language level of this word depending on how often it occurs (A1-C2)
6. "plural": If the word is a noun that has a plural form, give the plural form (with article if the language uses articles). Otherwise an empty string.
7. "verb_forms": If the word is an irregular, strong, separable or otherwise hard verb, give its key forms (for German: 3rd person singular present, Präteritum, Perfekt with auxiliary; for English: past simple, past participle). Otherwise an empty string.
# Output Format
Respond with a JSON object only, no markdown fences:
{
"corrected_word": string,
"word_translation": string,
"examples": string,
"examples_translation": string,
"language_level": string,
"plural": string,
"verb_forms": string
}`;

    const responseContent = await callTextModel(
      models.lite,
      systemPrompt,
      `Word: ${word}`,
    );
    console.log(responseContent);
    return schema.parse(JSON.parse(stripJsonFences(responseContent)));
  });
}

export async function generateImage(
  userId: number,
  word: string,
  example: string,
) {
  return await withRateLimit(userId, models.images.credits, async () => {
    return await withRetry(async () => {
      const response = await imagesModel.images.generate({
        prompt: `Draw an image that will be used on an Anki card to learn this word. Do not draw this word in the image, but only its association.
        Word: ${word}
        Usage example: ${example}`,
        size: "1024x1024",
        model: models.images.name,
        quality: "low",
      });
      return Buffer.from(response.data?.[0].b64_json!, "base64");
    });
  });
}

export async function processWord(
  userId: number,
  lemma: string,
  fromLang: string,
  force?: boolean,
) {
  return await withRateLimit(userId, models.lite.credits, async () => {
    if (!force) {
      const skipResp = (await internalAskGPT("filter_word", lemma, {
        fromLang,
      })) as {
        skip_word: boolean;
        reason?: string;
      };
      if (skipResp.skip_word) return "Word is skipped";
    }
    return await getAnkiCard(lemma, fromLang, "Russian");
  });
}
