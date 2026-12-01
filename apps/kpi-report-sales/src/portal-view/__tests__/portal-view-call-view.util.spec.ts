import {
    callViewChanges,
    callViewSettingsPatch,
} from '../portal-view-call-view.util';

describe('portal-view-call-view.util: изменения вида разбора', () => {
    it('нет объекта, пустой объект, одни null — «не менять»', () => {
        expect(callViewChanges(undefined)).toBeUndefined();
        expect(callViewChanges(null)).toBeUndefined();
        expect(callViewChanges({})).toBeUndefined();
        expect(
            callViewChanges({ mode: null, hideScores: null }),
        ).toBeUndefined();
    });

    it('только переданные поля; false — тоже значение', () => {
        expect(
            callViewChanges({
                mode: 'goal',
                hideScores: false,
                recommendations: null,
            }),
        ).toEqual({ mode: 'goal', hideScores: false });
    });

    it('все поля сразу', () => {
        const all = {
            mode: 'goal' as const,
            hideScores: true,
            hideBase: true,
            hideChecklists: true,
            recommendations: 'leaders' as const,
            summaryNumber: false,
        };
        expect(callViewChanges(all)).toEqual(all);
    });
});

describe('portal-view-call-view.util: патч ключей схемы', () => {
    it('нет изменений — пустой патч', () => {
        expect(callViewSettingsPatch(undefined)).toEqual({});
        expect(callViewSettingsPatch({})).toEqual({});
    });

    it('каждое поле — в свой ключ call_view_*', () => {
        expect(
            callViewSettingsPatch({
                mode: 'goal',
                hideScores: true,
                hideBase: false,
                hideChecklists: true,
                recommendations: 'leaders',
                summaryNumber: false,
            }),
        ).toEqual({
            callViewMode: 'goal',
            callViewHideScores: true,
            callViewHideBase: false,
            callViewHideChecklists: true,
            callViewRecommendations: 'leaders',
            callViewSummaryNumber: false,
        });
    });

    it('одно поле — один ключ', () => {
        expect(callViewSettingsPatch({ summaryNumber: true })).toEqual({
            callViewSummaryNumber: true,
        });
    });
});
