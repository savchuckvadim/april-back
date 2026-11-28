import {
    CONVERSATION_QUERY as QUERY,
    analysisRecord,
    classifier,
    earlyMarker,
    makeDataService as makeService,
    mainAnalysis,
    placement,
    transcriptionRow,
    twoRecordConversation,
} from './analytics-conversation.fixture';

describe('CallReportAnalyticsDataService.loadLite — разговор из нескольких записей', () => {
    it('обычный звонок: строка прежняя, поля conversation нет, earlyRecords пуст', async () => {
        const service = makeService({
            lite: [transcriptionRow('5', '7', '600')],
            ai: [analysisRecord('5', { callType: 'cold', weightedScore: 50 })],
        });

        const dataset = await service.loadLite(QUERY);

        expect(dataset.rows).toHaveLength(1);
        expect(dataset.rows[0].durationSec).toBe(600);
        expect(dataset.rows[0]).not.toHaveProperty('conversation');
        expect(dataset.earlyRecords).toEqual([]);
        expect(dataset.totalCalls).toBe(1);
    });

    it('главная запись: conversation и длительность всего разговора', async () => {
        const service = makeService(twoRecordConversation());

        const { rows } = await service.loadLite(QUERY);

        const main = rows.find(row => row.transcriptionId === '2');
        expect(main?.durationSec).toBe(840);
        expect(main?.conversation).toEqual({
            records: 2,
            ownDurationSec: 120,
        });
        expect(main?.analysisPresent).toBe(true);
        expect(main?.score).toBe(64);
    });

    it('ранняя запись не в rows, а в earlyRecords с номером главной и порядком', async () => {
        const service = makeService(twoRecordConversation());

        const dataset = await service.loadLite(QUERY);

        expect(dataset.rows.map(row => row.transcriptionId)).toEqual(['2']);
        expect(dataset.earlyRecords).toEqual([
            {
                transcriptionId: '1',
                managerId: '7',
                callStartedAt: new Date('2026-11-10T10:00:00Z'),
                durationSec: 720,
                callType: 'presentation',
                mainTranscriptionId: '2',
                order: 1,
            },
        ]);
    });

    it('totalCalls считает звонки: ранние записи не в счёт', async () => {
        const service = makeService({
            ...twoRecordConversation(),
            lite: [
                ...twoRecordConversation().lite,
                transcriptionRow('3', '7', '300'),
            ],
        });

        const dataset = await service.loadLite(QUERY);

        expect(dataset.totalCalls).toBe(2);
        expect(dataset.rows).toHaveLength(2);
    });

    it('пометка главнее одиночного разбора: у ранней записи он остался действующим', async () => {
        const service = makeService({
            lite: twoRecordConversation().lite,
            ai: [
                ...twoRecordConversation().ai,
                analysisRecord('1', { callType: 'cold', weightedScore: 30 }),
            ],
        });

        const dataset = await service.loadLite(QUERY);

        expect(dataset.rows.map(row => row.transcriptionId)).toEqual(['2']);
        // Тип у ранней записи свой — из классификатора, а не из одиночного разбора.
        expect(dataset.earlyRecords?.[0].callType).toBe('presentation');
    });

    it('замещённая пометка раннюю запись ранней не делает', async () => {
        const service = makeService({
            lite: [transcriptionRow('1', '7', '720')],
            ai: [
                earlyMarker('1', 2, 1, { status: 'superseded' }),
                analysisRecord('1', { callType: 'cold', weightedScore: 40 }),
            ],
        });

        const dataset = await service.loadLite(QUERY);

        expect(dataset.rows.map(row => row.transcriptionId)).toEqual(['1']);
        expect(dataset.earlyRecords).toEqual([]);
    });

    it('замещённый разбор у ранней записи ранней её не делает без пометки', async () => {
        const service = makeService({
            lite: [transcriptionRow('1', '7', '720')],
            ai: [
                analysisRecord(
                    '1',
                    { callType: 'cold' },
                    { status: 'superseded' },
                ),
            ],
        });

        const dataset = await service.loadLite(QUERY);

        expect(dataset.rows).toHaveLength(1);
        expect(dataset.rows[0].analysisPresent).toBe(false);
        expect(dataset.earlyRecords).toEqual([]);
    });

    it('блок с мусором или из одной записи — обычная строка', async () => {
        const service = makeService({
            lite: [
                transcriptionRow('1', '7', '100'),
                transcriptionRow('2', '7', '200'),
                transcriptionRow('3', '7', '300'),
            ],
            ai: [
                analysisRecord('1', {
                    callType: 'cold',
                    conversation: { records: 'не список' },
                }),
                analysisRecord('2', {
                    callType: 'cold',
                    conversation: { records: [placement(1, 2, 200)] },
                }),
                analysisRecord('3', {
                    callType: 'cold',
                    conversation: { records: [{ order: 1 }, null] },
                }),
            ],
        });

        const { rows } = await service.loadLite(QUERY);

        expect(rows.map(row => row.durationSec)).toEqual([100, 200, 300]);
        for (const row of rows) {
            expect(row).not.toHaveProperty('conversation');
        }
    });

    it('пометка на саму запись — запись остаётся звонком', async () => {
        const service = makeService({
            lite: [transcriptionRow('1', '7', '100')],
            ai: [earlyMarker('1', 1, 1)],
        });

        const dataset = await service.loadLite(QUERY);

        expect(dataset.rows).toHaveLength(1);
        expect(dataset.earlyRecords).toEqual([]);
    });

    it('порог минимальной длительности считается по всему разговору', async () => {
        const service = makeService(twoRecordConversation());

        const dataset = await service.loadLite({
            ...QUERY,
            minDurationSec: 300,
        });

        // Главная запись — 2 минуты, но разговор — 14: порог её не отсекает.
        expect(dataset.rows.map(row => row.transcriptionId)).toEqual(['2']);
        expect(dataset.totalCalls).toBe(1);
    });

    it('фильтр по менеджеру действует и на ранние записи', async () => {
        const service = makeService({
            lite: [
                ...twoRecordConversation().lite,
                transcriptionRow('3', '12', '90'),
                transcriptionRow('4', '12', '60'),
                transcriptionRow('5', null, '60'),
            ],
            ai: [
                ...twoRecordConversation().ai,
                earlyMarker('3', 4, 1),
                analysisRecord(
                    '4',
                    mainAnalysis([placement(1, 3, 90), placement(2, 4, 60)]),
                ),
                earlyMarker('5', 4, 2),
            ],
        });

        const dataset = await service.loadLite({
            ...QUERY,
            managerIds: ['12'],
        });

        expect(dataset.rows.map(row => row.transcriptionId)).toEqual(['4']);
        expect(dataset.earlyRecords?.map(row => row.transcriptionId)).toEqual([
            '3',
        ]);
        // Ранняя запись без менеджера в «без менеджера отброшено» не входит.
        expect(dataset.skippedNoManager).toBe(0);
    });

    it('фильтры длительности и типа к ранним записям не применяются', async () => {
        const service = makeService(twoRecordConversation());

        const dataset = await service.loadLite({
            ...QUERY,
            minDurationSec: 800,
            callType: 'presentation',
        });

        expect(dataset.rows).toHaveLength(1);
        expect(dataset.earlyRecords).toHaveLength(1);

        const none = await service.loadLite({ ...QUERY, callType: 'cold' });
        expect(none.rows).toEqual([]);
        expect(none.earlyRecords).toHaveLength(1);
    });

    it('главная запись в другом периоде: ранняя запись видна, звонков в периоде нет', async () => {
        // Главная запись в другом периоде: ранняя видна, звонков в периоде нет.
        const service = makeService({
            lite: [transcriptionRow('1', '7', '720')],
            ai: [classifier('1', 'cold'), earlyMarker('1', 2, 1)],
        });

        const dataset = await service.loadLite(QUERY);

        expect(dataset.rows).toEqual([]);
        expect(dataset.totalCalls).toBe(0);
        expect(dataset.earlyRecords).toHaveLength(1);
        expect(dataset.earlyRecords?.[0].callType).toBe('cold');
    });

    it('разбор главной берётся действующий: замещённый блок не читается', async () => {
        const service = makeService({
            lite: [transcriptionRow('2', '7', '120')],
            ai: [
                analysisRecord(
                    '2',
                    mainAnalysis([placement(1, 1, 720), placement(2, 2, 120)]),
                    { id: '10', status: 'superseded' },
                ),
                analysisRecord('2', { callType: 'cold' }, { id: '11' }),
            ],
        });

        const { rows } = await service.loadLite(QUERY);

        expect(rows[0].durationSec).toBe(120);
        expect(rows[0]).not.toHaveProperty('conversation');
    });
});
