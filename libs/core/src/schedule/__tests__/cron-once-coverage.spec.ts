import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * Сторож для будущих кронов. На отказоустойчивой схеме приложение работает на
 * трёх узлах: крон без @CronOncePerCluster выполнится трижды (три дайджеста, тройные
 * записи в Битрикс). У каждого @Cron должен быть @CronOncePerCluster — или
 * комментарий `// cron-per-node: <причина>`, если крон и правда нужен на каждом
 * узле (локальные файлы, память процесса).
 */
const ROOT = resolve(__dirname, '../../../../..');
const SCAN_DIRS = ['apps', 'libs'];
const SKIP_DIRS = new Set(['node_modules', 'dist', '__tests__', 'generated']);

const CRON = /^\s*@Cron\(/;
const ONCE = /^\s*@CronOncePerCluster\(/;
const PER_NODE = /^\s*\/\/\s*cron-per-node:/;

const tsFiles = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
            return SKIP_DIRS.has(entry.name) ? [] : tsFiles(path);
        }
        return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')
            ? [path]
            : [];
    });

const count = (lines: string[], pattern: RegExp): number =>
    lines.filter(line => pattern.test(line)).length;

describe('у каждого крона решено, сколько раз он выполняется на схеме из трёх узлов', () => {
    it('@Cron без @CronOncePerCluster или // cron-per-node: — ошибка', () => {
        const unmarked = SCAN_DIRS.flatMap(dir => tsFiles(join(ROOT, dir)))
            .map(file => {
                const lines = readFileSync(file, 'utf8').split(/\r?\n/);
                const crons = count(lines, CRON);
                const marked = count(lines, ONCE) + count(lines, PER_NODE);
                return { file: relative(ROOT, file), crons, marked };
            })
            .filter(({ crons, marked }) => crons > 0 && crons !== marked)
            .map(
                ({ file, crons, marked }) =>
                    `${file}: кронов ${crons}, помечено ${marked}`,
            );

        expect(unmarked).toEqual([]);
    });

    it('сторож видит кроны (проверка самого сторожа: путь к коду верный)', () => {
        const withCrons = SCAN_DIRS.flatMap(dir =>
            tsFiles(join(ROOT, dir)),
        ).filter(
            file => count(readFileSync(file, 'utf8').split(/\r?\n/), CRON) > 0,
        );
        expect(withCrons.length).toBeGreaterThan(20);
    });
});
