import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { buildCallPageFacts } from '../call-page-facts.presenter';
import type { CallPageAnalysisView } from '../call-page.types';

/**
 * Итоги разговора страницы звонка (07.12.2026): «Результат звонка» у исхода
 * «продвинут» — по виду назначенного шага (все порталы); «Что предлагали:
 * ничего не предложили» — только у разбора с правилом agreed_step на
 * презентации, доработке и решении.
 */

const viewOf = (userResult: Record<string, unknown>): CallPageAnalysisView => {
    const view = readCallPageAnalysis(userResult);
    if (view === null) throw new Error('разбор не прочитан');
    return view;
};

const factOf = (userResult: Record<string, unknown>, label: string) =>
    buildCallPageFacts(viewOf(userResult)).find(item => item.label === label);

const outcomeOf = (userResult: Record<string, unknown>) =>
    factOf(userResult, 'Результат звонка');

const GENERAL_ADVANCED = 'Продвинут: показ, доступ, КП или счёт';

describe('страница звонка: «Результат звонка» у исхода «продвинут» по виду шага', () => {
    it.each([
        ['presentation', 'Назначен показ'],
        ['offer', 'Договорились: клиент рассмотрит КП'],
        ['invoice', 'Договорились о счёте'],
        ['demo_access', 'Договорились о тестовом доступе'],
    ])('шаг %s назначен — «%s», окраска «хорошо»', (kind, title) => {
        expect(
            outcomeOf({
                outcome: 'advanced',
                nextStep: { set: true, kind, time: 'с часу до двух' },
            }),
        ).toMatchObject({ value: title, tone: 'good' });
    });

    it.each<[string, Record<string, unknown> | undefined]>([
        ['вид шага не задан', { set: true, date: '2026-12-16' }],
        ['вид шага «созвон»', { set: true, kind: 'callback' }],
        ['вид шага «другое»', { set: true, kind: 'other' }],
        ['шаг не назначен', { set: false, kind: 'presentation' }],
        ['шага нет', undefined],
    ])('%s — общая подпись «продвинут»', (_name, nextStep) => {
        expect(
            outcomeOf({
                outcome: 'advanced',
                ...(nextStep ? { nextStep } : {}),
            }),
        ).toMatchObject({ value: GENERAL_ADVANCED, tone: 'good' });
    });

    it('«перезвон с датой» и «отложено» при назначенном показе — подпись исхода, как раньше', () => {
        const nextStep = {
            set: true,
            kind: 'presentation',
            date: '2026-12-16',
        };
        expect(
            outcomeOf({ outcome: 'callback_dated', nextStep }),
        ).toMatchObject({ value: 'Перезвон с датой', tone: 'neutral' });
        expect(outcomeOf({ outcome: 'postponed', nextStep })).toMatchObject({
            value: 'Отложено без даты',
            tone: 'neutral',
        });
    });
});

describe('страница звонка: «Что предлагали» при правиле agreed_step', () => {
    const RULED = { versions: { rules: 'cold-demo@1,agreed-step@1' } };
    const offeredOf = (userResult: Record<string, unknown>) =>
        factOf(userResult, 'Что предлагали');

    it.each(['presentation', 'refine', 'decision'])(
        'тип %s, список пуст — «ничего не предложили», нейтрально',
        callType => {
            expect(
                offeredOf({ ...RULED, callType, productsOffered: [] }),
            ).toMatchObject({ value: 'ничего не предложили', tone: 'neutral' });
            expect(offeredOf({ ...RULED, callType })).toMatchObject({
                value: 'ничего не предложили',
            });
        },
    );

    it('метка правила служебным полем фокус-разбора — так же', () => {
        expect(
            offeredOf({ rulesTag: 'agreed-step@1', callType: 'decision' }),
        ).toMatchObject({ value: 'ничего не предложили' });
    });

    it.each(['cold', 'site_lead', 'call', 'payment', 'other'])(
        'тип %s, список пуст — строки нет',
        callType => {
            expect(
                offeredOf({ ...RULED, callType, productsOffered: [] }),
            ).toBeUndefined();
        },
    );

    it.each<[string, Record<string, unknown>]>([
        ['метки правил нет', {}],
        ['другие правила', { versions: { rules: 'cold-demo@1' } }],
    ])('%s — строки нет, как раньше', (_name, extra) => {
        expect(
            offeredOf({
                ...extra,
                callType: 'presentation',
                productsOffered: [],
            }),
        ).toBeUndefined();
    });

    it('список не пуст — предложенное, с правилом и без', () => {
        const offered = {
            callType: 'presentation',
            productsOffered: ['Комплект для бухгалтера — 9 900 ₽', 'ИСКРА'],
        };
        const value = 'Комплект для бухгалтера — 9 900 ₽, ИСКРА';
        expect(offeredOf({ ...RULED, ...offered })).toMatchObject({ value });
        expect(offeredOf(offered)).toMatchObject({ value });
    });
});
