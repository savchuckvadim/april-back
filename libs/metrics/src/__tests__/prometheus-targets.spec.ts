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

const JOB_LINE = /^ {2}- job_name:\s*['"]?([^'"\s]+)['"]?\s*$/;
const TARGET_LINE = /^ {10}- (\S+)\s*$/;
const NEXT_KEY_LINE = /^ {0,8}\S/;

/** Незакомментированные цели job apps (разбор по строкам, yaml не объявлен в зависимостях). */
function readAppsTargets(content: string): string[] {
    const targets: string[] = [];
    let inJob = false;
    let inTargets = false;
    for (const line of content.split(/\r?\n/)) {
        if (line.trimStart().startsWith('#') || line.trim() === '') continue;
        const job = JOB_LINE.exec(line);
        if (job) {
            inJob = job[1] === APPS_JOB;
            inTargets = false;
            continue;
        }
        if (!inJob) continue;
        if (/^ {6}- targets:\s*$/.test(line)) {
            inTargets = true;
            continue;
        }
        if (!inTargets) continue;
        const target = TARGET_LINE.exec(line);
        if (target) targets.push(target[1]);
        else if (NEXT_KEY_LINE.test(line)) inTargets = false;
    }
    return targets;
}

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
});
