import { CALL_VIEW_DEFAULTS } from '@lib/portal-lib/store/app-settings';
import { CALL_BADGE_IDS } from '@lib/sales-ai-analytics';
import {
    CALL_VIEW_BASE_BADGE_IDS,
    callViewFor,
    hiddenCallBadgeIds,
    isLeaderViewer,
    viewerRoleMatters,
} from '../call-view.util';

describe('isLeaderViewer', () => {
    it('руководители группы, отдела, ЦУПа и суперпользователь — да, менеджер — нет', () => {
        expect(isLeaderViewer({ role: 'group' })).toBe(true);
        expect(isLeaderViewer({ role: 'op' })).toBe(true);
        expect(isLeaderViewer({ role: 'cup' })).toBe(true);
        expect(isLeaderViewer({ role: 'manager', isSuperUser: true })).toBe(
            true,
        );
        expect(isLeaderViewer({ role: 'manager' })).toBe(false);
        expect(isLeaderViewer({ role: 'manager', isSuperUser: false })).toBe(
            false,
        );
    });
});

describe('callViewFor: кому отдаются рекомендации', () => {
    it.each([
        ['all', false, true],
        ['all', true, true],
        ['leaders', true, true],
        ['leaders', false, false],
        ['none', true, false],
        ['none', false, false],
    ] as const)(
        'вариант %s, руководитель — %s → рекомендации %s',
        (recommendations, leader, shown) => {
            const view = callViewFor(
                { ...CALL_VIEW_DEFAULTS, recommendations },
                leader,
            );
            expect(view.recommendationsShown).toBe(shown);
            expect(view.recommendations).toBe(recommendations);
        },
    );

    it('настройки переезжают в вид как есть', () => {
        const settings = {
            ...CALL_VIEW_DEFAULTS,
            mode: 'goal' as const,
            hideScores: true,
            summaryNumber: false,
        };
        expect(callViewFor(settings, false)).toEqual({
            ...settings,
            recommendationsShown: true,
        });
    });

    it('роль зрителя нужна только при «только руководителям»', () => {
        expect(viewerRoleMatters(CALL_VIEW_DEFAULTS)).toBe(false);
        expect(
            viewerRoleMatters({
                ...CALL_VIEW_DEFAULTS,
                recommendations: 'leaders',
            }),
        ).toBe(true);
        expect(
            viewerRoleMatters({
                ...CALL_VIEW_DEFAULTS,
                recommendations: 'none',
            }),
        ).toBe(false);
    });
});

describe('hiddenCallBadgeIds', () => {
    it('по умолчанию ничего не скрыто', () => {
        expect([...hiddenCallBadgeIds(CALL_VIEW_DEFAULTS)]).toEqual([]);
    });

    it('оценки скрыты — «Оценка срезана» и все «Слабо: раздел»; «Сделка не продвинулась» остаётся', () => {
        const hidden = hiddenCallBadgeIds({
            hideScores: true,
            hideBase: false,
        });
        expect([...hidden]).toEqual(['capped', ...CALL_VIEW_BASE_BADGE_IDS]);
        expect(hidden.has('progress_low')).toBe(false);
    });

    it('оценки и общий разбор скрыты — без повторов', () => {
        expect([
            ...hiddenCallBadgeIds({ hideScores: true, hideBase: true }),
        ]).toEqual(['capped', ...CALL_VIEW_BASE_BADGE_IDS]);
    });

    it('общий разбор скрыт — все «Слабо: раздел» и только они', () => {
        const hidden = [
            ...hiddenCallBadgeIds({ hideScores: false, hideBase: true }),
        ];
        expect(hidden).toEqual([...CALL_VIEW_BASE_BADGE_IDS]);
        expect(hidden.length).toBe(7);
        expect(hidden.every(id => id.startsWith('weak_'))).toBe(true);
        expect(
            CALL_BADGE_IDS.filter(id => id.startsWith('weak_')).sort(),
        ).toEqual([...hidden].sort());
    });
});
