// import fs from "node:fs";
// import askGPT, {processWord} from "./ai.ts";

// // CHANGELOG
// // 1735202977435 - initial version of anki-translate
// // 1735807818797 - upgraded prompt and added russian example
// // 1735899787267 - improved prompt
// // 1735982758864 - added words filter, added language param to cache, improved correction
// // 1736421193390 - added skip numbers
// // 1736503283551 - improved user prompt
// // 1737352849128 - added examples to prompt

// type Word = {
//     lemma: string,
//     word: string,
//     translation: string,
//     example_sentence: string,
//     example_translation: string,
//     priority: number,
// }

// type Cache = Word&{updateTime: number, fromLang: string, skip_word: boolean}

// const isForce = true;
// const actualVersion = 1737352849128;
// const currentVersion = 1737352849128;
// const fromLang = 'German';

// (async () => {
//     const file = fs.readFileSync('./texts/words.csv').toString().split('\n');
//     const prioritiesFile = fs.readFileSync('./de-news-priority.csv').toString().split('\n');
//     const cache: Cache[] = JSON.parse(fs.readFileSync('./cache.json').toString());
//     const words = file//.map(line => line.split(','));
//     const priorities = prioritiesFile.map(line => line.split(','));

//     const uniqueWords: (Word&{frequency: number})[] = [];
//     let totalDifficulty = 0, total=0;
//     for (let i = 0; i < words.length; i++) {
//         console.log((i/words.length * 100).toFixed(1) + '%')
//         const lemma = words[i];
//         let cached = cache.find(c => c.lemma.toLowerCase() === lemma.toLowerCase() || c.word.toLowerCase() === lemma.toLowerCase());
//         if (cached && (cached.updateTime < actualVersion || isForce)) {
//             cache.splice(cache.indexOf(cached), 1);
//             cached = undefined
//         }

//         if (!cached || isForce) {
//             const {skip_word, translation, correct_word} = await processWord(lemma, fromLang, isForce);

//             console.log({
//                 lemma,
//                 skip_word: skip_word,
//                 word: correct_word,
//                 translation: translation?.translation || '',
//             });

//             const priority = priorities.find(p => p[0].toLowerCase() === lemma.toLowerCase() || p[0].toLowerCase() === correct_word.toLowerCase());
//             cached = {
//                 lemma: lemma,
//                 word: correct_word,
//                 translation: translation?.translation || '',
//                 example_sentence: translation?.example_sentence || '',
//                 example_translation: translation?.example_translation || '',
//                 updateTime: Date.now(),
//                 priority: Number(priority?.[2]) || -1,
//                 fromLang,
//                 skip_word: skip_word
//             }
//             cache.push(cached);

//             fs.writeFileSync('./cache.json', JSON.stringify(cache))
//             // await new Promise(res => setTimeout(res, 2000));
//         }

//         // if (cached.skip_word && !isForce) continue;

//         if (!uniqueWords.find(w => w.word.toLowerCase() === cached.word.toLowerCase())) {
//             uniqueWords.push({
//                 lemma: cached.lemma,
//                 word: cached.word,
//                 translation: cached.translation,
//                 example_sentence: cached.example_sentence,
//                 example_translation: cached.example_translation,
//                 priority: cached.priority,
//                 frequency: Number(words[i][4]),
//             })
//         }

//         if (cached.priority !== -1) {
//             totalDifficulty += cached.priority // * Number(words[i][2]);
//             total += 1 // Number(words[i][2]);
//         }
//     }
//     console.log('unique words:', uniqueWords.length);

//     uniqueWords.sort((a, b) => a.priority - b.priority);
//     console.log(uniqueWords)

//     console.log('unprioritized words:', uniqueWords.reduce((t, c) => c.priority === -1 ? t+1 : t, 0))
//     const averageDifficulty = Math.round(totalDifficulty / total)
//     console.log('averageDifficulty:', averageDifficulty)
//     const toLearn = uniqueWords//.slice(0, Math.round(uniqueWords.length * 0.9)).filter(w => w.priority !== -1);
//     const maxDifficulty = toLearn[toLearn.length-1].priority;
//     console.log('maxDifficulty:', maxDifficulty)

//     const result = toLearn.map(word => `"${word.word}";"${word.translation}";"${word.example_sentence}";"${word.example_translation}";${word.lemma}`).join('\n');
//     fs.writeFileSync(`./texts/cards-${averageDifficulty}-${maxDifficulty}-${currentVersion}.csv`, result)
// })()
