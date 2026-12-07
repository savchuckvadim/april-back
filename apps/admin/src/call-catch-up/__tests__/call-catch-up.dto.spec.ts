import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CallCatchUpStartDto } from '../dto/call-catch-up.dto';
import { CallOperationQueryDto } from '../dto/call-operation.dto';
import { CallRetranscribeStartDto } from '../dto/call-retranscribe.dto';

const catchUp = (payload: Record<string, unknown>) =>
    validate(plainToInstance(CallCatchUpStartDto, payload));
const retranscribe = (payload: Record<string, unknown>) =>
    validate(plainToInstance(CallRetranscribeStartDto, payload));

const fieldsOf = (errors: { property: string }[]) =>
    errors.map(error => error.property);

const COUNT = {
    domain: 'gsr.bitrix24.ru',
    dateFrom: '2026-11-02',
    dateTo: '2026-11-27',
    mode: 'count',
};

describe('CallCatchUpStartDto', () => {
    it('подсчёт: портал, даты и режим — запрос годен', async () => {
        expect(fieldsOf(await catchUp(COUNT))).toEqual([]);
    });

    it('запуск: maxCalls от 1 до 500 и карточки — годен', async () => {
        expect(
            fieldsOf(
                await catchUp({
                    ...COUNT,
                    mode: 'run',
                    maxCalls: 500,
                    createSmartItem: false,
                }),
            ),
        ).toEqual([]);
        expect(
            fieldsOf(await catchUp({ ...COUNT, mode: 'run', maxCalls: 1 })),
        ).toEqual([]);
    });

    it.each([0, 501, 1.5, '10'])(
        'maxCalls = %p — отказ по этому полю',
        async value => {
            expect(
                fieldsOf(
                    await catchUp({ ...COUNT, mode: 'run', maxCalls: value }),
                ),
            ).toEqual(['maxCalls']);
        },
    );

    it('режим не из списка и пустой портал — отказ', async () => {
        expect(fieldsOf(await catchUp({ ...COUNT, mode: 'dry' }))).toEqual([
            'mode',
        ]);
        expect(fieldsOf(await catchUp({ ...COUNT, domain: '' }))).toEqual([
            'domain',
        ]);
    });

    it('даты не в виде ГГГГ-ММ-ДД — отказ по полю', async () => {
        expect(
            fieldsOf(await catchUp({ ...COUNT, dateFrom: '02.11.2026' })),
        ).toEqual(['dateFrom']);
        expect(
            fieldsOf(await catchUp({ ...COUNT, dateTo: '2026-11' })),
        ).toEqual(['dateTo']);
    });

    it('createSmartItem не булево — отказ', async () => {
        expect(
            fieldsOf(await catchUp({ ...COUNT, createSmartItem: 'да' })),
        ).toEqual(['createSmartItem']);
    });
});

describe('CallRetranscribeStartDto', () => {
    const OK = {
        domain: 'gsr.bitrix24.ru',
        transcriptionIds: ['4461', '4500'],
    };

    it('от 1 до 50 номеров — годен', async () => {
        expect(fieldsOf(await retranscribe(OK))).toEqual([]);
        expect(
            fieldsOf(
                await retranscribe({
                    ...OK,
                    transcriptionIds: Array.from({ length: 50 }, (_, i) =>
                        String(i + 1),
                    ),
                }),
            ),
        ).toEqual([]);
    });

    it('пустой список и 51 номер — отказ', async () => {
        expect(
            fieldsOf(await retranscribe({ ...OK, transcriptionIds: [] })),
        ).toEqual(['transcriptionIds']);
        expect(
            fieldsOf(
                await retranscribe({
                    ...OK,
                    transcriptionIds: Array.from({ length: 51 }, (_, i) =>
                        String(i + 1),
                    ),
                }),
            ),
        ).toEqual(['transcriptionIds']);
    });

    it('номер — только целое число; повторы не допускаются', async () => {
        expect(
            fieldsOf(await retranscribe({ ...OK, transcriptionIds: ['44a'] })),
        ).toEqual(['transcriptionIds']);
        expect(
            fieldsOf(
                await retranscribe({ ...OK, transcriptionIds: ['1', '1'] }),
            ),
        ).toEqual(['transcriptionIds']);
    });

    it('textOnly: true и false приняты; без флага — годен, поля нет', async () => {
        expect(fieldsOf(await retranscribe({ ...OK, textOnly: true }))).toEqual(
            [],
        );
        expect(
            fieldsOf(await retranscribe({ ...OK, textOnly: false })),
        ).toEqual([]);
        expect(
            plainToInstance(CallRetranscribeStartDto, OK).textOnly,
        ).toBeUndefined();
    });

    it('textOnly не булево — отказ по этому полю', async () => {
        expect(fieldsOf(await retranscribe({ ...OK, textOnly: 'да' }))).toEqual(
            ['textOnly'],
        );
    });
});

describe('CallOperationQueryDto', () => {
    const run = (operationId: unknown) =>
        validate(plainToInstance(CallOperationQueryDto, { operationId }));

    it('номер операции — uuid', async () => {
        expect(
            fieldsOf(await run('0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f')),
        ).toEqual([]);
        expect(fieldsOf(await run('../../etc/passwd'))).toEqual([
            'operationId',
        ]);
    });
});
