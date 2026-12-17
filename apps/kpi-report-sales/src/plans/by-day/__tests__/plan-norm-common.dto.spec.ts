import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { PLAN_NORM_ADD_USERS_MAX } from '../constants/plan-days.const';
import { PLAN_VALIDATION_MESSAGES as MESSAGES } from '../constants/plan-validation-messages.const';
import {
    PlanNormApplyCommonPreviewRequestDto,
    PlanNormApplyCommonRequestDto,
} from '../dto/plan-norm-common.dto';

const BODY = {
    domain: 'alfacentr.bitrix24.ru',
    requesterUserId: '447',
    code: 'presentations_done',
    periodUnit: 'day',
    value: 2,
    validFrom: '2026-12-01',
};

type Metatype =
    | typeof PlanNormApplyCommonRequestDto
    | typeof PlanNormApplyCommonPreviewRequestDto;

/** Тело — через глобальный ValidationPipe прода: DTO или тексты 400. */
async function parse<T>(
    body: Record<string, unknown>,
    metatype: Metatype = PlanNormApplyCommonRequestDto,
): Promise<{ dto: T | null; messages: string[] }> {
    try {
        const dto = (await createGlobalValidationPipe().transform(body, {
            type: 'body',
            metatype,
        })) as T;
        return { dto, messages: [] };
    } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        const { message } = error.getResponse() as { message: string[] };
        return { dto: null, messages: message };
    }
}

describe('PlanNormApplyCommonRequestDto — одна норма для всех', () => {
    it('без исключений, с null и с пустым списком — принимается; повторы схлопываются', async () => {
        expect((await parse(BODY)).messages).toEqual([]);
        expect((await parse({ ...BODY, keepUserIds: null })).messages).toEqual(
            [],
        );
        expect((await parse({ ...BODY, keepUserIds: [] })).messages).toEqual(
            [],
        );
        const { dto } = await parse<PlanNormApplyCommonRequestDto>({
            ...BODY,
            keepUserIds: [31, 25, 31],
        });
        expect(dto?.keepUserIds).toEqual([31, 25]);
    });

    it('исключения не числами или больше 500 — 400 по-русски', async () => {
        expect(
            (await parse({ ...BODY, keepUserIds: ['31'] })).messages,
        ).toContain(MESSAGES.normKeepUserIdsList);
        expect((await parse({ ...BODY, keepUserIds: [0] })).messages).toContain(
            MESSAGES.normKeepUserIdsList,
        );
        const many = Array.from(
            { length: PLAN_NORM_ADD_USERS_MAX + 1 },
            (_, index) => index + 1,
        );
        expect(
            (await parse({ ...BODY, keepUserIds: many })).messages,
        ).toContain(MESSAGES.normKeepUserIdsMax);
    });

    it('значение и дата — те же проверки, что у добавления нормы', async () => {
        const { messages } = await parse({
            ...BODY,
            value: -1,
            validFrom: '2026-02-30',
        });
        expect(messages).toEqual(
            expect.arrayContaining([
                MESSAGES.normValueMin,
                MESSAGES.normValidFromMissing,
            ]),
        );
    });

    it('предпросмотр: показатель и дата; без срока и значения', async () => {
        const { messages } = await parse(
            {
                domain: BODY.domain,
                requesterUserId: BODY.requesterUserId,
                code: BODY.code,
                validFrom: BODY.validFrom,
            },
            PlanNormApplyCommonPreviewRequestDto,
        );
        expect(messages).toEqual([]);
        expect(
            (
                await parse(
                    { ...BODY, validFrom: '01.12.2026' },
                    PlanNormApplyCommonPreviewRequestDto,
                )
            ).messages,
        ).toContain(MESSAGES.normValidFromFormat);
    });
});
