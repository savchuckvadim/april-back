import { Logger } from '@nestjs/common';
import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import type { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import { applyColdSingleType } from '../services/agent-analysis-cold-single.util';
import { AgentAnalysisIntakeService } from '../services/agent-analysis-intake.service';
import * as prepareModule from '../services/agent-analysis-prepare.util';
import { AgentAnalysisRulesTagService } from '../services/agent-analysis-rules-tag.service';

/**
 * Правило портала «один холодный звонок» (cold_single, 11.12.2026) у
 * готового разбора: тип call, названный внешним агентом, на портале с
 * правилом — это cold. Свой конвейер сливает тип до задания и приём его
 * разбор не трогает.
 */

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const ON: PortalAnalysisRuleCode[] = ['cold_single'];

const dto = (patch: Partial<AgentCallAnalysisDto> = {}): AgentCallAnalysisDto =>
    ({
        callType: 'call',
        summary: 'итог',
        needsFound: false,
        presentationDone: false,
        ...patch,
    }) as AgentCallAnalysisDto;

const serviceWith = (analysisRules: string[] | null | Error) => {
    const getByDomain =
        analysisRules instanceof Error
            ? jest.fn().mockRejectedValue(analysisRules)
            : jest.fn().mockResolvedValue({ analysisRules });
    return {
        service: new AgentAnalysisRulesTagService({ getByDomain } as never),
        getByDomain,
    };
};

describe('applyColdSingleType', () => {
    const logger = () => ({ log: jest.fn() });

    it('правило включено: итоговый тип, тип синтеза и тип задания call становятся cold, строка в журнал', () => {
        const log = logger();
        const source = dto({ callTypeRefined: 'call', taskCallType: 'call' });
        const result = applyColdSingleType('тест', source, ON, log);

        expect(result).toEqual({
            ...source,
            callType: 'cold',
            callTypeRefined: 'cold',
            taskCallType: 'cold',
        });
        expect(result).not.toBe(source);
        expect(log.log).toHaveBeenCalledTimes(1);
        expect(log.log).toHaveBeenCalledWith(
            expect.stringContaining(
                'тип «call» → «cold» в полях callType, callTypeRefined, taskCallType (тест)',
            ),
        );
    });

    it('правится только поле с типом call; остальные поля разбора не тронуты', () => {
        const source = dto({
            callType: 'presentation',
            callTypeRefined: 'call',
            taskCallType: null,
        });
        const result = applyColdSingleType('тест', source, ON, logger());

        expect(result).toEqual({ ...source, callTypeRefined: 'cold' });
    });

    it('типа call в разборе нет — тот же объект, журнал молчит', () => {
        const log = logger();
        const source = dto({ callType: 'cold', callTypeRefined: null });

        expect(applyColdSingleType('тест', source, ON, log)).toBe(source);
        expect(log.log).not.toHaveBeenCalled();
    });

    it.each<[string, PortalAnalysisRuleCode[] | null | undefined]>([
        ['правил нет', []],
        ['null', null],
        ['настройки без поля', undefined],
        ['другие правила', ['cold_demo', 'no_question_norm']],
    ])('правило выключено (%s) — тот же объект', (_case, rules) => {
        const log = logger();
        const source = dto({ callTypeRefined: 'call' });

        expect(applyColdSingleType('тест', source, rules, log)).toBe(source);
        expect(log.log).not.toHaveBeenCalled();
    });
});

describe('AgentAnalysisRulesTagService: разбор внешнего агента по правилам портала', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('правило включено: тип call → cold, настройки читаются один раз', async () => {
        const { service, getByDomain } = serviceWith(['cold_single']);
        const result = await service.external(DOMAIN, '42', dto());

        expect(result.callType).toBe('cold');
        expect(getByDomain).toHaveBeenCalledTimes(1);
    });

    it('тип и метка правил — одним проходом: метка включённого правила остаётся, чужая снимается', async () => {
        const versions = {
            prompt: 'p',
            rubric: 'r',
            registry: 'x',
            attribution: 'a',
            classifier: 'c',
        };
        const { service } = serviceWith(['cold_single']);
        const kept = await service.external(
            DOMAIN,
            '42',
            dto({ versions: { ...versions, rules: 'cold-single@1' } }),
        );
        expect(kept.callType).toBe('cold');
        expect(kept.versions?.rules).toBe('cold-single@1');

        const dropped = await service.external(
            DOMAIN,
            '42',
            dto({ versions: { ...versions, rules: 'cold-demo@1' } }),
        );
        expect(dropped.callType).toBe('cold');
        expect(dropped.versions).toEqual(versions);
    });

    it.each<[string, string[] | null | Error]>([
        ['правил нет', null],
        ['другие правила', ['cold_demo']],
        ['настройки не прочитались', new Error('db down')],
    ])('%s — разбор тот же объект, тип call остаётся', async (_case, rules) => {
        const source = dto();
        const { service } = serviceWith(rules);

        await expect(service.external(DOMAIN, '42', source)).resolves.toBe(
            source,
        );
    });

    it('enabledRules: правила портала; настройки не прочитались — пусто', async () => {
        await expect(
            serviceWith(['cold_single']).service.enabledRules(DOMAIN),
        ).resolves.toEqual(['cold_single']);
        await expect(
            serviceWith(null).service.enabledRules(DOMAIN),
        ).resolves.toEqual([]);
        await expect(
            serviceWith(new Error('db down')).service.enabledRules(DOMAIN),
        ).resolves.toEqual([]);
    });
});

describe('приём разбора: слияние типа только у разбора извне', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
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
            serviceWith(rules).service,
        );
        await expect(
            intake.intake('42', 'agent', dto(), null, null, options),
        ).rejects.toThrow('стоп после проверки');
        return (prepare.mock.calls[0] as unknown[])[2] as AgentCallAnalysisDto;
    }

    it('ручка внешнего агента, правило включено — тип call принят как cold', async () => {
        const prepared = await preparedOf({ verifyRulesTag: true }, [
            'cold_single',
        ]);

        expect(prepared.callType).toBe('cold');
    });

    it('ручка внешнего агента, правила нет — тип как прислан', async () => {
        const prepared = await preparedOf({ verifyRulesTag: true }, null);

        expect(prepared.callType).toBe('call');
    });

    it('конвейер (флага нет) — разбор как есть: тип слит до задания, приём его не трогает', async () => {
        const prepared = await preparedOf({}, ['cold_single']);

        expect(prepared.callType).toBe('call');
    });
});
