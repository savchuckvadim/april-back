import {
    AGENT_ANALYSIS_TYPE,
    CALL_CLASSIFY_TYPE,
    CONVERSATION_RECORD_TYPE,
} from '@lib/call-lib/ai/ai-record-types.const';
import {
    conversationDurationSec,
    isEarlyConversationRecord,
} from '../audit/ai-analytics-audit.conversation';
import {
    AuditAiRow,
    AuditTranscriptionRow,
    buildAuditRow,
    buildAuditRows,
    latestAiByTranscription,
} from '../audit/ai-analytics-audit.load';

const TZ = 'UTC';
const OPTIONS = { domain: 'x', months: ['2026-11'], timeZone: TZ };

const transcription = (
    id: bigint,
    duration: string | null,
): AuditTranscriptionRow => ({
    id,
    userId: '7',
    duration,
    callStartedAt: new Date('2026-11-10T10:00:00Z'),
    createdAt: new Date('2026-11-10T10:30:00Z'),
});

const aiRow = (
    id: bigint,
    transcriptionId: bigint,
    type: string,
    userResult: unknown,
    status: string | null = 'done',
): AuditAiRow => ({
    id,
    transcriptionId,
    type,
    status,
    result: null,
    userResult,
});

const block = (...durations: number[]) => ({
    callType: 'presentation',
    agentVersion: 'v2',
    conversation: {
        records: durations.map((durationSec, index) => ({
            order: index + 1,
            transcriptionId: index + 1,
            activityId: null,
            offsetSec: 0,
            durationSec,
            gapSec: index === 0 ? null : 30,
        })),
    },
});

describe('аудит: замещённый разбор', () => {
    it('замещённая запись с большим id не берётся — остаётся действующая', () => {
        const map = latestAiByTranscription([
            aiRow(10n, 1n, AGENT_ANALYSIS_TYPE, { callType: 'cold' }),
            aiRow(
                12n,
                1n,
                AGENT_ANALYSIS_TYPE,
                { callType: 'call' },
                'superseded',
            ),
        ]);
        expect(map.get('1')?.get(AGENT_ANALYSIS_TYPE)?.id).toBe(10n);
    });

    it('среди действующих — запись с наибольшим id', () => {
        const map = latestAiByTranscription([
            aiRow(11n, 1n, AGENT_ANALYSIS_TYPE, { callType: 'a' }),
            aiRow(13n, 1n, AGENT_ANALYSIS_TYPE, { callType: 'b' }),
            aiRow(
                12n,
                1n,
                AGENT_ANALYSIS_TYPE,
                { callType: 'c' },
                'superseded',
            ),
        ]);
        expect(map.get('1')?.get(AGENT_ANALYSIS_TYPE)?.id).toBe(13n);
    });

    it('у записи без статуса (старая форма строки) разбор считается действующим', () => {
        const row: AuditAiRow = {
            id: 5n,
            transcriptionId: 1n,
            type: AGENT_ANALYSIS_TYPE,
            result: null,
            userResult: { callType: 'cold' },
        };
        expect(
            latestAiByTranscription([row]).get('1')?.get(AGENT_ANALYSIS_TYPE),
        ).toBe(row);
    });

    it('остался один замещённый разбор — звонок считается без разбора', () => {
        const rows = buildAuditRows(
            [transcription(1n, '600')],
            [
                aiRow(
                    10n,
                    1n,
                    AGENT_ANALYSIS_TYPE,
                    { callType: 'cold', agentVersion: 'v2' },
                    'superseded',
                ),
                aiRow(11n, 1n, CALL_CLASSIFY_TYPE, { callType: 'cold' }),
            ],
            OPTIONS,
        ).rows;
        expect(rows).toHaveLength(1);
        expect(rows[0].analysisPresent).toBe(false);
        expect(rows[0].fields).toBeNull();
    });
});

describe('аудит: разговор из нескольких записей', () => {
    const marker = (
        id: bigint,
        transcriptionId: bigint,
        main: number,
        status: string | null = 'done',
    ) =>
        aiRow(
            id,
            transcriptionId,
            CONVERSATION_RECORD_TYPE,
            { mainTranscriptionId: main, order: 1 },
            status,
        );

    it('ранняя запись в выборку аудита не идёт и в «вне окна» не считается', () => {
        const result = buildAuditRows(
            [transcription(1n, '720'), transcription(2n, '120')],
            [
                marker(5n, 1n, 2),
                aiRow(
                    6n,
                    1n,
                    AGENT_ANALYSIS_TYPE,
                    { callType: 'cold' },
                    'superseded',
                ),
                aiRow(7n, 2n, AGENT_ANALYSIS_TYPE, block(720, 120)),
            ],
            OPTIONS,
        );
        expect(result.rows.map(row => row.transcriptionId)).toEqual(['2']);
        expect(result.outsideWindow).toBe(0);
    });

    it('пометка главнее одиночного разбора, оставшегося действующим', () => {
        const result = buildAuditRows(
            [transcription(1n, '720')],
            [
                marker(5n, 1n, 2),
                aiRow(6n, 1n, AGENT_ANALYSIS_TYPE, {
                    callType: 'cold',
                    agentVersion: 'v2',
                }),
            ],
            OPTIONS,
        );
        expect(result.rows).toEqual([]);
    });

    it('главная запись — один звонок на весь разговор (12 + 2 минуты)', () => {
        const [row] = buildAuditRows(
            [transcription(2n, '120')],
            [aiRow(7n, 2n, AGENT_ANALYSIS_TYPE, block(720, 120))],
            OPTIONS,
        ).rows;
        expect(row.durationSec).toBe(840);
        expect(row.analysisPresent).toBe(true);
    });

    it('замещённая пометка запись ранней не делает', () => {
        const rows = buildAuditRows(
            [transcription(1n, '720')],
            [
                marker(5n, 1n, 2, 'superseded'),
                aiRow(6n, 1n, AGENT_ANALYSIS_TYPE, {
                    callType: 'cold',
                    agentVersion: 'v2',
                }),
            ],
            OPTIONS,
        ).rows;
        expect(rows.map(row => row.transcriptionId)).toEqual(['1']);
    });

    it('пометка на саму запись и нечитаемая пометка — запись остаётся звонком', () => {
        const byType = (userResult: unknown) =>
            new Map([
                [
                    CONVERSATION_RECORD_TYPE,
                    aiRow(5n, 1n, CONVERSATION_RECORD_TYPE, userResult),
                ],
            ]);
        expect(
            isEarlyConversationRecord(
                '1',
                byType({ mainTranscriptionId: 1, order: 1 }),
            ),
        ).toBe(false);
        expect(isEarlyConversationRecord('1', byType('мусор'))).toBe(false);
        expect(isEarlyConversationRecord('1', byType({ order: 1 }))).toBe(
            false,
        );
        expect(isEarlyConversationRecord('1', undefined)).toBe(false);
        expect(
            isEarlyConversationRecord(
                '1',
                byType({ mainTranscriptionId: 2, order: 1 }),
            ),
        ).toBe(true);
    });

    it('блок с мусором или из одной записи — длительность самой записи', () => {
        expect(conversationDurationSec(undefined)).toBeNull();
        expect(
            conversationDurationSec(
                aiRow(1n, 1n, AGENT_ANALYSIS_TYPE, {
                    conversation: { records: 'x' },
                }),
            ),
        ).toBeNull();
        expect(
            conversationDurationSec(
                aiRow(1n, 1n, AGENT_ANALYSIS_TYPE, block(100)),
            ),
        ).toBeNull();
        const row = buildAuditRow(
            transcription(1n, '100'),
            new Map([
                [
                    AGENT_ANALYSIS_TYPE,
                    aiRow(1n, 1n, AGENT_ANALYSIS_TYPE, block(100)),
                ],
            ]),
            TZ,
        );
        expect(row?.durationSec).toBe(100);
    });
});
