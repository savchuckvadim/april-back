import type { Type } from '@nestjs/common';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { AddPeopleDto } from '../dto/people-add.dto';
import {
    ChangePersonDto,
    ChangePersonListsDto,
    TelegramLinkRequestDto,
} from '../dto/people-change.dto';

/** Тело проходит через те же правила, что и на сервере. */
const accept = async <T>(metatype: Type<T>, body: unknown): Promise<T> =>
    (await createGlobalValidationPipe().transform(body, {
        type: 'body',
        metatype,
    })) as T;

const PERSON = {
    email: 'anna@company.ru',
    firstName: 'Анна',
    lastName: 'Смирнова',
};

describe('тела ручек «Сотрудники портала»', () => {
    it('пачка доходит целиком; лишние поля отрезаются', async () => {
        const dto = await accept(AddPeopleDto, {
            people: [{ ...PERSON, bitrixUserId: '7', role: 'director', x: 1 }],
            letter: 'password',
        });
        expect({ ...dto.people[0] }).toEqual({
            ...PERSON,
            bitrixUserId: '7',
            role: 'director',
        });
    });

    it('битая почта пачку не отклоняет — о ней скажет итог по человеку', async () => {
        await expect(
            accept(AddPeopleDto, {
                people: [{ ...PERSON, email: 'не почта' }],
                letter: 'none',
            }),
        ).resolves.toBeInstanceOf(AddPeopleDto);
    });

    it('владельца и заявку при заведении не назначить, письмо — из трёх', async () => {
        for (const role of ['owner', 'pending']) {
            await expect(
                accept(AddPeopleDto, {
                    people: [{ ...PERSON, role }],
                    letter: 'none',
                }),
            ).rejects.toThrow();
        }
        await expect(
            accept(AddPeopleDto, { people: [PERSON], letter: 'sms' }),
        ).rejects.toThrow();
    });

    it('смена: null отвязывает, отсутствие — не меняет', async () => {
        const unlink = await accept(ChangePersonDto, { bitrixUserId: null });
        expect(unlink.bitrixUserId).toBeNull();
        const change = await accept(ChangePersonDto, { role: 'owner' });
        expect(change.role).toBe('owner');
        expect(change.bitrixUserId).toBeUndefined();
        for (const body of [{ role: 'pending' }, { bitrixUserId: 'abc' }]) {
            await expect(accept(ChangePersonDto, body)).rejects.toThrow();
        }
    });

    it('списки доходят как есть, ID — только число', async () => {
        const dto = await accept(ChangePersonListsDto, {
            bitrixUserId: '7',
            lists: { part_op: true, calls_rop: false },
        });
        expect(dto.lists).toEqual({ part_op: true, calls_rop: false });
        await expect(
            accept(ChangePersonListsDto, { bitrixUserId: '07', lists: {} }),
        ).rejects.toThrow();
    });

    it('Telegram: ID учётки — только uuid', async () => {
        await expect(
            accept(TelegramLinkRequestDto, { membershipId: 'm-1' }),
        ).rejects.toThrow();
    });
});
