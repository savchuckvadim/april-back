import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
    COLD_CALL_FORCE_DEFAULT,
    ColdCallQueryDto,
    EnumColdCallEntityType,
    EnumColdCallForce,
    EnumColdCallIsTmc,
    EnumColdCallSkipBusy,
} from './cold.dto';
import { isForcedColdCall, toColdCallData } from '../lib/cold-call-data';
import { XO_BUSY_MODES } from '@lib/portal-lib/pbx/pbx-lead-request/type/pbx-xo-event.enum';

/**
 * Флаг `force` хука v2: необязателен, принимает только Y/N, дефолт — N
 * («чужую работу молча не отбираем», решение владельца 02.09.2026).
 */
const base = {
    entityType: EnumColdCallEntityType.DEAL,
    entityId: '500',
    responsible: 'user_447',
    created: 'user_1',
    deadline: '05.09.2026 11:00:00',
    name: 'ООО Ромашка',
    isTmc: EnumColdCallIsTmc.N,
};

describe('ColdCallQueryDto.force', () => {
    it('без force валиден (старые вызовы не ломаются)', async () => {
        const dto = plainToInstance(ColdCallQueryDto, base);
        expect(await validate(dto)).toHaveLength(0);
    });

    it.each([EnumColdCallForce.Y, EnumColdCallForce.N])(
        'force=%s валиден',
        async force => {
            const dto = plainToInstance(ColdCallQueryDto, { ...base, force });
            expect(await validate(dto)).toHaveLength(0);
        },
    );

    it('force вне Y/N — ошибка валидации', async () => {
        const dto = plainToInstance(ColdCallQueryDto, { ...base, force: 'X' });
        const errors = await validate(dto);
        expect(errors.map(e => e.property)).toEqual(['force']);
    });
});

describe('toColdCallData', () => {
    /*
     * Дефолт force СДВИНУТ с границы в resolveColdCallData: на границе
     * «робот не сказал» обязано отличаться от «робот сказал N», иначе поле
     * карточки op_xo_is_force уже никогда не спросить. Поведение при этом
     * не изменилось — isForcedColdCall по-прежнему читает undefined как N.
     */
    it('без force флаг остаётся пустым — дефолт применит резолвер', () => {
        const data = toColdCallData(plainToInstance(ColdCallQueryDto, base));
        expect(data.force).toBeUndefined();
    });

    it('пустой force трактуется как «не забирать» (дефолт N)', () => {
        const data = toColdCallData(plainToInstance(ColdCallQueryDto, base));
        expect(isForcedColdCall(data)).toBe(false);
        expect(COLD_CALL_FORCE_DEFAULT).toBe(EnumColdCallForce.N);
    });

    it('явный force=N сохраняется и отличим от пустого', () => {
        const data = toColdCallData(
            plainToInstance(ColdCallQueryDto, {
                ...base,
                force: EnumColdCallForce.N,
            }),
        );
        expect(data.force).toBe(EnumColdCallForce.N);
        expect(isForcedColdCall(data)).toBe(false);
    });

    it('force=Y сохраняется — режим «забрать клиента»', () => {
        const data = toColdCallData(
            plainToInstance(ColdCallQueryDto, {
                ...base,
                force: EnumColdCallForce.Y,
            }),
        );
        expect(isForcedColdCall(data)).toBe(true);
    });

    it('остальные поля хука переносятся как есть', () => {
        const data = toColdCallData(plainToInstance(ColdCallQueryDto, base));
        // user_<id> → число делает сам декоратор IsBxHookUserId при transform.
        expect(data).toEqual({
            ...base,
            responsible: 447,
            created: 1,
            // force не подставляется — см. комментарий выше.
            force: undefined,
        });
    });
});

/**
 * Флаг `skipBusy` (обход занятых клиентов, 16.12.2026): необязателен, только
 * Y/N, без него хук идёт как раньше.
 */
describe('ColdCallQueryDto.skipBusy', () => {
    it.each([EnumColdCallSkipBusy.Y, EnumColdCallSkipBusy.N])(
        'skipBusy=%s валиден',
        async skipBusy => {
            const dto = plainToInstance(ColdCallQueryDto, {
                ...base,
                skipBusy,
            });
            expect(await validate(dto)).toHaveLength(0);
        },
    );

    it('skipBusy вне Y/N — ошибка валидации', async () => {
        const dto = plainToInstance(ColdCallQueryDto, {
            ...base,
            skipBusy: '1',
        });
        const errors = await validate(dto);
        expect(errors.map(e => e.property)).toEqual(['skipBusy']);
    });

    it('не передан — в данных хука пусто, режим выключен', () => {
        const data = toColdCallData(plainToInstance(ColdCallQueryDto, base));
        expect(data.skipBusy).toBeUndefined();
        expect(data.busy).toBeUndefined();
    });

    it('skipBusy=Y доезжает до данных хука вместе с force', () => {
        const data = toColdCallData(
            plainToInstance(ColdCallQueryDto, {
                ...base,
                force: EnumColdCallForce.Y,
                skipBusy: EnumColdCallSkipBusy.Y,
            }),
        );
        expect(data.skipBusy).toBe(EnumColdCallSkipBusy.Y);
        expect(data.force).toBe(EnumColdCallForce.Y);
    });
});

/**
 * Параметр `busy` (режим «клиент в работе», 16.12.2026): take / skip / assign,
 * необязателен; без него режим читается из поля карточки, иначе решает force.
 */
describe('ColdCallQueryDto.busy', () => {
    it.each(XO_BUSY_MODES)(
        'busy=%s валиден и доезжает до данных хука',
        async busy => {
            const dto = plainToInstance(ColdCallQueryDto, { ...base, busy });
            expect(await validate(dto)).toHaveLength(0);
            expect(toColdCallData(dto).busy).toBe(busy);
        },
    );

    it('busy вне take/skip/assign — ошибка валидации', async () => {
        const dto = plainToInstance(ColdCallQueryDto, { ...base, busy: 'Y' });
        const errors = await validate(dto);
        expect(errors.map(e => e.property)).toEqual(['busy']);
    });

    it('busy и skipBusy вместе валидны — приоритет решает резолвер', async () => {
        const dto = plainToInstance(ColdCallQueryDto, {
            ...base,
            busy: 'assign',
            skipBusy: EnumColdCallSkipBusy.Y,
        });
        expect(await validate(dto)).toHaveLength(0);
        const data = toColdCallData(dto);
        expect(data.busy).toBe('assign');
        expect(data.skipBusy).toBe(EnumColdCallSkipBusy.Y);
    });
});

/** Робот Битрикса: регистр, пробелы и пустая переменная не должны ронять хук. */
describe('ColdCallQueryDto.busy — терпимость к роботу', () => {
    it('«Skip » читается как skip', async () => {
        const dto = plainToInstance(ColdCallQueryDto, {
            ...base,
            busy: ' Skip ',
        });
        expect(await validate(dto)).toHaveLength(0);
        expect(toColdCallData(dto).busy).toBe('skip');
    });

    it('пустой busy= — как не передан', async () => {
        const dto = plainToInstance(ColdCallQueryDto, { ...base, busy: '' });
        expect(await validate(dto)).toHaveLength(0);
        expect(toColdCallData(dto).busy).toBeUndefined();
    });
});
