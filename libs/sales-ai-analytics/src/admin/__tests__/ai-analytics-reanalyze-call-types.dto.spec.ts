import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { CALL_REPORT_CALL_TYPE_CODES } from '@lib/portal-lib/pbx/pbx-aicall-smart/type/pbx-aicall-smart.type';
import { REANALYSIS_MANUAL_CALL_TYPE_CODES } from '../../contracts/reanalysis-call-type.types';
import { AiAnalyticsReanalyzeListRunDto } from '../dto/ai-analytics-reanalyze-list.dto';

/**
 * Поле callTypes запуска переразбора по списку через тот же ValidationPipe,
 * что в bootstrapApp: код из набора ручных типов (без irrelevant), номер —
 * из transcriptionIds, без повторов, ведущие нули отбрасываются; не больше
 * 50 элементов. Ошибки — 400 с русским текстом.
 */
const pipe = createGlobalValidationPipe();
const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const IDS = ['5369', '71902'];

const run = async (
    callTypes: unknown,
    transcriptionIds: unknown = IDS,
): Promise<AiAnalyticsReanalyzeListRunDto> =>
    (await pipe.transform(
        { domain: DOMAIN, transcriptionIds, callTypes },
        { type: 'body', metatype: AiAnalyticsReanalyzeListRunDto },
    )) as AiAnalyticsReanalyzeListRunDto;

/** Текст отказа 400 одной строкой. */
const refusal = async (promise: Promise<unknown>): Promise<string> => {
    const error: unknown = await promise.then(
        () => null,
        (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(BadRequestException);
    const response = (error as BadRequestException).getResponse() as {
        message: string[] | string;
    };
    return ([] as string[]).concat(response.message).join(' | ');
};

describe('AiAnalyticsReanalyzeListRunDto.callTypes', () => {
    it('принят: номер из списка и код из набора; без поля — undefined', async () => {
        const dto = await run([{ transcriptionId: '5369', callType: 'cold' }]);
        expect(dto.callTypes).toEqual([
            { transcriptionId: '5369', callType: 'cold' },
        ]);
        await expect(run(undefined)).resolves.toMatchObject({
            callTypes: undefined,
        });
    });

    it('набор кодов — все типы реестра, кроме irrelevant', () => {
        expect([...REANALYSIS_MANUAL_CALL_TYPE_CODES]).toEqual(
            CALL_REPORT_CALL_TYPE_CODES.filter(code => code !== 'irrelevant'),
        );
    });

    it('код не из набора и irrelevant — 400 с перечнем кодов', async () => {
        for (const callType of ['mystery', 'irrelevant', '']) {
            const text = await refusal(
                run([{ transcriptionId: '5369', callType }]),
            );
            expect(text).toContain('callTypes: тип звонка — один из кодов');
            expect(text).toContain('нерелевантный звонок не переразбирается');
        }
    });

    it('номер не из transcriptionIds — 400', async () => {
        const text = await refusal(
            run([{ transcriptionId: '4444', callType: 'cold' }]),
        );
        expect(text).toContain(
            'callTypes: номер транскрипции не из списка transcriptionIds',
        );
    });

    it('один номер дважды (в том числе с ведущими нулями) — 400', async () => {
        for (const second of ['5369', '005369']) {
            const text = await refusal(
                run([
                    { transcriptionId: '5369', callType: 'cold' },
                    { transcriptionId: second, callType: 'decision' },
                ]),
            );
            expect(text).toContain(
                'callTypes: номер транскрипции задан дважды',
            );
        }
    });

    it('ведущие нули у номера отбрасываются — номер находится в списке', async () => {
        const dto = await run(
            [{ transcriptionId: '05369', callType: 'site_lead' }],
            ['005369', '71902'],
        );
        expect(dto.transcriptionIds).toEqual(IDS);
        expect(dto.callTypes).toEqual([
            { transcriptionId: '5369', callType: 'site_lead' },
        ]);
    });

    it('номер не из цифр, не массив или больше 50 элементов — 400', async () => {
        await refusal(run([{ transcriptionId: 'abc', callType: 'cold' }]));
        await refusal(run({ transcriptionId: '5369', callType: 'cold' }));
        const ids = Array.from({ length: 50 }, (_, i) => String(70000 + i));
        const items = [...ids, '80000'].map(transcriptionId => ({
            transcriptionId,
            callType: 'cold',
        }));
        const text = await refusal(run(items, ids));
        expect(text).toContain('callTypes: не больше 50 элементов');
    });
});
