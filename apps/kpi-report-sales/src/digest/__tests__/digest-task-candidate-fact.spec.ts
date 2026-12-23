import { ETimeZone } from '@lib/shared/lib/date';
import { kpiTaskFactRowOf } from '../../task-store/lib/task-store-row.mapper';
import {
    digestTaskCandidateOf,
    digestTaskCandidateOfFact,
} from '../lib/digest-task-candidate.mapper';

const TZ = ETimeZone.EUROPE_MOSCOW;

/** Строка tasks.task.list (camelCase) — общая для Битрикса и базы. */
const row = (patch: Record<string, unknown>): Record<string, unknown> => ({
    id: '501',
    groupId: '89',
    responsibleId: '12',
    title: 'Позвонить клиенту',
    ufCrmTask: ['CO_77'],
    createdDate: '2026-12-01T10:00:00+03:00',
    deadline: '2026-12-23T18:00:00+03:00',
    closedDate: null,
    changedDate: '2026-12-23T09:00:00+03:00',
    realStatus: '2',
    ...patch,
});

const fromStore = (raw: Record<string, unknown>) => {
    const fact = kpiTaskFactRowOf(raw, TZ);
    if (!fact) throw new Error('строка не разобралась');
    return digestTaskCandidateOfFact(fact);
};

describe('digestTaskCandidateOfFact: кандидат из базы = кандидат из Битрикса (кроме текстов)', () => {
    it.each([
        ['открыта', {}],
        [
            'закрыта с датой закрытия',
            { realStatus: '5', closedDate: '2026-12-23T12:00:00+03:00' },
        ],
        [
            'ждёт контроля без даты закрытия — момент изменения',
            { realStatus: '4', closedDate: '' },
        ],
        [
            'переоткрыта, дата закрытия осталась — не берётся',
            { realStatus: '3', closedDate: '2026-12-22T12:00:00+03:00' },
        ],
        ['без срока', { deadline: '' }],
    ])('%s', (_name, patch) => {
        const raw = row(patch);
        const bitrix = digestTaskCandidateOf(raw, 12, TZ);
        expect(fromStore(raw)).toEqual({ ...bitrix, title: '', crm: [] });
    });

    it('в базе нет названий и привязок CRM — пустые', () => {
        expect(fromStore(row({}))).toEqual(
            expect.objectContaining({ title: '', crm: [] }),
        );
    });
});
