import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import {
    PLAN_INT_MAX,
    PLAN_NORM_ADD_USERS_MAX,
} from '../constants/plan-days.const';
import { PLAN_VALIDATION_MESSAGES as MESSAGES } from '../constants/plan-validation-messages.const';
import { PlanNormAddRequestDto } from '../dto/plan-norm-add.dto';

const NORM = {
    domain: 'alfacentr.bitrix24.ru',
    requesterUserId: '447',
    code: 'calls_done',
    periodUnit: 'month',
    value: 50,
    validFrom: '2026-12-01',
};

interface Parsed {
    dto: PlanNormAddRequestDto | null;
    messages: string[];
}

/** Тело — через глобальный ValidationPipe прода: DTO или тексты 400. */
async function parse(body: Record<string, unknown>): Promise<Parsed> {
    try {
        const dto = (await createGlobalValidationPipe().transform(body, {
            type: 'body',
            metatype: PlanNormAddRequestDto,
        })) as PlanNormAddRequestDto;
        return { dto, messages: [] };
    } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        const { message } = error.getResponse() as { message: string[] };
        return { dto: null, messages: message };
    }
}

/** Bitrix ID от 1 до count без повторов. */
const ids = (count: number): number[] =>
    Array.from({ length: count }, (_, index) => index + 1);

describe('PlanNormAddRequestDto — сотрудники списком (userIds)', () => {
    it('список своих сотрудников принимается; повторы схлопываются в порядке первого появления', async () => {
        const { dto, messages } = await parse({
            ...NORM,
            userIds: [31, 25, 31, 40, 25],
        });

        expect(messages).toEqual([]);
        expect(dto?.userIds).toEqual([31, 25, 40]);
        expect(dto?.userId).toBeUndefined();
    });

    it('список из одного и граница номера (2 147 483 647) — принимается', async () => {
        expect((await parse({ ...NORM, userIds: [25] })).messages).toEqual([]);
        expect(
            (await parse({ ...NORM, userIds: [1, PLAN_INT_MAX] })).messages,
        ).toEqual([]);
    });

    it('пустой список — 400 «Выберите хотя бы одного сотрудника» (а не норма «для всех»)', async () => {
        const { dto, messages } = await parse({ ...NORM, userIds: [] });

        expect(dto).toBeNull();
        expect(messages).toEqual([MESSAGES.normUserIdsEmpty]);
        expect(MESSAGES.normUserIdsEmpty).toBe(
            'Выберите хотя бы одного сотрудника',
        );
    });

    it('больше 500 разных — 400 с пределом; ровно 500 и 501 с повтором — принимается (повторы схлопываются до проверки предела)', async () => {
        const over = await parse({
            ...NORM,
            userIds: ids(PLAN_NORM_ADD_USERS_MAX + 1),
        });
        expect(over.messages).toEqual([MESSAGES.normUserIdsMax]);
        expect(MESSAGES.normUserIdsMax).toBe(
            'Не больше 500 сотрудников за раз',
        );

        const limit = await parse({
            ...NORM,
            userIds: ids(PLAN_NORM_ADD_USERS_MAX),
        });
        expect(limit.messages).toEqual([]);

        const repeated = await parse({
            ...NORM,
            userIds: [...ids(PLAN_NORM_ADD_USERS_MAX), 1],
        });
        expect(repeated.messages).toEqual([]);
        expect(repeated.dto?.userIds).toHaveLength(PLAN_NORM_ADD_USERS_MAX);
    });

    it('вместе с userId — 400 по-русски; userId null рядом со списком — «не передан»', async () => {
        const both = await parse({ ...NORM, userId: 25, userIds: [31] });
        expect(both.dto).toBeNull();
        expect(both.messages).toEqual([MESSAGES.normUserIdsWithUserId]);

        const nullUser = await parse({ ...NORM, userId: null, userIds: [31] });
        expect(nullUser.messages).toEqual([]);
        expect(nullUser.dto?.userIds).toEqual([31]);
    });

    it.each<[string, number[]]>([
        ['ноль', [25, 0]],
        ['отрицательный', [-3]],
        ['дробный', [25.5]],
        ['больше 2 147 483 647', [PLAN_INT_MAX + 1]],
    ])('номер сотрудника %s — 400 по-русски', async (_title, userIds) => {
        const { dto, messages } = await parse({ ...NORM, userIds });

        expect(dto).toBeNull();
        expect(messages).toContain(MESSAGES.normUserIdsList);
    });

    it('userIds: null — 400 по-русски, а не норма «для всех»', async () => {
        const { dto, messages } = await parse({ ...NORM, userIds: null });

        expect(dto).toBeNull();
        expect(messages).toContain(MESSAGES.normUserIdsList);
    });

    it('ни userId, ни userIds — норма «для всех», как раньше; один userId — как раньше', async () => {
        const common = await parse(NORM);
        expect(common.messages).toEqual([]);
        expect(common.dto?.userId).toBeUndefined();
        expect(common.dto?.userIds).toBeUndefined();

        const single = await parse({ ...NORM, userId: 25 });
        expect(single.messages).toEqual([]);
        expect(single.dto?.userId).toBe(25);
    });

    it('все тексты отказа по списку — по-русски, без английских слов и кодов', () => {
        const texts = [
            MESSAGES.normUserIdsList,
            MESSAGES.normUserIdsEmpty,
            MESSAGES.normUserIdsMax,
            MESSAGES.normUserIdsWithUserId,
        ];
        for (const text of texts) {
            expect(text).toMatch(/[а-яё]/i);
            expect(text).not.toMatch(/[a-z]/i);
        }
        expect(MESSAGES.normUserIdsList).toContain('2 147 483 647');
    });
});
