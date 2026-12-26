// Разобрать ответ migrate.sh из stdin и проверить выражение над ним (j — ответ).
const text = require('fs').readFileSync(0, 'utf8');
let j;
try {
    j = JSON.parse(text);
} catch (error) {
    console.log(`не JSON (${error.message})`);
    process.exit(1);
}
const step = (id) => j.steps.find((s) => s.id === id);
const item = (name) => (j.items ?? []).find((i) => i.name.includes(name));
const bad = () => (j.items ?? []).filter((i) => !i.ok);
const goodItems = () =>
    Array.isArray(j.items) &&
    j.items.length > 0 &&
    j.items.every(
        (i) =>
            typeof i.name === 'string' &&
            typeof i.ok === 'boolean' &&
            typeof i.detail === 'string' &&
            (i.node === null || typeof i.node === 'string') &&
            Object.keys(i).length === 4,
    );
const result = new Function('j', 'step', 'item', 'bad', 'goodItems', `return (${process.argv[2]})`)(
    j, step, item, bad, goodItems,
);
if (!result) {
    console.log(`не выполнено: ${process.argv[2]}`);
    process.exit(1);
}
