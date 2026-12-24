import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { isInternalHostName } from '../metrics-access';

const PROMETHEUS_CONFIG = path.resolve(
    __dirname,
    '../../../../infra/prometheus/prometheus.yml',
);
const APPS_JOB = 'apps';
const MIN_TARGETS = 12;
const REQUIRED_TARGETS = ['back:3000', 'kpi-report-sales:3000'] as const;

/** Начало задания scrape_configs: `- job_name: 'x'` (любой отступ, кавычки или без). */
const JOB_LINE = /^\s*-\s*job_name:\s*['"]?([^'"\s#]+)['"]?/;
/**
 * Цель «хост:порт» в любой записи YAML: списком по строке, в строке
 * `['a:1', 'b:2']`, с комментарием в конце. Ключи вида `metrics_path:` не
 * подходят: после двоеточия у них пробел, а не цифры.
 */
const TARGET_TOKEN = /([A-Za-z0-9_.[\]-]+):(\d{1,5})(?![\w.])/g;

/** Строка без комментария YAML (`#` и всё после; в нашем файле `#` в значениях нет). */
const withoutComment = (line: string): string => line.replace(/#.*$/, '');

/**
 * Все незакомментированные цели job apps (yaml не объявлен в зависимостях):
 * блок от его `job_name` до следующего `job_name`, из него — каждый
 * «хост:порт». Разбор не зависит от отступов и формы списка, поэтому цель
 * не потеряется молча.
 */
function readAppsTargets(content: string): string[] {
    const targets: string[] = [];
    let inJob = false;
    for (const raw of content.split(/\r?\n/)) {
        const line = withoutComment(raw);
        if (line.trim() === '') continue;
        const job = JOB_LINE.exec(line);
        if (job) {
            inJob = job[1] === APPS_JOB;
            continue;
        }
        if (!inJob) continue;
        for (const match of line.matchAll(TARGET_TOKEN)) {
            targets.push(`${match[1]}:${match[2]}`);
        }
    }
    return targets;
}

const sampleConfig = (appsBody: string): string =>
    [
        'scrape_configs:',
        "  - job_name: 'apps'",
        '    metrics_path: /api/metrics',
        appsBody,
        "  - job_name: 'node'",
        '    static_configs:',
        "      - targets: ['node-exporter:9100']",
        '',
    ].join('\n');

describe('цели Prometheus (job apps)', () => {
    const targets = readAppsTargets(readFileSync(PROMETHEUS_CONFIG, 'utf8'));

    it(`целей не меньше ${MIN_TARGETS}`, () => {
        expect(targets.length).toBeGreaterThanOrEqual(MIN_TARGETS);
    });

    it.each(REQUIRED_TARGETS)('среди целей есть %s', required => {
        expect(targets).toContain(required);
    });

    it('Host каждой цели проходит правило @lib/metrics (иначе скрейп получит 404)', () => {
        const rejected = targets.filter(t => !isInternalHostName(t));
        expect(rejected).toEqual([]);
    });

    describe('разбор не теряет цели', () => {
        it('цель с комментарием в конце строки видна и отвергается правилом', () => {
            const found = readAppsTargets(
                sampleConfig(
                    [
                        '    static_configs:',
                        '      - targets:',
                        '          - api.back.april-app.ru:3000 # временно',
                    ].join('\n'),
                ),
            );
            expect(found).toEqual(['api.back.april-app.ru:3000']);
            expect(found.filter(t => !isInternalHostName(t))).toEqual(found);
        });

        it('строчный список и второй static_configs', () => {
            const found = readAppsTargets(
                sampleConfig(
                    [
                        '    static_configs:',
                        "      - targets: ['back:3000']",
                        '      - targets: [\'localhost:3000\', "x.ru:3000"]',
                    ].join('\n'),
                ),
            );
            expect(found).toEqual(['back:3000', 'localhost:3000', 'x.ru:3000']);
        });

        it('закомментированные цели и другие задания не берутся', () => {
            const found = readAppsTargets(
                sampleConfig(
                    [
                        '    static_configs:',
                        '      - targets:',
                        '          - back:3000',
                        '          # - host.docker.internal:3000',
                    ].join('\n'),
                ),
            );
            expect(found).toEqual(['back:3000']);
        });
    });
});
