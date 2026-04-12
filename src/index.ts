import "dotenv/config";
import {
  Bot,
  Context,
  InlineKeyboard,
  InputFile,
  Keyboard,
  session,
  SessionFlavor,
} from "grammy";
import {
  Conversation,
  ConversationFlavor,
  conversations,
  createConversation,
} from "@grammyjs/conversations";
import { fmt, pre, code, TextWithEntities, bold } from "@grammyjs/parse-mode";
import askGPT, { generateImage, processWord, models } from "./ai.ts";
import { getRemainingCredits } from "./rate-limiter.ts";
import process from "node:process";

interface SessionData {
  mode: string;
  text?: string;
  example?: string;
}

type MyContext = Context &
  ConversationFlavor<Context & SessionFlavor<SessionData>> &
  SessionFlavor<SessionData>;
const bot = new Bot<MyContext>(process.env.BOT_TOKEN!);

const Lang = {
  ru: "Russian",
  en: "English",
  de: "German",
} as const;
const AllModes = [
  "ru -> de",
  "de -> ru",
  "ru -> en",
  "en -> ru",
  "Исправление",
  "Объяснение",
  "Другой язык",
  "en - словарь",
  "de - словарь",
];
const ModesKeyboard = Keyboard.from([
  AllModes.slice(0, 4),
  AllModes.slice(4, 7),
  AllModes.slice(7),
]).resized();

bot.command("start", selectMode);
bot.command("credits", (ctx) => {
  const userId = ctx.from?.id;
  if (!userId) {
    return ctx.reply("Error: Unable to identify user");
  }
  const remaining = getRemainingCredits(userId);
  const used = 1000 - remaining;
  return ctx.reply(
    `💳 Ваша статистика кредитов:\n\n` +
      `Использовано: ${used}/1000\n` +
      `Доступно: ${remaining}/1000\n\n` +
      `Стоимость операций:\n` +
      `• Перевод: ${models.lite.credits} кредитов\n` +
      `• Словарь: ${models.lite.credits} кредитов\n` +
      `• Исправление: ${models.hard.credits} кредитов\n` +
      `• Объяснение: ${models.hard.credits} кредитов`
  );
});
bot.use(
  session({
    initial() {
      return { mode: "" };
    },
  })
);
bot.use(conversations());
bot.use(createConversation(selectLanguageAndTranslate));

bot.on("message:text", async (ctx) => {
  const initialText = ctx.message.text;

  if (AllModes.includes(initialText)) {
    ctx.session.mode = initialText;
    return ctx.reply("Режим выбран");
  } else {
    ctx.session.text = initialText;
    const userId = ctx.from?.id;
    if (!userId) {
      return ctx.reply("Error: Unable to identify user");
    }

    let response: TextWithEntities | string;
    let keyboard;

    switch (ctx.session.mode) {
      case "ru -> de":
      case "ru -> en":
      case "en -> ru":
      case "de -> ru": {
        const [fromLang, toLang] = ctx.session.mode.split(" -> ");
        const from =
          fromLang in Lang ? Lang[fromLang as keyof typeof Lang] : fromLang;
        const to = toLang in Lang ? Lang[toLang as keyof typeof Lang] : toLang;

        try {
          response = await askGPT(userId, "translate", initialText, {
            from,
            to,
          });
        } catch (e: any) {
          return ctx.reply(e.message);
        }
        break;
      }
      case "Исправление": {
        try {
          response = await askGPT(userId, "correct", initialText);
        } catch (e: any) {
          return ctx.reply(e.message);
        }
        break;
      }
      case "Объяснение": {
        try {
          response = await askGPT(userId, "explain", initialText);
        } catch (e: any) {
          return ctx.reply(e.message);
        }
        break;
      }
      case "en - словарь":
      case "de - словарь": {
        const lang = ctx.session.mode.includes("en") ? "English" : "German";

        try {
          const result = await processWord(userId, initialText, lang, true);

          if (typeof result === "string") {
            response = result;
            break;
          }

          const {
            corrected_word,
            word_translation,
            examples,
            examples_translation,
            language_level,
          } = result;

          ctx.session.example = examples;
          response = fmt`${bold}слово:${bold} ${code}${corrected_word}${code}\n\n${bold}перевод:${bold} ${code}${word_translation}${code}\n\n${bold}примеры:${bold}\n${code}${examples}${code}\n\n${bold}переводы:${bold}\n${code}${examples_translation}${code}\n\n${bold}сложность:${bold} ${language_level}`;
          keyboard = new InlineKeyboard().text("📸");
        } catch (e: any) {
          console.log(e);
          return ctx.reply(e.message);
        }
        break;
      }
      case "Другой язык":
        return await ctx.conversation.enter("selectLanguageAndTranslate");
      default:
        return selectMode(ctx);
    }

    await ctx.reply((response as any).text || response, {
      reply_markup: keyboard,
      entities: (response as any).entities || undefined,
    });
  }
});
bot.callbackQuery("📸", async (ctx) => {
  const image = await generateImage(
    ctx.from!.id,
    ctx.session.text!,
    ctx.session.example!
  );
  const fileToSend = new InputFile(image, "image");
  await ctx.replyWithPhoto(fileToSend);
});

bot.start();
bot.catch((err) => {
  const ctx = err.ctx;
  console.error(`Error while handling update ${ctx.update.update_id}:`);
  const e = err.error;
  console.error(e);
  const errorMessage = e instanceof Error ? e.message : String(e);
  ctx.reply(`Error: ${errorMessage}`);
});

function selectMode(ctx: MyContext) {
  return ctx.reply("Выберите режим в меню", { reply_markup: ModesKeyboard });
}

async function selectLanguageAndTranslate(
  conversation: Conversation<MyContext, MyContext>,
  ctx: MyContext
) {
  await ctx.reply("На какой язык перевести?");
  const nextCtx = (await conversation.wait()) as MyContext;

  const initialText = ctx.session.text;
  const lang = nextCtx.message?.text;
  const userId = nextCtx.from?.id;

  if (!initialText || !lang) return nextCtx.reply("Error: No text provided");
  if (!userId) return nextCtx.reply("Error: Unable to identify user");

  try {
    const result = await conversation.external(() =>
      askGPT(userId, "translate", initialText, { lang })
    );
    await nextCtx.reply(result);
  } catch (e: any) {
    nextCtx.reply(e.message);
    console.log(e);
  }
}
