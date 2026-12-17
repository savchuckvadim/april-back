import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { PLAN_NORM_ADD_USERS_MAX } from '../constants/plan-days.const';
import { PLAN_COMMON_NORM_IDS_MAX } from '../constants/plan-norm-common.const';
import { PLAN_VALIDATION_MESSAGES as MESSAGES } from '../constants/plan-validation-messages.const';
import {
    PlanNormApplyCommonPreviewRequestDto,
    PlanNormApplyCommonRequestDto,
} from '../dto/plan-norm-common.dto';

const ELENA_ID = '0b9f6c1e-3f7a-4c1d-9a55-1d2c3b4a5e6f';
const AIDA_ID = '5d1c0a2e-7b3f-4e8a-9c61-2f4b6d8e0a13';

const BODY = {
    domain: 'alfacentr.bitrix24.ru',
    requesterUserId: '447',
    code: 'presentations_done',
    periodUnit: 'day',
    value: 2,
    validFrom: '2026-12-01',
    expectedReplacedIds: [ELENA_ID],
    expectedStaysIds: [],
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

    it('дата «всегда» (2000-01-01) и раньше — 400: общая с неё личные не заменит; 2000-01-02 — можно', async () => {
        for (const metatype of [
            PlanNormApplyCommonRequestDto,
            PlanNormApplyCommonPreviewRequestDto,
        ]) {
            expect(
                (await parse({ ...BODY, validFrom: '2000-01-01' }, metatype))
                    .messages,
            ).toEqual([MESSAGES.commonNormValidFromBeginning]);
            expect(
                (await parse({ ...BODY, validFrom: '2000-01-02' }, metatype))
                    .messages,
            ).toEqual([]);
        }
        expect(
            (await parse({ ...BODY, validFrom: '1999-12-31' })).messages,
        ).not.toContain(MESSAGES.commonNormValidFromBeginning);
    });

    it('версии из предпросмотра обязательны (списки id), повторы схлопываются; удаляемые — по желанию', async () => {
        const withoutReplaced: Record<string, unknown> = { ...BODY };
        delete withoutReplaced.expectedReplacedIds;
        expect((await parse(withoutReplaced)).messages).toContain(
            MESSAGES.commonNormPreviewIds,
        );
        expect(
            (await parse({ ...BODY, expectedStaysIds: ['не-id'] })).messages,
        ).toContain(MESSAGES.commonNormPreviewIds);
        expect(
            (await parse({ ...BODY, deleteFutureIds: [17] })).messages,
        ).toContain(MESSAGES.commonNormDeleteIds);
        const many = Array.from(
            { length: PLAN_COMMON_NORM_IDS_MAX + 1 },
            (_, index) =>
                `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        );
        expect(
            (await parse({ ...BODY, deleteFutureIds: many })).messages,
        ).toContain(MESSAGES.commonNormDeleteIdsMax);
        const { dto } = await parse<PlanNormApplyCommonRequestDto>({
            ...BODY,
            expectedReplacedIds: [ELENA_ID, AIDA_ID, ELENA_ID],
            deleteFutureIds: [AIDA_ID, AIDA_ID],
        });
        expect(dto?.expectedReplacedIds).toEqual([ELENA_ID, AIDA_ID]);
        expect(dto?.deleteFutureIds).toEqual([AIDA_ID]);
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
