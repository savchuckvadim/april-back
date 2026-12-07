import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { buildCallPageFacts } from '../call-page-facts.presenter';

const nextStepValue = (nextStep: Record<string, unknown>): string => {
    const view = readCallPageAnalysis({
        callType: 'cold',
        summary: 'Звонок.',
        nextStep,
    });
    if (view === null) throw new Error('разбор не прочитан');
    return (
        buildCallPageFacts(view).find(item => item.label === 'Следующий шаг')
            ?.value ?? ''
    );
};

/**
 * Звонок 5741 (07.12.2026): «16.12.2026 в первая половина дня». Время с
 * цифры — через « в », время словами — через запятую; без времени — только
 * дата, без даты — только время.
 */
describe('страница звонка: когда следующий шаг', () => {
    const step = {
        set: true,
        kind: 'callback',
        description: 'Перезвонить клиенту в среду',
        date: '2026-12-16',
    };

    it('время словами — через запятую (случай 5741)', () => {
        expect(nextStepValue({ ...step, time: 'первая половина дня' })).toBe(
            'Созвон: Перезвонить клиенту в среду, 16.12.2026, первая половина дня',
        );
    });

    it.each([
        ['11:00', '16.12.2026 в 11:00'],
        ['14.30', '16.12.2026 в 14.30'],
        ['10 утра', '16.12.2026 в 10 утра'],
    ])('время с цифры «%s» — через « в »', (time, when) => {
        expect(nextStepValue({ ...step, time })).toBe(
            `Созвон: Перезвонить клиенту в среду, ${when}`,
        );
    });

    it('без времени — только дата', () => {
        expect(nextStepValue({ ...step, time: null })).toBe(
            'Созвон: Перезвонить клиенту в среду, 16.12.2026',
        );
    });

    it('только время без даты — как было (случай 5813)', () => {
        expect(
            nextStepValue({
                set: true,
                kind: 'presentation',
                description:
                    'Повторный звонок для проведения презентации (10 минут)',
                time: 'с часу до двух',
            }),
        ).toBe(
            'Показ системы: Повторный звонок для проведения презентации (10 минут), с часу до двух',
        );
    });
});
