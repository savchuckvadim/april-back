import {
    CONVERSATION_RECORD_TYPE,
    readConversationRecordResult,
} from '@lib/call-lib';
import type { AgentCallAnalysisDto } from '../../../agent-gate/dto/agent-analysis-request.dto';
import { earlyRecordsOf, mainRowOf, orderOf } from '../conversation-early.util';
import { buildConversationRecordRecord } from '../conversation-record-ais.util';
import {
    buildConversationReplacementRecord,
    classifierCallTypeOf,
} from '../conversation-replacement.record';
import { conversationRecordResult } from '../conversation-result.util';
import {
    conversationRows,
    makeResolution,
} from './conversation-analysis.fixture';
import { DOMAIN } from './conversation-source.fixture';

describe('buildConversationRecordRecord (пометка ранней записи)', () => {
    const row = conversationRows(2)[0];

    it('тип, статус и привязка — как у записей разбора этой расшифровки', () => {
        const record = buildConversationRecordRecord(row, 2, 1);

        expect(record).toMatchObject({
            type: CONVERSATION_RECORD_TYPE,
            status: 'done',
            domain: DOMAIN,
            activity_id: '501',
            entity_type: 'deal',
            entity_id: 9001,
            user_id: 17,
            transcription_id: '1',
        });
    });

    it('в user_result — главная запись и номер, читается готовой функцией', () => {
        const record = buildConversationRecordRecord(row, 2, 1);

        expect(readConversationRecordResult(record.user_result)).toEqual({
            mainTranscriptionId: 2,
            order: 1,
        });
    });

    it('у строки нет менеджера и сущности — этих полей в записи нет', () => {
        const record = buildConversationRecordRecord(
            { ...row, userId: null, entityId: null, entityType: null },
            2,
            1,
        );

        expect(record.user_id).toBeUndefined();
        expect(record.entity_id).toBeUndefined();
        expect(record.entity_type).toBeUndefined();
    });
});

describe('buildConversationReplacementRecord', () => {
    const row = conversationRows(2)[1];
    const old = {
        id: '70',
        report_item_id: '500',
        activity_id: '502',
        entity_type: 'deal',
        entity_id: 9001,
        user_id: 17,
    };
    const dto = { callType: 'cold', summary: 'итог' } as AgentCallAnalysisDto;

    it('reanalysisOf — id прежнего разбора; карточка и владелец прежней записи; поля карточки ещё не переписаны', () => {
        const record = buildConversationReplacementRecord({
            row,
            old: old as never,
            agentName: 'call-report-analyzer',
            dto,
            classifierCallType: 'presentation',
            usage: { tokens_count: 10, price: 1 },
        });

        expect(record).toMatchObject({
            type: 'agent-analysis',
            provider: 'call-report-analyzer',
            report_item_id: '500',
            in_report: false,
            activity_id: '502',
            user_id: 17,
            tokens_count: 10,
            transcription_id: '2',
        });
        expect(record.user_result).toMatchObject({
            reanalysisOf: '70',
            classifierCallType: 'presentation',
            classifierMismatch: true,
        });
    });

    it('у прежней записи нет карточки — карточки нет и у новой', () => {
        const record = buildConversationReplacementRecord({
            row,
            old: { ...old, report_item_id: '' } as never,
            agentName: 'call-report-analyzer',
            dto,
            classifierCallType: null,
            usage: {},
        });

        expect(record.report_item_id).toBeUndefined();
        expect(record.user_result).toMatchObject({ classifierMismatch: false });
    });
});

describe('classifierCallTypeOf', () => {
    it('берётся действующая (последняя) классификация', () => {
        const records = [
            { id: '5', type: 'call-classify', result: 'cold' },
            { id: '9', type: 'call-classify', result: 'presentation' },
            { id: '8', type: 'agent-analysis', result: 'итог' },
        ];

        expect(classifierCallTypeOf(records as never)).toBe('presentation');
    });

    it('замещённая классификация и пустой результат не берутся', () => {
        const records = [
            {
                id: '9',
                type: 'call-classify',
                result: 'presentation',
                status: 'superseded',
            },
            { id: '5', type: 'call-classify', result: '' },
        ];

        expect(classifierCallTypeOf(records as never)).toBeNull();
        expect(classifierCallTypeOf([])).toBeNull();
    });
});

describe('ранние записи и главная запись разговора', () => {
    const resolution = makeResolution(conversationRows(3));

    it('главная — последняя запись', () => {
        expect(mainRowOf(resolution)?.id).toBe('3');
    });

    it('ранние — все, кроме главной, с порядковыми номерами', () => {
        expect(
            earlyRecordsOf(resolution).map(item => [item.row.id, item.order]),
        ).toEqual([
            ['1', 1],
            ['2', 2],
        ]);
    });

    it('номер записи берётся из мест склейки, а нет там — по позиции в списке строк', () => {
        expect(orderOf(resolution, '2')).toBe(2);
        const withoutPlacements = {
            ...resolution,
            source: { ...resolution.source, conversation: null },
        };

        expect(orderOf(withoutPlacements, '3')).toBe(3);
        expect(orderOf(withoutPlacements, '77')).toBe(1);
    });
});

describe('conversationRecordResult', () => {
    it('признак остановки и ничего не посчитано', () => {
        expect(conversationRecordResult('1', 'yandex', '2')).toEqual({
            transcriptionId: '1',
            provider: 'yandex',
            resumeSaved: false,
            recomendationSaved: false,
            callType: null,
            conversationRecord: { mainTranscriptionId: '2' },
        });
    });
});
