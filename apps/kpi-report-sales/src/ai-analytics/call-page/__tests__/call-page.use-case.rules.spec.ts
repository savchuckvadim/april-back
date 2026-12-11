import { Logger, NotFoundException } from '@nestjs/common';
import {
    AiEntityDto,
    AiService,
    CallPageLinkService,
    TranscriptionStoreService,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { PbxAicallSmartService } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { PortalAiSettingsService } from '@lib/portal-lib/store/ai-settings/portal-ai-settings.service';
import {
    PORTAL_ANALYSIS_RULE,
    PORTAL_ANALYSIS_RULE_CODES,
    type PortalAnalysisRuleCode,
} from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import { callViewReaderOf } from '../../call-view/__tests__/call-view.fixtures';
import { AnalysisRulesLoader } from '../../domain/loaders/analysis-rules.loader';
import { CallPageCallResolver } from '../call-page-call.resolver';
import { CallPageConversationService } from '../call-page-conversation.service';
import { CallPageManagerNameService } from '../call-page-manager-name.service';
import { callTypeTitle } from '../call-page-titles.util';
import type { CallPageViewerResolver } from '../call-page-viewer.resolver';
import { CallPageUseCase } from '../call-page.use-case';
import type { CallPageDto } from '../dto/call-page.dto';

/**
 * Правила разбора портала на странице звонка: от них зависит только подпись
 * типа. Правило «один холодный звонок» — типы cold и call подписаны
 * «Холодный звонок»; сохранённый код типа и всё остальное на странице —
 * как без правила.
 */

const DOMAIN = 'portal.bitrix24.ru';
const COLD_SINGLE: PortalAnalysisRuleCode[] = [PORTAL_ANALYSIS_RULE.coldSingle];
const COLD_SINGLE_TITLE = 'Холодный звонок';

const ROW: TranscriptionPipelineView = {
    id: '42',
    dedupKey: null,
    domain: DOMAIN,
    activityId: '777',
    callId: null,
    callStartedAt: new Date('2026-11-12T09:41:00.000Z'),
    provider: 'yandex',
    status: 'done',
    text: 'Добрый день. Слушаю вас.',
    segments: null,
    durationSec: '95',
    entityType: 'deal',
    entityId: '9041',
    userId: '15',
    createdAt: null,
    updatedAt: null,
};

/** Загрузчик правил: набор портала или сбой чтения настроек. */
function rulesLoaderOf(rules: readonly PortalAnalysisRuleCode[] | Error) {
    const getByDomain = jest.fn(() =>
        rules instanceof Error
            ? Promise.reject(rules)
            : Promise.resolve({ analysisRules: [...rules] }),
    );
    const loader = new AnalysisRulesLoader({
        getByDomain,
    } as unknown as PortalAiSettingsService);
    return { loader, getByDomain };
}

/** Страница звонка с сохранённым типом `callType`. */
function buildPage(callType: string | null, rules?: AnalysisRulesLoader) {
    const records = [
        {
            id: '10',
            type: 'agent-analysis',
            status: 'done',
            report_item_id: null,
            user_result: {
                summary: 'Краткое содержание.',
                score: 7,
                recommendations: ['Назначить день показа.'],
                ...(callType === null ? {} : { callType }),
            },
        } as unknown as AiEntityDto,
    ];
    const transcriptions: Pick<TranscriptionStoreService, 'findPipelineById'> =
        {
            findPipelineById: jest.fn(() => Promise.resolve(ROW)),
        };

    return new CallPageUseCase(
        new CallPageCallResolver(
            {
                resolve: jest.fn(() =>
                    Promise.resolve({ transcriptionId: '42', records }),
                ),
            } as unknown as CallPageLinkService,
            transcriptions as TranscriptionStoreService,
        ),
        {
            nameOf: jest.fn(() => Promise.resolve('Иванова Ирина')),
        } as unknown as CallPageManagerNameService,
        {
            resolveInfo: jest.fn(() => Promise.reject(new NotFoundException())),
        } as unknown as PbxAicallSmartService,
        new CallPageConversationService(
            transcriptions as TranscriptionStoreService,
            { findByTranscriptionIds: jest.fn() } as unknown as AiService,
        ),
        callViewReaderOf(),
        {
            isLeader: jest.fn(() => Promise.resolve(false)),
        } as unknown as CallPageViewerResolver,
        undefined,
        rules,
    );
}

const pageOf = (
    callType: string | null,
    rules?: readonly PortalAnalysisRuleCode[] | Error,
): Promise<CallPageDto> =>
    buildPage(
        callType,
        rules === undefined ? undefined : rulesLoaderOf(rules).loader,
    ).load('token');

/** Страница без подписи типа — всё, что от правил зависеть не должно. */
const withoutTypeTitle = (page: CallPageDto): CallPageDto => ({
    ...page,
    call: { ...page.call, callTypeTitle: null },
});

describe('CallPageUseCase: правила разбора портала', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('без правила «один холодный звонок» страница прежняя', () => {
        const WITHOUT_RULE: ReadonlyArray<
            readonly [string, readonly PortalAnalysisRuleCode[] | undefined]
        > = [
            ['загрузчик правил не подключён', undefined],
            ['у портала правил нет', []],
            [
                'включены только другие правила',
                PORTAL_ANALYSIS_RULE_CODES.filter(
                    code => code !== PORTAL_ANALYSIS_RULE.coldSingle,
                ),
            ],
        ];

        it('подписи типов — из справочника', async () => {
            expect((await pageOf('cold')).call.callTypeTitle).toBe(
                'Холодный (выход на ЛПР)',
            );
            expect((await pageOf('call')).call.callTypeTitle).toBe(
                'Звонок (цель — презентация)',
            );
            expect((await pageOf(null)).call.callTypeTitle).toBeNull();
        });

        describe.each(WITHOUT_RULE)('%s', (_name, rules) => {
            it.each(['cold', 'call', 'presentation', null])(
                'тип %s — ответ тот же, что без загрузчика правил',
                async callType => {
                    const expected = await pageOf(callType);
                    const actual = await pageOf(callType, rules);
                    expect(actual).toEqual(expected);
                    expect(JSON.stringify(actual)).toBe(
                        JSON.stringify(expected),
                    );
                },
            );
        });
    });

    describe('с правилом «один холодный звонок»', () => {
        it('правила читаются по домену портала', async () => {
            const { loader, getByDomain } = rulesLoaderOf(COLD_SINGLE);
            await buildPage('call', loader).load('token');
            expect(getByDomain).toHaveBeenCalledWith(DOMAIN);
        });

        it.each(['cold', 'call'])(
            'сохранённый тип %s подписан «Холодный звонок»',
            async callType => {
                const page = await pageOf(callType, COLD_SINGLE);
                expect(page.call.callTypeTitle).toBe(COLD_SINGLE_TITLE);
            },
        );

        it('остальные типы и звонок без типа — как без правила', async () => {
            expect(
                (await pageOf('presentation', COLD_SINGLE)).call.callTypeTitle,
            ).toBe('Презентация');
            expect(
                (await pageOf(null, COLD_SINGLE)).call.callTypeTitle,
            ).toBeNull();
        });

        it.each(['cold', 'call'])(
            'тип %s: меняется только подпись типа, остальная страница та же',
            async callType => {
                const before = await pageOf(callType);
                const after = await pageOf(callType, COLD_SINGLE);
                expect(after.call.callTypeTitle).not.toBe(
                    before.call.callTypeTitle,
                );
                expect(withoutTypeTitle(after)).toEqual(
                    withoutTypeTitle(before),
                );
            },
        );
    });

    it('настройки не прочитались — правил нет: warn в журнале, страница как раньше', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const expected = await pageOf('call');
        const actual = await pageOf('call', new Error('db down'));
        expect(actual).toEqual(expected);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(DOMAIN));
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('db down'));
    });
});

describe('callTypeTitle — подпись типа для страницы и списка разборов', () => {
    it('без правил — подпись из справочника; кода нет в справочнике — null', () => {
        expect(callTypeTitle('call')).toBe('Звонок (цель — презентация)');
        expect(callTypeTitle('cold', null)).toBe('Холодный (выход на ЛПР)');
        expect(callTypeTitle('cold', [])).toBe('Холодный (выход на ЛПР)');
        expect(callTypeTitle('x')).toBeNull();
        expect(callTypeTitle(null)).toBeNull();
    });

    it('с правилом cold и call — «Холодный звонок»; чужой код и null — null', () => {
        expect(callTypeTitle('cold', COLD_SINGLE)).toBe(COLD_SINGLE_TITLE);
        expect(callTypeTitle('call', COLD_SINGLE)).toBe(COLD_SINGLE_TITLE);
        expect(callTypeTitle('presentation', COLD_SINGLE)).toBe('Презентация');
        expect(callTypeTitle('x', COLD_SINGLE)).toBeNull();
        expect(callTypeTitle(null, COLD_SINGLE)).toBeNull();
    });
});
