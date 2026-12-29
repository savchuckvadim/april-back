// Вместо redis-cli --pipe: разбирает присланное так же строго, как сам Redis (длины слов — в байтах), и
// выполняет MIGRATE: node redis-pipe.cjs <ключи источника> <база> <ключи цели>. Вид файлов — в ../lib.sh
const fs = require('fs');
const [, , source, db, target] = process.argv;
const input = fs.readFileSync(0);
let at = 0;
const stop = (why) => {
    console.error(`ERR Protocol error: ${why} (байт ${at})`);
    console.log('errors: 1, replies: 1');
    process.exit(1);
};
const number = (sign) => {
    const end = input.indexOf('\r\n', at);
    const text = input.toString('latin1', at, end);
    if (end < 0 || !new RegExp(`^\\${sign}\\d+$`).test(text)) stop(`ждали ${sign}<число>`);
    at = end + 2;
    return Number(text.slice(1));
};
const word = () => {
    const length = number('$');
    const value = input.toString('utf8', at, at + length);
    if (input.toString('latin1', at + length, at + length + 2) !== '\r\n') stop('длина слова не сошлась');
    at += length + 2;
    return value;
};
const lines = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => line.split('\t'));
const have = new Map(lines(source).filter((line) => line[0] === db).map((line) => [line[3], line]));
const result = new Map(lines(target).map((line) => [`${line[0]}\t${line[3]}`, line]));
let replies = 0;
while (at < input.length) {
    const words = Array.from({ length: number('*') }, word);
    const start = ['MIGRATE', '10.10.0.3', '6379', '', db, '10000', 'COPY', 'REPLACE', 'AUTH', process.env.DB_SECRET, 'KEYS'];
    if (start.some((want, i) => words[i] !== want)) stop('не та команда');
    const keys = words.slice(start.length);
    if (keys.length < 1 || keys.length > 100) stop('не то число ключей');
    for (const key of keys) if (have.has(key)) result.set(`${db}\t${key}`, have.get(key));
    replies += 1;
}
fs.writeFileSync(target, [...result.values()].map((line) => `${line.join('\t')}\n`).join(''));
console.log(`All data transferred. Waiting for the last reply...\nLast reply received from server.\nerrors: 0, replies: ${replies}`);
