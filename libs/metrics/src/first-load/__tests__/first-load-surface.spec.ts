import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = join(__dirname, '../../../../..');
const HTTP_MODULE = 'FirstLoadMetricsHttpModule';
/** Сам модуль — не подключение. */
const OWN_FILE = 'first-load-metrics-http.module.ts';

const moduleFiles = (dir: string): string[] =>
    readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
        .filter(file => file.endsWith('.module.ts') && !file.endsWith(OWN_FILE))
        .map(file => join(ROOT, dir, file));

describe('ручка замера: наружу — только у двух приложений', () => {
    it('модуль с контроллером подключён в kpi-report-sales и konstructor', () => {
        const users = ['apps', 'libs']
            .flatMap(moduleFiles)
            .filter(file => readFileSync(file, 'utf8').includes(HTTP_MODULE))
            .map(file => relative(ROOT, file).split(sep).join('/'))
            .sort();
        expect(users).toEqual([
            'apps/konstructor/src/app.module.ts',
            'apps/kpi-report-sales/src/kpi-report-sales.module.ts',
        ]);
    });
});
