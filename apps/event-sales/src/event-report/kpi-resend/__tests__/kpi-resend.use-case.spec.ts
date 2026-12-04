import { KPI_RESEND_MODE, KPI_RESEND_ROW_ACTION } from '@lib/event-report-flow';
import {
    EVENT_REPORT_BITRIX_STAGE,
    EventReportBitrixError,
} from '../../lib/event-report-bitrix.error';
import { KpiResendContextLoader } from '../kpi-resend.context-loader';
import {
    KPI_RESEND_MESSAGE,
    KpiResendError,
    describeKpiResendFailure,
} from '../kpi-resend.error';
import { EventReportKpiResendUseCase } from '../kpi-resend.use-case';
import { makeBitrix, makeEntry, makeLoaded } from './kpi-resend.fixture';

/**
 * «Дослать KPI» по журналу отчёта: только строки «ОП KPI» и «ОП История».
 * Образец ручного восстановления 04.12.2026 — ОП KPI 235171/235173,
 * ОП История 235175/235177: холодный звонок состоялся + звонок
 * запланирован, привязки CO_187019 и D_131737.
 */
const CODES = [
    'kpi_187019_0f2b7d0e_report',
    'history_187019_0f2b7d0e_report',
    'kpi_187019_0f2b7d0e_plan',
    'history_187019_0f2b7d0e_plan',
];

const make = (
    harness: ReturnType<typeof makeBitrix>,
    baseDealId: string | null = '131737',
) => {
    const load = jest
        .fn()
        .mockResolvedValue(makeLoaded(harness.bitrix, baseDealId));
    const useCase = new EventReportKpiResendUseCase({
        load,
    } as unknown as KpiResendContextLoader);
    return { useCase, load };
};

const expectNothingElseTouched = (harness: ReturnType<typeof makeBitrix>) => {
    for (const group of Object.values(harness.forbidden)) {
        for (const method of Object.values(group)) {
            expect(method).not.toHaveBeenCalled();
        }
    }
};

describe('Дослать KPI — предпросмотр', () => {
    it('в Битрикс не пишет: строки отчёта с кодами от операции, «будет записано 4»', async () => {
        const harness = makeBitrix();
        const { useCase } = make(harness);

        const result = await useCase.run(makeEntry(), KPI_RESEND_MODE.preview);

        expect(harness.adds).toEqual([]);
        expect(harness.callBatchWithConcurrency).not.toHaveBeenCalled();
        expectNothingElseTouched(harness);
        expect(result.rows.map(row => row.code)).toEqual(CODES);
        expect(
            result.rows.every(row => row.action === KPI_RESEND_ROW_ACTION.add),
        ).toBe(true);
        expect(result).toMatchObject({
            mode: KPI_RESEND_MODE.preview,
            eventAt: '2026-12-04T08:09:45.000Z',
            link: 'CO_187019',
            toWrite: 4,
            existing: 0,
            warnings: [],
        });
        // Даты — от момента события отчёта, а не от «сейчас».
        expect(result.rows[0].eventDate).toBe('04.12.2026 11:09:45');
        expect(result.rows[2].eventDate).toBe('04.12.2026 11:09:46');
    });

    it('строка с этим кодом уже есть — «уже есть M (id)», к записи меньше', async () => {
        const harness = makeBitrix({ kpi_187019_0f2b7d0e_report: 235171 });
        const { useCase } = make(harness);

        const result = await useCase.run(makeEntry(), KPI_RESEND_MODE.preview);

        expect(result.toWrite).toBe(3);
        expect(result.existing).toBe(1);
        expect(result.rows[0]).toMatchObject({
            action: KPI_RESEND_ROW_ACTION.exists,
            elementId: 235171,
        });
    });

    it('показывает строки по той же привязке ±10 минут — их мог записать сам отчёт', async () => {
        const harness = makeBitrix({}, [
            {
                ID: '235175',
                NAME: 'Холодный звонок',
                PROPERTY_2: { '1': '04.12.2026 11:09:45' },
            },
        ]);
        const { useCase } = make(harness);

        const result = await useCase.run(makeEntry(), KPI_RESEND_MODE.preview);

        expect(result.nearby).toEqual([
            expect.objectContaining({ list: 'kpi', elementId: 235175 }),
            expect.objectContaining({ list: 'history', elementId: 235175 }),
        ]);
    });

    it('основной сделки нет — строки без D_ и предупреждение; сделки не создаются', async () => {
        const harness = makeBitrix();
        const { useCase } = make(harness, null);

        const result = await useCase.run(makeEntry(), KPI_RESEND_MODE.preview);

        expect(result.warnings).toEqual([
            expect.stringContaining('без привязки к сделке') as string,
        ]);
        expectNothingElseTouched(harness);
        await useCase.run(makeEntry(), KPI_RESEND_MODE.write);
        const links = harness.adds.map(add =>
            Object.values(
                (add.dto.FIELDS as { PROPERTY_5?: Record<string, string> })
                    .PROPERTY_5 ?? {},
            ),
        );
        expect(links.flat().some(link => link.startsWith('D_'))).toBe(false);
    });

    it('строки соседей не прочитались — понятный отказ, а не «ничего нет»', async () => {
        const harness = makeBitrix();
        harness.get.mockImplementation((dto: { ELEMENT_CODE?: string }) =>
            dto.ELEMENT_CODE
                ? Promise.reject(new Error('Element not found'))
                : Promise.reject(new Error('status code 500')),
        );
        const { useCase } = make(harness);

        const error = await useCase
            .run(makeEntry(), KPI_RESEND_MODE.preview)
            .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(KpiResendError);
        expect((error as KpiResendError).screen).toBe(
            KPI_RESEND_MESSAGE.nearby,
        );
    });
});

describe('Дослать KPI — запись', () => {
    it('одна строгая пачка только lists.element.add с кодами; задача, сделки, лента не трогаются', async () => {
        const harness = makeBitrix();
        const { useCase } = make(harness);

        const result = await useCase.run(makeEntry(), KPI_RESEND_MODE.write);

        expect(harness.callBatchWithConcurrency).toHaveBeenCalledTimes(1);
        expect(harness.callBatchWithConcurrency).toHaveBeenCalledWith(1, {
            strict: true,
        });
        expect(harness.adds.map(add => add.dto.ELEMENT_CODE)).toEqual(CODES);
        expect(harness.adds[0].dto).toMatchObject({
            IBLOCK_ID: '75',
            // Поля — как у отчёта: привязки компании и основной сделки.
            FIELDS: {
                NAME: 'Холодный звонок',
                PROPERTY_2: '04.12.2026 11:09:45',
                PROPERTY_5: { n0: 'CO_187019', n1: 'D_131737' },
            },
        });
        expect(harness.adds[1].dto).toMatchObject({ IBLOCK_ID: '77' });
        expectNothingElseTouched(harness);
        expect(result.toWrite).toBe(4);
        expect(result.rows.map(row => [row.action, row.elementId])).toEqual([
            [KPI_RESEND_ROW_ACTION.written, 235171],
            [KPI_RESEND_ROW_ACTION.written, 235172],
            [KPI_RESEND_ROW_ACTION.written, 235173],
            [KPI_RESEND_ROW_ACTION.written, 235174],
        ]);
    });

    it('второе нажатие: коды уже есть — пропуск, пачка не уходит, строки не задваиваются', async () => {
        const harness = makeBitrix(
            Object.fromEntries(CODES.map((code, i) => [code, 235171 + i])),
        );
        const { useCase } = make(harness);

        const result = await useCase.run(makeEntry(), KPI_RESEND_MODE.write);

        expect(harness.adds).toEqual([]);
        expect(harness.callBatchWithConcurrency).not.toHaveBeenCalled();
        expect(result).toMatchObject({ toWrite: 0, existing: 4 });
    });

    it('Битрикс отклонил строку — она «отклонена» с причиной, остальные записаны', async () => {
        const harness = makeBitrix();
        harness.callBatchWithConcurrency.mockImplementationOnce(() =>
            Promise.resolve([
                {
                    result: {
                        [`add_list_item_kpi_${CODES[0]}`]: 235171,
                    },
                    result_error: {
                        [`add_list_item_history_${CODES[1]}`]: {
                            error: 'ERROR',
                            error_description:
                                'Элемент с таким кодом уже существует',
                        },
                    },
                },
            ] as never),
        );
        const { useCase } = make(harness);

        const result = await useCase.run(makeEntry(), KPI_RESEND_MODE.write);

        expect(result.rows[0].action).toBe(KPI_RESEND_ROW_ACTION.written);
        expect(result.rows[1]).toMatchObject({
            action: KPI_RESEND_ROW_ACTION.rejected,
            error: 'Элемент с таким кодом уже существует',
        });
    });

    it('чанк пачки упал — «часть могла сохраниться», а не молчаливый успех', async () => {
        const harness = makeBitrix();
        harness.callBatchWithConcurrency.mockRejectedValueOnce(
            new Error('Батч-чанк не выполнен (offset 0, 4 команд): 500'),
        );
        const { useCase } = make(harness);

        const error = await useCase
            .run(makeEntry(), KPI_RESEND_MODE.write)
            .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(KpiResendError);
        expect((error as KpiResendError).screen).toBe(KPI_RESEND_MESSAGE.write);
    });
});

describe('Дослать KPI — сбой чтения контекста', () => {
    it('Битрикс не отдал карточки — понятная ошибка, ничего не записано', async () => {
        const harness = makeBitrix();
        const load = jest
            .fn()
            .mockRejectedValue(
                new EventReportBitrixError(
                    EVENT_REPORT_BITRIX_STAGE.read,
                    new Error('Request failed with status code 500'),
                ),
            );
        const useCase = new EventReportKpiResendUseCase({
            load,
        } as unknown as KpiResendContextLoader);

        const error = await useCase
            .run(makeEntry(), KPI_RESEND_MODE.write)
            .catch((e: unknown) => e);

        expect(describeKpiResendFailure(error)).toEqual({
            screen: KPI_RESEND_MESSAGE.read,
            detail: expect.stringContaining('status code 500') as string,
        });
        expect(harness.adds).toEqual([]);
        expect(harness.callBatchWithConcurrency).not.toHaveBeenCalled();
    });
});
