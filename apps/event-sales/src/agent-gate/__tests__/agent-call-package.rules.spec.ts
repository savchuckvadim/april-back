import { Logger } from '@nestjs/common';
import { CallTypeRegistryService } from '@lib/call-lib';
import { CALL_REPORT_TYPE_PROFILES } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { AgentAnalysisRulesTagService } from '../services/agent-analysis-rules-tag.service';
import { AgentCallPackageService } from '../services/agent-call-package.service';
import { AgentSpeakerLabelsService } from '../services/agent-speaker-labels.service';

/**
 * Пакет звонка для внешнего агента и правила разбора портала (11.12.2026):
 * - «один холодный звонок» (cold_single): тип call в пакете — cold, у
 *   холодного своё «главное на этапе»;
 * - «нормы числа вопросов нет» (no_question_norm): в профилях типов норма
 *   числа вопросов — null («не нормируется»), норма доли речи прежняя.
 * Без правил пакет прежний.
 */

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const COLD_SINGLE_FOCUS =
    'Договориться о совместном показе системы на конкретные день и время. ' +
    'Если трубку взял секретарь или не тот человек — сначала выйти на пользователя или ЛПР.';

const ROW = {
    id: '7',
    dedupKey: `${DOMAIN}:7`,
    domain: DOMAIN,
    activityId: '107',
    callId: null,
    callStartedAt: null,
    provider: 'yandex',
    status: 'done',
    text: 'текст звонка',
    durationSec: '700',
    entityType: 'deal',
    entityId: '555',
    userId: null,
};

const EMPTY_CONTEXT = {
    deal: null,
    company: null,
    contact: null,
    historyCandidates: [],
    kpiCandidates: [],
    dealCandidates: { salesBase: [], salesPresentation: [], salesXo: [] },
    companyFields: [],
};

/**
 * Пакет звонка, который классификатор отнёс к типу `classified`, на портале
 * с правилами `analysisRules` (undefined — сервис правил не подключён).
 */
async function packageOf(
    classified: string,
    analysisRules: string[] | null | undefined,
) {
    const builtin = new CallTypeRegistryService({} as never).builtin();
    const portalAiSettings = {
        getByDomain: jest
            .fn()
            .mockResolvedValue({ speakerLabelsEnabled: false, analysisRules }),
    };
    const service = new AgentCallPackageService(
        { findPipelineById: jest.fn().mockResolvedValue(ROW) } as never,
        {
            findByTranscriptionIds: jest.fn().mockResolvedValue([
                {
                    type: 'call-classify',
                    transcription_id: '7',
                    result: classified,
                },
            ]),
        } as never,
        {
            load: jest.fn().mockResolvedValue(EMPTY_CONTEXT),
            empty: jest.fn().mockReturnValue(EMPTY_CONTEXT),
        } as never,
        {
            resolve: jest.fn().mockResolvedValue(builtin),
            builtin: jest.fn().mockReturnValue(builtin),
        } as never,
        new AgentSpeakerLabelsService(portalAiSettings as never),
        analysisRules === undefined
            ? undefined
            : new AgentAnalysisRulesTagService(portalAiSettings as never),
    );
    return service.getPackage('7');
}

describe('AgentCallPackageService: правила разбора портала', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('без правил и без сервиса правил пакет одинаковый: тип call, профили из реестра', async () => {
        const bare = await packageOf('call', undefined);
        for (const rules of [null, []]) {
            expect(await packageOf('call', rules)).toEqual(bare);
        }
        expect(bare.call.callType).toBe('call');
        expect(bare.typeProfile).toEqual(bare.typeProfiles.call);
        expect(bare.typeProfiles.call.questionsNorm).toEqual(
            CALL_REPORT_TYPE_PROFILES.call.questionsNorm,
        );
        expect(bare.typeProfiles.cold.focus).toBe(
            CALL_REPORT_TYPE_PROFILES.cold.focus,
        );
    });

    it('«один холодный звонок»: тип call в пакете — cold, профиль звонка — холодного с его «главным на этапе»', async () => {
        const pack = await packageOf('call', ['cold_single']);

        expect(pack.call.callType).toBe('cold');
        expect(pack.typeProfile).toEqual(pack.typeProfiles.cold);
        expect(pack.typeProfiles.cold.focus).toBe(COLD_SINGLE_FOCUS);
        // Остальное в профиле холодного прежнее, норма вопросов — тоже.
        expect(pack.typeProfiles.cold.questionsNorm).toEqual(
            CALL_REPORT_TYPE_PROFILES.cold.questionsNorm,
        );
        expect(pack.typeProfiles.cold.sectionRelevance).toEqual(
            CALL_REPORT_TYPE_PROFILES.cold.sectionRelevance,
        );
        expect(pack.typeProfiles.presentation.focus).toBe(
            CALL_REPORT_TYPE_PROFILES.presentation.focus,
        );
    });

    it('«нормы числа вопросов нет»: норма вопросов во всех профилях — null, норма доли речи и фокус прежние', async () => {
        const pack = await packageOf('presentation', ['no_question_norm']);

        expect(pack.call.callType).toBe('presentation');
        expect(pack.typeProfile?.questionsNorm).toBeNull();
        for (const [code, profile] of Object.entries(pack.typeProfiles)) {
            const base =
                CALL_REPORT_TYPE_PROFILES[
                    code as keyof typeof CALL_REPORT_TYPE_PROFILES
                ];
            expect(profile.questionsNorm).toBeNull();
            expect(profile.talkRatioNorm).toEqual(base.talkRatioNorm);
            expect(profile.focus).toBe(base.focus);
        }
    });

    it('оба правила: тип cold, у холодного и «главное на этапе», и норма вопросов без числа', async () => {
        const pack = await packageOf('call', [
            'cold_single',
            'no_question_norm',
        ]);

        expect(pack.call.callType).toBe('cold');
        expect(pack.typeProfile?.focus).toBe(COLD_SINGLE_FOCUS);
        expect(pack.typeProfile?.questionsNorm).toBeNull();
    });
});
