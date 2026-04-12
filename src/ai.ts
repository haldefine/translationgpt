import OpenAI from "openai";
import { z } from "zod";
import { Buffer } from "node:buffer";
import { zodResponseFormat } from "openai/helpers/zod";
import process from "node:process";
import { withRateLimit } from "./rate-limiter.ts";

const imagesModel = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});
// const textModel = new OpenAI({
//   apiKey: process.env.NOVITA_API_KEY,
//   baseURL: "https://api.novita.ai/openai",
// });

const textModel = new OpenAI({
  apiKey: process.env.DEEPSEEK_API_KEY,
  baseURL: "https://api.deepseek.com",
});

type TranslateDetails = { from: string; to: string } | { lang: string };
type FilterWordDetails = { fromLang: string };
type CorrectWordDetails = { fromLang: string };

type AskGPTDetails = TranslateDetails | FilterWordDetails | CorrectWordDetails;

export const models = {
  lite: { name: "deepseek-chat", reasoning: "low", credits: 5 },
  // lite: { name: "zai-org/glm-4.7", reasoning: "high", credits: 5 },
  // lite: { name: "minimax/minimax-m2.1", reasoning: "low", credits: 5 },
  // lite: { name: "deepseek/deepseek-v3.2", reasoning: "low", credits: 5 },
  hard: { name: "deepseek-reasoner", reasoning: "high", credits: 10 },
  images: { name: "gpt-image-1", credits: 20 },
} as const;

async function withRetry<T>(
  operation: () => Promise<T>,
  retries = 3,
): Promise<T> {
  for (let i = 0; i < retries; i++) {
    try {
      return await operation();
    } catch (error: any) {
      const isLastAttempt = i === retries - 1;
      if (isLastAttempt) throw error;

      // Check for 500 error
      const is500 =
        error?.status === 500 ||
        error?.response?.status === 500 ||
        error?.message?.includes("500") ||
        error?.message?.includes("Internal Server Error");

      // Check for specific JSON error
      const isJsonError =
        error?.message?.includes(
          "Unexpected token '`', \"```json { \"... is not valid JSON",
        ) || error?.message?.includes("Unexpected token '`'");

      if (is500 || isJsonError) {
        console.log(`Retrying AI call (attempt ${i + 1}/${retries})...`);
        // wait before retry (exponential backoff)
        const delay = 500 * (i + 1);
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      throw error;
    }
  }
  throw new Error("Unreachable");
}

/**
 * Internal function performing the actual API call without rate limiting
 */
async function internalAskGPT(
  action: "translate" | "correct" | "explain" | "filter_word" | "correct_word",
  content: string,
  details?: AskGPTDetails,
): Promise<any> {
  return await withRetry(async () => {
    try {
      let query;
      let model;
      let question;
      let zodSchema;
      if (action === "translate") {
        if (details && "from" in details && "to" in details) {
          query = `Translate the following text from ${details.from} to ${details.to}. Please respond with the translation only. If the text is a single word, write all meanings of the word.`;
        } else if (details && "lang" in details) {
          query = `Translate the following text to ${details.lang}. Please respond with the translation only. If the text is a single word, write all meanings of the word.`;
        } else {
          query = `Translate the following text. Please respond with the translation only. If the text is a single word, write all meanings of the word.`;
        }
        model = models.lite;
        question = content;
      } else if (action === "filter_word") {
        const filterDetails = details as FilterWordDetails;
        query = `# Make a decision should I learn this word using anki.
        ## Skip this word in case:
        - It consists of other words, for example: fünfundsechzig, Schreibtisch, Selbsthilfegruppe.
        - Word is not in ${filterDetails.fromLang} language.
        - Word is a name, for example: Emma, Sam.
        - Impossible to recognize what this word means in ${filterDetails.fromLang}.
        
        # Response Format
        The response should be formatted as a JSON object with the following structure:
        \`\`\`json
        {
        "reason": "[reason for skipping the word]",
        "skip_word": true | false
        }
        \`\`\``;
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
        3. Convert the word to it's base or dictionary form.
        
        # Output Format
        
        The response should be formatted as a JSON object with the following structure:
        \`\`\`json
        {
        "corrected_word": "[corrected word]",
        }
        \`\`\``;
        model = models.lite;
        zodSchema = z.object({
          corrected_word: z.string(),
        });
        question = `Word: "${content}"`;
      } else if (action === "correct") {
        query =
          'Review the following text for any mistakes. If no mistakes are found, simply state "Ошибок нету". If mistakes are present, provide the corrected sentence in the original language and explain each mistake in Russian. Do not use any formatting in your response.';
        model = models.hard;
        question = content;
      } else if (action === "explain") {
        query = `Explain in Russian the following sentence, and why it is written this way. Explain the grammar of the sentence. Do not use any formatting in your response.`;
        model = models.hard;
        question = content;
      } else {
        throw new Error(`Invalid action: ${action}`);
      }
      const response = await textModel.chat.completions.create({
        model: model.name,
        messages: [
          { role: "system", content: query },
          { role: "user", content: question },
        ],
        ...(zodSchema
          ? {
              response_format: {
                // ...zodResponseFormat(zodSchema, "response"),
                type: "json_object",
              },
            }
          : {}),
      });
      const responseContent = response.choices[0].message.content;
      if (!responseContent) throw new Error("Empty response");
      if (zodSchema) return zodSchema.parse(JSON.parse(responseContent));
      else return responseContent;
    } catch (e) {
      console.log(e);
      throw e;
    }
  });
}

/**
 * Public wrapper that applies rate limiting
 */
export default async function askGPT(
  userId: number,
  action: "translate" | "correct" | "explain" | "filter_word" | "correct_word",
  content: string,
  details?: AskGPTDetails,
): Promise<any> {
  // Determine the cost based on action
  let model;
  if (action === "correct" || action === "explain") {
    model = models.hard;
  } else {
    model = models.lite;
  }

  const result = await withRateLimit(userId, model.credits, async () => {
    const response = await internalAskGPT(action, content, details);
    return response;
  });

  return result;
}

async function getAnkiCard(word: string, fromLang: string, toLang: string) {
  return await withRetry(async () => {
    // # Examples: can be kept shorter or same
    const schema = z.object({
      corrected_word: z.string(),
      word_translation: z.string(),
      examples: z.string(),
      examples_translation: z.string(),
      language_level: z.string(),
    });

    const response = await textModel.chat.completions.create({
      model: models.lite.name,
      reasoning_effort: models.lite.reasoning,
      messages: [
        {
          role: "system",
          content: `Your goal is to create the best learning card for this word.  
# Steps:
1. "corrected_word": Correct the word if it is not a correct ${fromLang} word, convert the word to its dictionary form, and add an article if needed.  
2. "word_translation": Translate the ${fromLang} word to ${toLang}. If the word has multiple meanings, provide a translation for each distinct meaning.  
3. "examples": Provide ${fromLang} example sentences for the word usage. Separate examples with new line. 
4. "examples_translation": Translate the examples into ${toLang}. Separate examples with new line. 
5. "language_level": Evaluate the language level of this word depending on how often it occurs (A1-C2) 
# Output Format
The response should be formatted as a JSON object with the following structure:
{
"corrected_word": string,
"word_translation": string,
"examples": string,
"examples_translation": string,
"language_level": string
}
`,
        },
        { role: "user", content: `Word: ${word}` },
      ],
      response_format: {
        // ...zodResponseFormat(schema, "response"),
        type: "json_object",
      },
    });
    const responseContent = response.choices[0].message.content;
    if (!responseContent) throw new Error("Empty response");
    console.log(response.choices[0].message);

    return schema.parse(JSON.parse(responseContent));
  });
}

export async function generateImage(
  userId: number,
  word: string,
  example: string,
) {
  const response = await withRateLimit(
    userId,
    models.images.credits,
    async () => {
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
    },
  );
  return response;
}

export async function processWord(
  userId: number,
  lemma: string,
  fromLang: string,
  force?: boolean,
) {
  const result = await withRateLimit(userId, models.lite.credits, async () => {
    if (!force) {
      const skip_word_resp = (await internalAskGPT("filter_word", lemma, {
        fromLang,
      })) as { skip_word: boolean; reason?: string };
      if (skip_word_resp.skip_word) return "Word is skipped";
    }

    const card = await getAnkiCard(lemma, fromLang, "Russian");
    return card;
  });

  return result;
}
