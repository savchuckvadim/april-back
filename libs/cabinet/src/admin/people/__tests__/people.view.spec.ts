import { buildPeople, type PeopleFacts, type PersonView } from '../people.view';
import { binding, employee, lists, member, REVOKED_AT } from './people.fixture';

const facts = (patch: Partial<PeopleFacts> = {}): PeopleFacts => ({
    employees: [],
    members: [],
    bindings: [],
    lists: lists(),
    hasPassword: () => false,
    ...patch,
});

const keysOf = (people: readonly PersonView[]): string[] =>
    people.map(person => person.key);

describe('buildPeople: одна строка на человека', () => {
    it('сотрудник без учётки — не заведён', () => {
        const [person] = buildPeople(
            facts({
                employees: [
                    employee(7, {
                        name: 'Смирнова Анна',
                        position: 'Менеджер',
                        departments: ['Отдел продаж'],
                        email: 'anna@company.ru',
                    }),
                ],
            }),
        );
        expect(person).toEqual({
            key: 'bx:7',
            bitrixUserId: '7',
            employee: {
                name: 'Смирнова Анна',
                position: 'Менеджер',
                departments: ['Отдел продаж'],
                email: 'anna@company.ru',
            },
            member: null,
            telegram: [],
            lists: [],
            status: 'none',
        });
    });

    it('сотрудник, его учётка, списки и Telegram сходятся в одну строку', () => {
        const people = buildPeople(
            facts({
                employees: [employee(7)],
                members: [
                    member(1, {
                        role: 'director',
                        bitrixUserId: '7',
                        user: { email_verified_at: new Date() },
                    }),
                ],
                bindings: [
                    binding('b-1', {
                        bitrixUserId: '7',
                        telegramUsername: 'anna',
                    }),
                    binding('b-2', { userId: 1n, displayName: 'Анна' }),
                    binding('b-3', { bitrixUserId: '8' }),
                ],
                lists: lists({ part_op: ['5', '7'], deal_audit: ['7'] }),
                hasPassword: () => true,
            }),
        );
        const person = people.find(({ key }) => key === 'bx:7');
        expect(person).toMatchObject({
            status: 'active',
            lists: ['part_op', 'deal_audit'],
            member: {
                id: 'm-1',
                email: 'user1@company.ru',
                firstName: 'Имя',
                lastName: 'Фамилия1',
                role: 'director',
                revoked: false,
                hasPassword: true,
                emailVerified: true,
            },
            telegram: [
                { bindingId: 'b-1', username: 'anna', displayName: null },
                { bindingId: 'b-2', username: null, displayName: 'Анна' },
            ],
        });
        expect(keysOf(people)).toEqual(['bx:7', 'bx:5']);
    });

    it('учётка без связи — отдельной строкой со своим Telegram', () => {
        const people = buildPeople(
            facts({
                employees: [employee(7)],
                members: [member(1)],
                bindings: [binding('b-1', { userId: 1n })],
            }),
        );
        expect(keysOf(people)).toEqual(['member:m-1', 'bx:7']);
        expect(people[0]).toMatchObject({
            bitrixUserId: null,
            employee: null,
            status: 'active',
            telegram: [{ bindingId: 'b-1' }],
        });
    });

    it('ID из списка, которого в Битриксе нет, видно отдельной строкой', () => {
        const people = buildPeople(
            facts({
                employees: [employee(7)],
                lists: lists({ part_os: ['99'], calls_rop: ['99', '7'] }),
            }),
        );
        expect(keysOf(people)).toEqual(['bx:7', 'bx:99']);
        expect(people[1]).toMatchObject({
            employee: null,
            member: null,
            status: 'none',
            lists: ['part_os', 'calls_rop'],
        });
    });

    it('две действующие учётки на одного: первая — в строке сотрудника, вторая не теряется', () => {
        const people = buildPeople(
            facts({
                employees: [employee(7)],
                members: [
                    member(1, { bitrixUserId: '7' }),
                    member(2, { bitrixUserId: '7' }),
                ],
                lists: lists({ part_op: ['7'] }),
            }),
        );
        expect(keysOf(people)).toEqual(['bx:7', 'member:m-2']);
        expect(people[0]).toMatchObject({
            member: { id: 'm-1' },
            lists: ['part_op'],
        });
        expect(people[1]).toMatchObject({
            bitrixUserId: '7',
            employee: { name: 'Сотрудник 7' },
            member: { id: 'm-2' },
            lists: [],
        });
    });

    it('действующая учётка главнее заявки и снятой', () => {
        const [person, ...rest] = buildPeople(
            facts({
                members: [
                    member(1, { bitrixUserId: '7', revokedAt: REVOKED_AT }),
                    member(2, { bitrixUserId: '7', role: 'pending' }),
                    member(3, { bitrixUserId: '7' }),
                ],
            }),
        );
        expect(person).toMatchObject({ key: 'bx:7', member: { id: 'm-3' } });
        expect(rest.map(({ key, status }) => [key, status])).toEqual([
            ['member:m-2', 'request'],
            ['member:m-1', 'revoked'],
        ]);
    });

    it('Битрикс не ответил — остаются учётки и люди из списков', () => {
        const people = buildPeople(
            facts({
                members: [member(1, { bitrixUserId: '7' }), member(2)],
                lists: lists({ period_digest: ['8'] }),
            }),
        );
        expect(keysOf(people)).toEqual(['bx:7', 'member:m-2', 'bx:8']);
        expect(people.every(person => person.employee === null)).toBe(true);
    });

    it('порядок: владелец, заведённые, заявки, не заведённые, без сотрудника, снятые', () => {
        const people = buildPeople(
            facts({
                employees: [3, 1, 2, 4, 5].map(id => employee(id)),
                members: [
                    member(1, { bitrixUserId: '1' }),
                    member(2, { bitrixUserId: '2', role: 'owner' }),
                    member(3, { bitrixUserId: '3', revokedAt: REVOKED_AT }),
                    member(4, { role: 'pending' }),
                    member(5, { role: 'director' }),
                ],
                lists: lists({ part_tmc: ['99'] }),
            }),
        );
        expect(people.map(({ key, status }) => [key, status])).toEqual([
            ['bx:2', 'active'],
            ['bx:1', 'active'],
            ['member:m-5', 'active'],
            ['member:m-4', 'request'],
            ['bx:4', 'none'],
            ['bx:5', 'none'],
            ['bx:99', 'none'],
            ['bx:3', 'revoked'],
        ]);
    });
});
