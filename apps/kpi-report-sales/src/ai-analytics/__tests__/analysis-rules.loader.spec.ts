import { Logger } from '@nestjs/common';
import type { PortalAiSettingsService } from '@lib/portal-lib/store/ai-settings/portal-ai-settings.service';
import type { PortalAiSettingsRecord } from '@lib/portal-lib/store/ai-settings/portal-ai-settings.types';
import {
    PORTAL_ANALYSIS_RULE,
    type PortalAnalysisRuleCode,
} from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import {
    ANALYSIS_RULES_TTL_MS,
    AnalysisRulesLoader,
} from '../domain/loaders/analysis-rules.loader';

const DOMAIN = 'portal.bitrix24.ru';
const RULES: PortalAnalysisRuleCode[] = [PORTAL_ANALYSIS_RULE.coldSingle];

type Answer = PortalAnalysisRuleCode[] | null | 'no-record' | Error;

/** Загрузчик поверх настроек AI портала, которые отвечают по очереди. */
function build(...answers: Answer[]) {
    const queue = [...answers];
    const getByDomain = jest.fn((): Promise<PortalAiSettingsRecord | null> => {
        const answer = queue.length > 1 ? queue.shift() : queue[0];
        if (answer instanceof Error) return Promise.reject(answer);
        if (answer === 'no-record' || answer === undefined) {
            return Promise.resolve(null);
        }
        return Promise.resolve({
            analysisRules: answer,
        } as PortalAiSettingsRecord);
    });
    const loader = new AnalysisRulesLoader({
        getByDomain,
    } as unknown as PortalAiSettingsService);
    return { loader, getByDomain };
}

describe('AnalysisRulesLoader — правила разбора портала для показа', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('отдаёт включённые правила портала', async () => {
        const { loader, getByDomain } = build(RULES);
        await expect(loader.forDomain(DOMAIN)).resolves.toEqual(RULES);
        expect(getByDomain).toHaveBeenCalledWith(DOMAIN);
    });

    const NO_RULES_ANSWERS: ReadonlyArray<readonly [string, Answer]> = [
        ['записи настроек нет', 'no-record'],
        ['правила не заданы', null],
        ['набор пуст', []],
    ];

    it.each(NO_RULES_ANSWERS)('%s — правил нет', async (_name, answer) => {
        const { loader } = build(answer);
        await expect(loader.forDomain(DOMAIN)).resolves.toEqual([]);
    });

    it('набор держится в памяти: второй запрос базу не читает, после срока — читает', async () => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-12-11T10:00:00Z'));
        const { loader, getByDomain } = build(RULES, []);
        await expect(loader.forDomain(DOMAIN)).resolves.toEqual(RULES);
        await expect(loader.forDomain(DOMAIN)).resolves.toEqual(RULES);
        expect(getByDomain).toHaveBeenCalledTimes(1);

        jest.setSystemTime(Date.now() + ANALYSIS_RULES_TTL_MS + 1);
        await expect(loader.forDomain(DOMAIN)).resolves.toEqual([]);
        expect(getByDomain).toHaveBeenCalledTimes(2);
    });

    it('у каждого портала свой набор', async () => {
        const { loader, getByDomain } = build(RULES, []);
        await expect(loader.forDomain(DOMAIN)).resolves.toEqual(RULES);
        await expect(loader.forDomain('other.bitrix24.ru')).resolves.toEqual(
            [],
        );
        expect(getByDomain).toHaveBeenCalledTimes(2);
    });

    it('настройки не прочитались — правил нет, в журнале warn, ответ не запоминается', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { loader, getByDomain } = build(new Error('db down'), RULES);
        await expect(loader.forDomain(DOMAIN)).resolves.toEqual([]);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(DOMAIN));
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('db down'));

        // Сбой не кэшируется: следующий запрос читает настройки заново.
        await expect(loader.forDomain(DOMAIN)).resolves.toEqual(RULES);
        expect(getByDomain).toHaveBeenCalledTimes(2);
    });
});
