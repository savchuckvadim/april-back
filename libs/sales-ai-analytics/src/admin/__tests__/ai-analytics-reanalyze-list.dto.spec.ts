import { BadRequestException, type ArgumentMetadata } from '@nestjs/common';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { reanalysisListRunKey } from '../../contracts/reanalysis-list.types';
import { AiAnalyticsReanalyzeListStatusQueryDto } from '../dto/ai-analytics-reanalyze-list-status.dto';
import { AiAnalyticsReanalyzeListRunDto } from '../dto/ai-analytics-reanalyze-list.dto';

/**
 * DTO переразбора по списку через тот же ValidationPipe, что в bootstrapApp
 * (whitelist + enableImplicitConversion): границы списка 1–50, повторы и
 * номера не из цифр — 400; домен приводится к нижнему регистру; dryRun —
 * честный булев флаг; ключ статуса — только формата list:<12 hex>.
 */
const pipe = createGlobalValidationPipe();

const transform = async <T extends object>(
    metatype: new () => T,
    type: ArgumentMetadata['type'],
    value: Record<string, unknown>,
): Promise<T> => (await pipe.transform(value, { type, metatype })) as T;

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const ids = (count: number): string[] =>
    Array.from({ length: count }, (_, index) => String(70000 + index));

const run = (value: Record<string, unknown>) =>
    transform(AiAnalyticsReanalyzeListRunDto, 'body', {
        domain: DOMAIN,
        ...value,
    });

describe('AiAnalyticsReanalyzeListRunDto', () => {
    it('15 номеров без повторов — проходит; домен обрезается и в нижнем регистре', async () => {
        const dto = await transform(AiAnalyticsReanalyzeListRunDto, 'body', {
            domain: '  GarantServisVoronezh.Bitrix24.ru ',
            transcriptionIds: ids(15),
        });
        expect(dto.domain).toBe(DOMAIN);
        expect(dto.transcriptionIds).toEqual(ids(15));
        expect(dto.dryRun).toBeUndefined();
    });

    it('границы списка: 1 и 50 — можно, пустой и 51 — 400', async () => {
        await expect(run({ transcriptionIds: ids(1) })).resolves.toBeDefined();
        await expect(run({ transcriptionIds: ids(50) })).resolves.toBeDefined();
        for (const transcriptionIds of [[], ids(51)]) {
            await expect(run({ transcriptionIds })).rejects.toBeInstanceOf(
                BadRequestException,
            );
        }
    });

    it('без списка, с повтором номера или с номером не из цифр — 400', async () => {
        for (const value of [
            {},
            { transcriptionIds: ['71869', '71869'] },
            { transcriptionIds: ['71869', 'abc'] },
            { transcriptionIds: '71869' },
        ]) {
            await expect(run(value)).rejects.toBeInstanceOf(
                BadRequestException,
            );
        }
    });

    it('ведущие нули отбрасываются; тот же номер с нулями и без — повтор, 400', async () => {
        const dto = await run({ transcriptionIds: ['0071869', '71902'] });
        expect(dto.transcriptionIds).toEqual(['71869', '71902']);
        await expect(
            run({ transcriptionIds: ['071869', '71869'] }),
        ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('dryRun: строка «false» — false, «true» — true; квота вне 1..50 — 400', async () => {
        const off = await run({ transcriptionIds: ids(2), dryRun: 'false' });
        expect(off.dryRun).toBe(false);
        const on = await run({ transcriptionIds: ids(2), dryRun: true });
        expect(on.dryRun).toBe(true);
        await expect(
            run({ transcriptionIds: ids(2), quota: 51 }),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
            run({ transcriptionIds: ids(2), quota: 5 }),
        ).resolves.toMatchObject({ quota: 5 });
    });
});

describe('AiAnalyticsReanalyzeListStatusQueryDto', () => {
    it('ключ из ответа запуска (и dryRun с :dry) — проходит; чужой формат — 400', async () => {
        const runKey = reanalysisListRunKey(ids(15));
        for (const key of [runKey, `${runKey}:dry`]) {
            const dto = await transform(
                AiAnalyticsReanalyzeListStatusQueryDto,
                'query',
                { domain: DOMAIN, runKey: key },
            );
            expect(dto.runKey).toBe(key);
        }
        for (const bad of [
            '2026-09-01..2026-09-30',
            'list:XYZ',
            `${runKey}:run`,
            '',
        ]) {
            await expect(
                transform(AiAnalyticsReanalyzeListStatusQueryDto, 'query', {
                    domain: DOMAIN,
                    runKey: bad,
                }),
            ).rejects.toBeInstanceOf(BadRequestException);
        }
    });
});
