import { Logger } from '@nestjs/common';
import type {
    AgentAnalysisVersionsDto,
    AgentCallAnalysisDto,
} from '../dto/agent-analysis-request.dto';
import { AgentAnalysisIntakeService } from '../services/agent-analysis-intake.service';
import * as prepareModule from '../services/agent-analysis-prepare.util';
import { AgentAnalysisRulesTagService } from '../services/agent-analysis-rules-tag.service';
import {
    rulesTagRejection,
    versionsWithoutRules,
} from '../services/agent-analysis-rules-tag.util';

/**
 * Метка правил разбора `versions.rules` извне (ручка приёма разбора
 * внешнего агента, 03.12.2026): по ней страховка правил меняет разбор,
 * поэтому принимается только метка из известных правил, включённых у
 * портала; иначе отбрасывается со строкой в журнал. Конвейер ставит метку
 * сам — его разбор не проверяется.
 */

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const VERSIONS: AgentAnalysisVersionsDto = {
    prompt: 'focus-v3.5-2026-11-26',
    rubric: 'sections-7-v2',
    registry: 'abc',
    attribution: '2026-08-24',
    classifier: '2026-10-21',
    methodology: 'polyansky@1.0.0',
};

const dto = (rules?: string): AgentCallAnalysisDto =>
    ({
        callType: 'cold',
        summary: 'итог',
        needsFound: false,
        presentationDone: false,
        versions: rules === undefined ? VERSIONS : { ...VERSIONS, rules },
    }) as AgentCallAnalysisDto;

const serviceWith = (analysisRules: string[] | null | Error) =>
    new AgentAnalysisRulesTagService({
        getByDomain:
            analysisRules instanceof Error
                ? jest.fn().mockRejectedValue(analysisRules)
                : jest.fn().mockResolvedValue({ analysisRules }),
    } as never);

describe('rulesTagRejection', () => {
    it('известные правила, включённые у портала, — принимается', () => {
        expect(rulesTagRejection('cold-demo@1', ['cold_demo'])).toBeNull();
        expect(rulesTagRejection(' cold-demo@2 ', ['cold_demo'])).toBeNull();
    });

    it('чужое имя, нет версии, мусор, пусто — отказ', () => {
        for (const tag of [
            'cold-demo@1,pres-visual@1',
            'cold-demo',
            'cold-demo@x',
            'COLD-DEMO@1',
            ',',
        ]) {
            expect(rulesTagRejection(tag, ['cold_demo'])).not.toBeNull();
        }
    });

    it('правило не включено у портала — отказ', () => {
        expect(rulesTagRejection('cold-demo@1', [])).toMatch(/не включены/);
    });

    it('версии без метки правил: прочие поля как есть', () => {
        expect(versionsWithoutRules({ ...VERSIONS, rules: 'x@1' })).toEqual(
            VERSIONS,
        );
    });
});

describe('AgentAnalysisRulesTagService', () => {
    let warn: jest.SpyInstance;
    beforeEach(() => {
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('метка известного включённого правила остаётся; метки нет — тот же объект', async () => {
        const accepted = dto('cold-demo@1');
        await expect(
            serviceWith(['cold_demo']).verified(DOMAIN, '42', accepted),
        ).resolves.toBe(accepted);
        const plain = dto();
        await expect(
            serviceWith(['cold_demo']).verified(DOMAIN, '42', plain),
        ).resolves.toBe(plain);
        expect(warn).not.toHaveBeenCalled();
    });

    it.each<[string, string, string[] | null]>([
        ['неизвестное правило', 'cold-demo@1,pres-visual@1', ['cold_demo']],
        ['правило не включено', 'cold-demo@1', null],
    ])('%s — метка отброшена, строка в журнал', async (_case, tag, rules) => {
        const result = await serviceWith(rules).verified(
            DOMAIN,
            '42',
            dto(tag),
        );

        expect(result.versions).toEqual(VERSIONS);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining(`Метка правил «${tag}»`),
        );
    });

    it('настройки не прочитались — правил нет, метка отброшена', async () => {
        const result = await serviceWith(new Error('db down')).verified(
            DOMAIN,
            '42',
            dto('cold-demo@1'),
        );

        expect(result.versions).not.toHaveProperty('rules');
    });
});

describe('приём разбора: проверка метки только у разбора извне', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    /** Разбор, дошедший до нормализации приёма (дальше приём не идёт). */
    async function preparedOf(
        options: { verifyRulesTag?: boolean },
        rules: string[] | null,
    ): Promise<AgentCallAnalysisDto> {
        const prepare = jest
            .spyOn(prepareModule, 'prepareAgentAnalysis')
            .mockImplementation(() => {
                throw new Error('стоп после проверки');
            });
        const intake = new AgentAnalysisIntakeService(
            {
                findPipelineById: jest
                    .fn()
                    .mockResolvedValue({ id: '42', domain: DOMAIN }),
            } as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            undefined,
            serviceWith(rules),
        );
        await expect(
            intake.intake(
                '42',
                'agent',
                dto('cold-demo@1'),
                null,
                null,
                options,
            ),
        ).rejects.toThrow('стоп после проверки');
        return (prepare.mock.calls[0] as unknown[])[2] as AgentCallAnalysisDto;
    }

    it('ручка внешнего агента: правило у портала не включено — метка снята до страховки', async () => {
        const prepared = await preparedOf({ verifyRulesTag: true }, null);

        expect(prepared.versions).not.toHaveProperty('rules');
    });

    it('ручка внешнего агента: правило включено — метка принята', async () => {
        const prepared = await preparedOf({ verifyRulesTag: true }, [
            'cold_demo',
        ]);

        expect(prepared.versions?.rules).toBe('cold-demo@1');
    });

    it('конвейер (флага нет) — метка как есть', async () => {
        const prepared = await preparedOf({}, null);

        expect(prepared.versions?.rules).toBe('cold-demo@1');
    });
});
