import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { EventReportSettingsResolver } from '../services/settings/event-report-settings.resolver';
import {
    DEFAULT_FIELD_POLICY_SETTINGS,
    DEFAULT_STAGE_RULE_SETTINGS,
} from '../services/entity/field-policy';
import { DEFAULT_POST_FAIL_SETTINGS } from '../services/post-fail/post-fail.settings';

/**
 * Настройки отчёта: читаются из настроек приложения «Звонки», при их
 * недоступности — дефолты схемы (политики, стадии, пост-отказ) и
 * выключенные чек-листы; отчёт из-за настроек не падает.
 */
const makeResolver = (
    settings: Record<string, unknown> | Error = {},
): EventReportSettingsResolver =>
    new EventReportSettingsResolver({
        resolve: () =>
            settings instanceof Error
                ? Promise.reject(settings)
                : Promise.resolve(settings),
    } as unknown as PortalAppSettingsService);

describe('EventReportSettingsResolver', () => {
    it('читает чек-листы, политики полей, правила стадий и пост-отказ из настроек', async () => {
        const resolver = makeResolver({
            withTaskChecklist: true,
            withCalculatedNextEvent: false,
            withFinalFieldsReset: true,
            withRefineStageOnPlan: true,
            withPostFail: true,
            postFailAssignUserId: '251',
            postFailCompanyDateTextField: ' UF_CRM_1401340642 ',
        });

        expect(await resolver.taskChecklistEnabled('d')).toBe(true);
        expect(await resolver.fieldPolicy('d')).toEqual({
            calculatedNextEvent: false,
            resetOnFinal: true,
        });
        expect(await resolver.stageRule('d')).toEqual({
            refineStageOnPlan: true,
        });
        expect(await resolver.postFail('d')).toEqual({
            enabled: true,
            assignUserId: 251,
            companyDateTextField: 'UF_CRM_1401340642',
        });
    });

    it('пост-отказ: мусорный или нулевой сотрудник → 0, пустое поле → пустая строка', async () => {
        const resolver = makeResolver({
            withPostFail: true,
            postFailAssignUserId: 'abc',
        });
        expect(await resolver.postFail('d')).toEqual({
            enabled: true,
            assignUserId: 0,
            companyDateTextField: '',
        });
    });

    it('название основной: по умолчанию по клиенту, выключается только явным false', async () => {
        expect(await makeResolver({}).baseDealTitleAssign('d')).toBe(true);
        expect(
            await makeResolver({
                baseDealTitleAssign: false,
            }).baseDealTitleAssign('d'),
        ).toBe(false);
        expect(
            await makeResolver(new Error('redis down')).baseDealTitleAssign(
                'd',
            ),
        ).toBe(true);
    });

    it('каталог признаков событий: JSON из настройки, битый или недоступный — пусто', async () => {
        const tag = {
            code: 'law_forum',
            title: 'Юрфорум',
            types: ['presentation'],
        };
        expect(
            await makeResolver({
                eventTags: JSON.stringify([tag]),
            }).eventTags('d'),
        ).toEqual([tag]);
        expect(await makeResolver({ eventTags: '[{' }).eventTags('d')).toEqual(
            [],
        );
        expect(
            await makeResolver(new Error('redis down')).eventTags('d'),
        ).toEqual([]);
    });

    it('обязательный источник продажи: только настоящее «да»; недоступные настройки — не обязателен', async () => {
        expect(
            await makeResolver({ requireSaleSource: true }).requireSaleSource(
                'd',
            ),
        ).toBe(true);
        expect(await makeResolver({}).requireSaleSource('d')).toBe(false);
        expect(
            await makeResolver(new Error('redis down')).requireSaleSource('d'),
        ).toBe(false);
    });

    it('автопризнаки по истории: только настоящее «да»; по умолчанию и при недоступных настройках — выключено', async () => {
        expect(
            await makeResolver({
                kpiHistorySignsEnabled: true,
            }).kpiHistorySignsEnabled('d'),
        ).toBe(true);
        expect(await makeResolver({}).kpiHistorySignsEnabled('d')).toBe(false);
        expect(
            await makeResolver({
                kpiHistorySignsEnabled: 'true',
            }).kpiHistorySignsEnabled('d'),
        ).toBe(false);
        expect(
            await makeResolver(new Error('redis down')).kpiHistorySignsEnabled(
                'd',
            ),
        ).toBe(false);
    });

    it('«Взят в работу»: пауза из настройки; 0 — выключено; мусор и недоступность — 90', async () => {
        expect(
            await makeResolver({
                takenToWorkPauseDays: 30,
            }).takenToWorkPauseDays('d'),
        ).toBe(30);
        expect(
            await makeResolver({
                takenToWorkPauseDays: 0,
            }).takenToWorkPauseDays('d'),
        ).toBe(0);
        expect(
            await makeResolver({
                takenToWorkPauseDays: -5,
            }).takenToWorkPauseDays('d'),
        ).toBe(90);
        expect(
            await makeResolver(new Error('redis down')).takenToWorkPauseDays(
                'd',
            ),
        ).toBe(90);
    });

    it('настройки недоступны — дефолты схемы и выключенные чек-листы, без исключения', async () => {
        const resolver = makeResolver(new Error('redis down'));

        expect(await resolver.taskChecklistEnabled('d')).toBe(false);
        expect(await resolver.fieldPolicy('d')).toBe(
            DEFAULT_FIELD_POLICY_SETTINGS,
        );
        expect(await resolver.stageRule('d')).toBe(DEFAULT_STAGE_RULE_SETTINGS);
        expect(await resolver.postFail('d')).toBe(DEFAULT_POST_FAIL_SETTINGS);
    });
});
