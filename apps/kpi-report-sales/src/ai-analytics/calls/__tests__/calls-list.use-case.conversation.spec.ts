import type { CallPageLeadService, CallPageLinkService } from '@lib/call-lib';
import { CALL_VIEW_DEFAULTS } from '@lib/portal-lib/store/app-settings';
import type { PortalViewReader } from '../../../portal-view/portal-view.reader';
import type { RequesterAccess } from '../../domain/access/perimeter.util';
import type { CallClientTitlesService } from '../call-client-titles.service';
import type { CallListIndexLoader } from '../calls-list-index.loader';
import type { CallListPointsProvider } from '../calls-list-points.provider';
import { CallsListUseCase } from '../calls-list.use-case';
import type { CallListIndex } from '../calls-list.types';
import type { CallsListRequestDto } from '../dto/calls-list-request.dto';
import { indexOf, reviewOf, rowOf } from './calls-list.fixtures';

const DOMAIN = 'gsr.bitrix24.ru';
const LEADER: RequesterAccess = { role: 'op', visibleManagerIds: ['447'] };

const dtoOf = (
    fields: Partial<CallsListRequestDto> = {},
): CallsListRequestDto =>
    ({
        domain: DOMAIN,
        requesterUserId: '10',
        from: '2026-11-01',
        to: '2026-11-19',
        ...fields,
    }) as CallsListRequestDto;

/** Разговор из двух записей (№ 1 ранняя, № 3 главная) и обычный звонок № 2. */
const conversationIndex = (): CallListIndex =>
    indexOf(
        [
            rowOf('1', {
                aiScore: null,
                callType: 'presentation',
                durationSec: 720,
                startedAt: '2026-11-10T07:00:00.000Z',
                mainTranscriptionId: '3',
                recordOrder: 1,
            }),
            rowOf('3', {
                aiScore: 6.4,
                callType: 'presentation',
                durationSec: 840,
                startedAt: '2026-11-10T07:13:00.000Z',
                recordsCount: 2,
            }),
            rowOf('2', {
                aiScore: 8,
                callType: 'cold',
                startedAt: '2026-11-11T07:00:00.000Z',
            }),
        ],
        { '3': [reviewOf('10')] },
        { '447': 'Иванова Мария' },
    );

function harness(index: CallListIndex = conversationIndex()) {
    const loader = { load: jest.fn(() => Promise.resolve(index)) };
    const clients = {
        titlesFor: jest.fn((_d: string, ids: readonly string[]) =>
            Promise.resolve(new Map(ids.map(id => [id, `Клиент ${id}`]))),
        ),
    };
    const links = {
        urlsFor: jest.fn((_d: string, ids: readonly string[]) =>
            Promise.resolve(
                new Map(ids.map(id => [id, `https://site/call/${id}`])),
            ),
        ),
    };
    const leads = {
        urlsFor: jest.fn(
            (
                _d: string,
                ids: readonly string[],
                viewer: { userId: string; role: string },
            ) =>
                Promise.resolve(
                    new Map(
                        ids.map(id => [
                            id,
                            `https://site/call/${id}/lead/${viewer.role}-${viewer.userId}`,
                        ]),
                    ),
                ),
        ),
    };
    const useCase = new CallsListUseCase(
        loader as unknown as CallListIndexLoader,
        clients as unknown as CallClientTitlesService,
        links as unknown as CallPageLinkService,
        leads as unknown as CallPageLeadService,
        {
            forDomain: jest.fn(() =>
                Promise.resolve({ methodology: null, defs: [] }),
            ),
        } as unknown as CallListPointsProvider,
        {
            badgesMain: jest.fn(() => Promise.resolve(null)),
            callView: jest.fn(() => Promise.resolve({ ...CALL_VIEW_DEFAULTS })),
        } as unknown as PortalViewReader,
    );
    return { useCase, clients, leads };
}

describe('CallsListUseCase: разговор из нескольких записей', () => {
    it('главная запись — с числом записей; ранняя — с номером главной и порядком, без оценки и бейджей', async () => {
        const { useCase } = harness();

        const result = await useCase.execute(dtoOf(), LEADER);

        const byId = new Map(
            result.items.map(item => [item.transcriptionId, item]),
        );
        expect(byId.get('3')).toMatchObject({
            recordsCount: 2,
            durationSec: 840,
            aiScore: 6.4,
        });
        expect(byId.get('3')).not.toHaveProperty('mainTranscriptionId');
        expect(byId.get('1')).toMatchObject({
            mainTranscriptionId: '3',
            recordOrder: 1,
            aiScore: null,
            badges: [],
            callType: 'presentation',
            durationSec: 720,
        });
        expect(byId.get('1')).not.toHaveProperty('recordsCount');
        expect(byId.get('2')).not.toHaveProperty('recordsCount');
        expect(byId.get('2')).not.toHaveProperty('mainTranscriptionId');
    });

    it('ссылка ранней записи ведёт на страницу главной; на главную — одна ссылка', async () => {
        const { useCase, clients, leads } = harness();

        const result = await useCase.execute(dtoOf(), LEADER);

        const url = (id: string) =>
            result.items.find(item => item.transcriptionId === id)?.url;
        expect(url('1')).toBe('https://site/call/3/lead/leader-10');
        expect(url('3')).toBe('https://site/call/3/lead/leader-10');
        expect(url('2')).toBe('https://site/call/2/lead/leader-10');
        // Ссылки выпускаются по номерам звонков без повторов, клиенты — по записям.
        const [, linkIds] = leads.urlsFor.mock.calls[0];
        expect([...linkIds].sort()).toEqual(['2', '3']);
        expect(clients.titlesFor).toHaveBeenCalledWith(DOMAIN, ['2', '3', '1']);
    });

    it('итоговые числа: «всего» — число строк для листания, звонки — без ранних записей', async () => {
        const { useCase } = harness();

        const result = await useCase.execute(dtoOf(), LEADER);

        expect(result.total).toBe(3);
        expect(result.earlyRecordsTotal).toBe(1);
        expect(result.facets.managers).toEqual([
            { id: '447', name: 'Иванова Мария', count: 2 },
        ]);
        expect(result.facets.callTypes.map(type => type.count)).toEqual([1, 1]);
    });

    it('при фильтре по оценке ранние записи скрыты и в итог не входят', async () => {
        const { useCase } = harness();

        const result = await useCase.execute(dtoOf({ scoreMin: 1 }), LEADER);

        expect(result.items.map(item => item.transcriptionId)).toEqual([
            '2',
            '3',
        ]);
        expect(result.total).toBe(2);
        expect(result.earlyRecordsTotal).toBeUndefined();
    });

    it('при сортировке по оценке ранняя запись последняя', async () => {
        const { useCase } = harness();

        const result = await useCase.execute(
            dtoOf({ sort: 'score_desc' }),
            LEADER,
        );

        expect(result.items.map(item => item.transcriptionId)).toEqual([
            '2',
            '3',
            '1',
        ]);
    });

    it('выборка без разговоров: ответ без новых полей', async () => {
        const { useCase } = harness(
            indexOf(
                [rowOf('5', { aiScore: 5 })],
                {},
                { '447': 'Иванова Мария' },
            ),
        );

        const result = await useCase.execute(dtoOf(), LEADER);

        expect(result).not.toHaveProperty('earlyRecordsTotal');
        expect(JSON.parse(JSON.stringify(result.items[0]))).not.toHaveProperty(
            'recordsCount',
        );
        expect(JSON.parse(JSON.stringify(result.items[0]))).not.toHaveProperty(
            'mainTranscriptionId',
        );
    });
});
