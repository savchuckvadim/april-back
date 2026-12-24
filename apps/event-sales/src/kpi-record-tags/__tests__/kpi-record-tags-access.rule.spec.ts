import { EBxDepartmentHeadType } from '@lib/bx-department/dto/bx-department-structure.dto';
import {
    kpiRecordTagsAccess,
    type KpiRecordTagsAccessFacts,
} from '../lib/kpi-record-tags-access.rule';

/**
 * Права «Изменить признаки» (решения владельца 21.12.2026): менеджер —
 * свои записи 72 часа от создания, руководитель над сотрудником —
 * всегда, суперпользователь — всегда. Не прочитали структуру — «не
 * удалось проверить», а не «нельзя».
 */
const CREATED = new Date('2026-12-18T09:00:00.000Z');
const HOUR = 60 * 60 * 1000;

const facts = (
    over: Partial<KpiRecordTagsAccessFacts> = {},
): KpiRecordTagsAccessFacts => ({
    requesterId: 10,
    responsibleId: 10,
    createdAt: CREATED,
    now: new Date(CREATED.getTime() + 24 * HOUR),
    isSuperUser: false,
    head: { headOf: null, subordinateIds: [] },
    ...over,
});

describe('kpiRecordTagsAccess', () => {
    it('сам менеджер в пределах 72 часов — можно, срок до создания + 72 ч', () => {
        const access = kpiRecordTagsAccess(facts());

        expect(access).toEqual({
            allowed: true,
            role: 'self',
            editableUntil: new Date(CREATED.getTime() + 72 * HOUR),
        });
    });

    it('ровно 72 часа — ещё можно; позже — «срок правки 3 дня»', () => {
        expect(
            kpiRecordTagsAccess(
                facts({ now: new Date(CREATED.getTime() + 72 * HOUR) }),
            ).allowed,
        ).toBe(true);
        expect(
            kpiRecordTagsAccess(
                facts({ now: new Date(CREATED.getTime() + 73 * HOUR) }),
            ),
        ).toMatchObject({ allowed: false, reason: 'selfExpired' });
    });

    it('руководитель над сотрудником — всегда, без срока', () => {
        const access = kpiRecordTagsAccess(
            facts({
                requesterId: 1,
                responsibleId: 10,
                now: new Date(CREATED.getTime() + 300 * 24 * HOUR),
                head: {
                    headOf: EBxDepartmentHeadType.group,
                    subordinateIds: [10, 11],
                },
            }),
        );

        expect(access).toEqual({
            allowed: true,
            role: 'head',
            editableUntil: null,
        });
    });

    it('руководитель — и свои записи после 72 часов', () => {
        expect(
            kpiRecordTagsAccess(
                facts({
                    now: new Date(CREATED.getTime() + 100 * HOUR),
                    head: {
                        headOf: EBxDepartmentHeadType.op,
                        subordinateIds: [],
                    },
                }),
            ),
        ).toMatchObject({ allowed: true, role: 'head' });
    });

    it('руководитель над чужим сотрудником — «запись другого сотрудника»', () => {
        expect(
            kpiRecordTagsAccess(
                facts({
                    requesterId: 1,
                    responsibleId: 99,
                    head: {
                        headOf: EBxDepartmentHeadType.op,
                        subordinateIds: [10],
                    },
                }),
            ),
        ).toMatchObject({ allowed: false, reason: 'foreign' });
    });

    it('видимость рядового по настройке (headOf нет) руководителем не делает', () => {
        expect(
            kpiRecordTagsAccess(
                facts({
                    requesterId: 1,
                    responsibleId: 10,
                    head: { headOf: null, subordinateIds: [10] },
                }),
            ),
        ).toMatchObject({ allowed: false, reason: 'foreign' });
    });

    it('суперпользователь — всегда, даже без структуры', () => {
        expect(
            kpiRecordTagsAccess(
                facts({
                    requesterId: 1,
                    responsibleId: 99,
                    isSuperUser: true,
                    head: null,
                }),
            ),
        ).toEqual({ allowed: true, role: 'superuser', editableUntil: null });
    });

    it('сбой структуры: своя свежая запись — можно, чужая — «не удалось проверить»', () => {
        expect(kpiRecordTagsAccess(facts({ head: null })).allowed).toBe(true);
        expect(
            kpiRecordTagsAccess(
                facts({ requesterId: 1, responsibleId: 99, head: null }),
            ),
        ).toMatchObject({ allowed: false, reason: 'unavailable' });
    });

    it('статус суперпользователя не проверен — чужая запись «не удалось проверить»', () => {
        expect(
            kpiRecordTagsAccess(
                facts({ requesterId: 1, responsibleId: 99, isSuperUser: null }),
            ),
        ).toMatchObject({ allowed: false, reason: 'unavailable' });
    });

    it('дата создания не прочитана — своя запись «не удалось проверить»', () => {
        expect(kpiRecordTagsAccess(facts({ createdAt: null }))).toMatchObject({
            allowed: false,
            reason: 'unavailable',
        });
    });
});
