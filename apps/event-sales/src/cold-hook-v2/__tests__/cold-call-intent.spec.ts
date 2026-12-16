import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    buildColdCallMissingNote,
    resolveColdCallData,
} from '../lib/cold-call-intent';
import { IColdCallData } from '../type/cold-hook-silence.interface';
import {
    EnumColdCallEntityType,
    EnumColdCallForce,
    EnumColdCallIsTmc,
    EnumColdCallSkipBusy,
} from '../dto/cold.dto';

/**
 * Отличие от lead-to-work: здесь НЕТ round-robin, поэтому нехватка «кому»
 * обязана останавливать постановку с объяснением, а не уходить в тихий
 * дефолт — иначе холодный звонок уедет случайному человеку.
 */
const FIELD_BY_CODE: Record<string, string> = {
    xo_responsible: 'XO_RESPONSIBLE',
    xo_created: 'XO_CREATED',
    xo_name: 'XO_NAME',
    xo_date: 'XO_DATE',
    department_string: 'DEPARTMENT_STRING',
    op_xo_is_force: 'OP_XO_IS_FORCE',
    op_xo_is_xo: 'OP_XO_IS_XO',
    op_xo_lead_stage_mode: 'OP_XO_LEAD_STAGE_MODE',
    op_xo_busy_mode: 'OP_XO_BUSY_MODE',
};

const portal = () =>
    ({
        getEntityFieldByCode: (_e: string, code: string) => {
            const bitrixId = FIELD_BY_CODE[code];
            return bitrixId ? { bitrixId, items: [] } : undefined;
        },
        getFieldBitrixId: (f: { bitrixId: string }) => `UF_CRM_${f.bitrixId}`,
        getTimezone: () => 'Europe/Moscow',
    }) as unknown as PortalModel;

const HOOK: IColdCallData = {
    entityType: EnumColdCallEntityType.COMPANY,
    entityId: '77',
    isTmc: EnumColdCallIsTmc.N,
    // force НЕ задаём: базовый хук «ничего не сказал», иначе запрос
    // всегда выигрывал бы и ветку чтения поля было бы не проверить.
};

const CARD = {
    UF_CRM_XO_RESPONSIBLE: '15',
    UF_CRM_XO_CREATED: '7',
    UF_CRM_XO_NAME: 'ООО Ромашка',
    UF_CRM_XO_DATE: '13.09.2026 16:16:12',
};

const resolve = (
    hook: Partial<IColdCallData> = {},
    entityRow: Record<string, unknown> | null = CARD,
) =>
    resolveColdCallData({
        hook: { ...HOOK, ...hook },
        entityRow,
        entityType: 'company',
        portal: portal(),
    });

describe('resolveColdCallData', () => {
    it('запрос перебивает карточку', () => {
        const { data } = resolve({
            responsible: 'user_99',
            created: 'user_88',
            name: 'Из запроса',
            deadline: '01.10.2026 09:00:00',
        });

        expect(data).toMatchObject({
            responsible: 'user_99',
            created: 'user_88',
            name: 'Из запроса',
            deadline: '01.10.2026 09:00:00',
        });
    });

    it('пустой запрос — всё читается из карточки', () => {
        const { data } = resolve();

        expect(data).toMatchObject({
            responsible: '15',
            created: '7',
            name: 'ООО Ромашка',
            deadline: '13.09.2026 16:16:12',
        });
    });

    it('ISO со смещением из поля нормализуется в формат CRM', () => {
        const { data } = resolve(
            {},
            { ...CARD, UF_CRM_XO_DATE: '2026-09-13T16:16:12+03:00' },
        );
        expect(data?.deadline).toBe('13.09.2026 16:16:12');
    });

    describe('нехватка данных останавливает постановку', () => {
        it('нет ответственного нигде → data=null с указанием поля', () => {
            const { data, missing } = resolve(
                {},
                { ...CARD, UF_CRM_XO_RESPONSIBLE: '' },
            );

            expect(data).toBeNull();
            expect(missing).toHaveLength(1);
            expect(missing[0]).toMatchObject({
                fieldCode: 'xo_responsible',
                queryParam: 'responsible',
            });
        });

        it('нет даты нигде → data=null', () => {
            const { data, missing } = resolve(
                {},
                { ...CARD, UF_CRM_XO_DATE: '' },
            );

            expect(data).toBeNull();
            expect(missing[0].fieldCode).toBe('xo_date');
        });

        it('карточка не прочитана и запрос пуст → перечислено всё', () => {
            const { data, missing } = resolve({}, null);

            expect(data).toBeNull();
            expect(missing.map(m => m.fieldCode)).toEqual([
                'xo_responsible',
                'xo_date',
            ]);
        });
    });

    describe('необязательные поля имеют фолбэк, а не блокируют', () => {
        it('без постановщика автором становится ответственный', () => {
            const { data } = resolve({}, { ...CARD, UF_CRM_XO_CREATED: '' });
            expect(data?.created).toBe('15');
        });

        it('без названия — пусто (ниже подставится название сущности)', () => {
            const { data } = resolve({}, { ...CARD, UF_CRM_XO_NAME: '' });
            expect(data?.name).toBe('');
        });
    });

    describe('заглушка в «Название ХО» (garant, компания 177317)', () => {
        it('«Холодный обзвон» → название карточки', () => {
            const { data, signals } = resolve(
                {},
                {
                    ...CARD,
                    TITLE: 'Финансовое управление',
                    UF_CRM_XO_NAME: 'Холодный обзвон',
                },
            );
            expect(data?.name).toBe('Финансовое управление');
            expect(signals.join(' ')).toContain('заглушка');
        });

        it('заглушка из запроса — тоже название карточки', () => {
            const { data } = resolve(
                { name: 'ХОЛОДНЫЙ ОБЗВОН' },
                { ...CARD, TITLE: 'ООО Ромашка' },
            );
            expect(data?.name).toBe('ООО Ромашка');
        });

        it('у карточки названия нет — остаётся как было', () => {
            const { data } = resolve(
                {},
                { ...CARD, UF_CRM_XO_NAME: 'Холодный обзвон' },
            );
            expect(data?.name).toBe('Холодный обзвон');
        });

        it('настоящее название ХО не трогаем', () => {
            const { data } = resolve({}, { ...CARD, TITLE: 'Другое' });
            expect(data?.name).toBe('ООО Ромашка');
        });
    });

    describe('force из поля op_xo_is_force', () => {
        it('поле поднято → Y', () => {
            const { data } = resolve(
                {},
                { ...CARD, UF_CRM_OP_XO_IS_FORCE: '1' },
            );
            expect(data?.force).toBe(EnumColdCallForce.Y);
        });

        it('запрос главнее поля', () => {
            const { data } = resolve(
                { force: EnumColdCallForce.N },
                { ...CARD, UF_CRM_OP_XO_IS_FORCE: '1' },
            );
            expect(data?.force).toBe(EnumColdCallForce.N);
        });
    });
});

describe('buildColdCallMissingNote', () => {
    it('называет и поле карточки, и параметр хука', () => {
        const note = buildColdCallMissingNote([
            {
                label: 'ответственный за звонок',
                fieldCode: 'xo_responsible',
                queryParam: 'responsible',
            },
        ]);

        expect(note).toContain('ответственный за звонок');
        expect(note).toContain('xo_responsible');
        expect(note).toContain('responsible');
        expect(note).toContain('снова');
    });

    it('перенос строки — batch-символ, а не \n (комментарий уезжает в URL)', () => {
        const note = buildColdCallMissingNote([
            {
                label: 'дата звонка',
                fieldCode: 'xo_date',
                queryParam: 'deadline',
            },
        ]);

        expect(note).toContain('%0A');
        expect(note).not.toContain('\n');
    });
});

/**
 * Режим «клиент в работе» (`busy`, 16.12.2026): запрос → устаревший skipBusy →
 * поле «ОП ХО: клиент в работе» → null (решает force). `take` — это force=Y.
 * Цена ошибки: подстраховка, которая читает только карточку, дослала бы
 * обзвон в режиме «забрать» вместо выбранного роботом «обойти».
 */
describe('resolveColdCallData — busy', () => {
    it('без запроса и поля — null, force как раньше', () => {
        const { data, signals } = resolve();
        expect(data?.busyMode).toBeNull();
        expect(data?.force).toBe(EnumColdCallForce.N);
        expect(signals.some(s => s.startsWith('busy='))).toBe(false);
    });

    it.each(['take', 'skip', 'assign'] as const)('busy=%s из запроса', busy => {
        const { data, signals } = resolve({ busy });
        expect(data?.busyMode).toBe(busy);
        expect(signals).toContain(`busy=${busy} из запроса`);
    });

    it('запрос перебивает поле карточки', () => {
        const { data } = resolve(
            { busy: 'skip' },
            { ...CARD, UF_CRM_OP_XO_BUSY_MODE: 'assign' },
        );
        expect(data?.busyMode).toBe('skip');
    });

    it('поле «ОП ХО: клиент в работе» читается, когда запрос молчит (путь подстраховки)', () => {
        const { data, signals } = resolve(
            {},
            { ...CARD, UF_CRM_OP_XO_BUSY_MODE: 'ASSIGN ' },
        );
        expect(data?.busyMode).toBe('assign');
        expect(signals).toContain('busy=assign из поля op_xo_busy_mode');
    });

    it('мусор в поле — не пусто: для безопасности обход (skip)', () => {
        const { data } = resolve(
            {},
            { ...CARD, UF_CRM_OP_XO_BUSY_MODE: 'yes' },
        );
        expect(data?.busyMode).toBe('skip');
    });

    it('устаревший skipBusy=Y — это busy=skip; busy в запросе главнее', () => {
        expect(
            resolve({ skipBusy: EnumColdCallSkipBusy.Y }).data?.busyMode,
        ).toBe('skip');
        expect(
            resolve({ skipBusy: EnumColdCallSkipBusy.N }).data?.busyMode,
        ).toBeNull();
        expect(
            resolve({ skipBusy: EnumColdCallSkipBusy.Y, busy: 'assign' }).data
                ?.busyMode,
        ).toBe('assign');
    });

    it('take: из запроса — force=Y, даже рядом с force=N; из поля — только если запрос про force молчит', () => {
        const bothInQuery = resolve({
            busy: 'take',
            force: EnumColdCallForce.N,
        });
        expect(bothInQuery.data?.force).toBe(EnumColdCallForce.Y);
        expect(bothInQuery.signals).toContain('force=Y — из busy=take');

        const fromCard = resolve(
            {},
            {
                ...CARD,
                UF_CRM_OP_XO_BUSY_MODE: 'take',
                UF_CRM_OP_XO_IS_FORCE: '0',
            },
        );
        expect(fromCard.data?.force).toBe(EnumColdCallForce.Y);

        // Поле говорит take, запрос явно force=N — запрос главнее поля.
        const cardVsQuery = resolve(
            { force: EnumColdCallForce.N },
            { ...CARD, UF_CRM_OP_XO_BUSY_MODE: 'take' },
        );
        expect(cardVsQuery.data?.force).toBe(EnumColdCallForce.N);
        expect(cardVsQuery.data?.busyMode).toBe('take');
        expect(cardVsQuery.signals).toContain(
            'busy=take из поля не перебивает явный force=N из запроса',
        );
    });

    it('skip и assign force не меняют — его решает прежняя цепочка', () => {
        expect(
            resolve({ busy: 'skip', force: EnumColdCallForce.Y }).data?.force,
        ).toBe(EnumColdCallForce.Y);
        expect(resolve({ busy: 'assign' }).data?.force).toBe(
            EnumColdCallForce.N,
        );
    });
});

describe('resolveColdCallData — нераспознанное значение поля «клиент в работе»', () => {
    it('читается как skip, в сигналах — что было в поле', () => {
        const { data, signals } = resolve(
            {},
            { ...CARD, UF_CRM_OP_XO_BUSY_MODE: 'обойти' },
        );
        expect(data?.busyMode).toBe('skip');
        expect(signals.join('; ')).toContain('неизвестное значение «обойти»');
    });
});
