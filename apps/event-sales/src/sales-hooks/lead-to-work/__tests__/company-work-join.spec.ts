import {
    companyWorkHistoryText,
    companyWorkOwnerId,
    needsCompanyWork,
    pickCompanyWorkDeal,
} from '../lib/company-work-join';

const BASE = '5';

const candidate = (
    over: Partial<Parameters<typeof needsCompanyWork>[0]> = {},
): Parameters<typeof needsCompanyWork>[0] => ({
    isXo: 'N',
    isConverted: false,
    companyId: 271217,
    ownDeals: [],
    ...over,
});

describe('needsCompanyWork', () => {
    it('конвертация лида с компанией и без своей основной — ищем работу компании', () => {
        expect(needsCompanyWork(candidate(), BASE)).toBe(true);
    });

    it('ХО-ветку не трогает — её решает поиск повторной заявки', () => {
        expect(needsCompanyWork(candidate({ isXo: 'Y' }), BASE)).toBe(false);
    });

    it('без компании искать нечего', () => {
        expect(needsCompanyWork(candidate({ companyId: null }), BASE)).toBe(
            false,
        );
    });

    it('лид закрыт штатной конвертацией — не трогаем', () => {
        expect(needsCompanyWork(candidate({ isConverted: true }), BASE)).toBe(
            false,
        );
    });

    it('у лида своя открытая основная — работает прежний путь', () => {
        expect(
            needsCompanyWork(
                candidate({
                    ownDeals: [{ ID: '10', CATEGORY_ID: BASE, CLOSED: 'N' }],
                }),
                BASE,
            ),
        ).toBe(false);
    });

    it('своя основная закрыта или из другой воронки — ищем работу компании', () => {
        expect(
            needsCompanyWork(
                candidate({
                    ownDeals: [
                        { ID: '10', CATEGORY_ID: BASE, CLOSED: 'Y' },
                        { ID: '11', CATEGORY_ID: '9', CLOSED: 'N' },
                    ],
                }),
                BASE,
            ),
        ).toBe(true);
    });
});

describe('pickCompanyWorkDeal', () => {
    it('нет открытых основных — null', () => {
        expect(
            pickCompanyWorkDeal(
                [
                    { ID: '1', CATEGORY_ID: BASE, CLOSED: 'Y' },
                    { ID: '2', CATEGORY_ID: '9', CLOSED: 'N' },
                ],
                BASE,
            ),
        ).toBeNull();
    });

    it('несколько открытых — самая свежая по DATE_MODIFY', () => {
        const deal = pickCompanyWorkDeal(
            [
                {
                    ID: '300',
                    CATEGORY_ID: BASE,
                    CLOSED: 'N',
                    DATE_MODIFY: '2026-12-01T10:00:00+03:00',
                },
                {
                    ID: '200',
                    CATEGORY_ID: BASE,
                    CLOSED: 'N',
                    DATE_MODIFY: '2026-12-08T10:00:00+03:00',
                },
            ],
            BASE,
        );
        expect(deal?.ID).toBe('200');
    });
});

it('история без «#» — batch обрезал бы значение', () => {
    expect(companyWorkHistoryText(1352289)).not.toContain('#');
    expect(companyWorkHistoryText(1352289)).toContain('1352289');
});

describe('companyWorkOwnerId', () => {
    const joined = {
        joinedToCompanyWork: true,
        existingOurDeal: { ID: '282185', ASSIGNED_BY_ID: '2471' },
    };

    it('лид переходит к ответственному сделки, если тот работает', () => {
        expect(companyWorkOwnerId(joined, new Set([2471]))).toBe(2471);
    });

    it('ответственный сделки уволен — лид не переходит', () => {
        expect(companyWorkOwnerId(joined, new Set([1751]))).toBeNull();
    });

    it('сбор id без проверки активности', () => {
        expect(companyWorkOwnerId(joined, null)).toBe(2471);
    });

    it('своя сделка лида (не работа компании) — правило не действует', () => {
        expect(
            companyWorkOwnerId(
                { ...joined, joinedToCompanyWork: false },
                new Set([2471]),
            ),
        ).toBeNull();
    });
});
