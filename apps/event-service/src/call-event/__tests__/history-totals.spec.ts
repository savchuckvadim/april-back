import { OrkFieldResolver, OrkHistoryRowReader } from '../../ork-history';
import {
    orkHistoryList,
    orkRow,
} from '../../ork-history/__tests__/ork-history.fixture';
import { summarizeHistory } from '../lib/history-totals';

const reader = new OrkHistoryRowReader(new OrkFieldResolver(orkHistoryList()));

const done = (type: string, values = {}, items = {}) =>
    orkRow(
        { ork_event_action: 'ea_ork_done', ork_event_type: type, ...items },
        values,
    );

describe('итоги по строкам «ОРК История»', () => {
    it('состоявшееся обучение: счётчики, даты и кто проводил', () => {
        const totals = summarizeHistory(reader, [
            done(
                'et_ork_edu',
                {
                    ork_event_date: '01.06.2026 10:00:00',
                    responsible: '187',
                },
                {
                    event_communication: 'ec_ork_call',
                    ork_event_initiative: 'ei_ork_incoming',
                },
            ),
        ]);
        expect(totals).toMatchObject({
            done: 1,
            edus: 1,
            calls: 1,
            faces: 0,
            incoming: 1,
            outgoing: 0,
            lastCallDate: '01.06.2026 10:00:00',
            lastEduDate: '01.06.2026 10:00:00',
            eduBy: ['187'],
        });
    });

    it('сигналы: запланировано и отработано считаются отдельно', () => {
        const totals = summarizeHistory(reader, [
            orkRow({
                ork_event_action: 'ea_ork_plan',
                ork_event_type: 'et_ork_signal',
            }),
            orkRow({
                ork_event_action: 'ea_ork_plan',
                ork_event_type: 'et_ork_signal',
            }),
            done('et_ork_signal'),
        ]);
        expect(totals).toMatchObject({ signals: 2, doneSignals: 1, done: 1 });
    });

    it('план, перенос и несостоявшееся в счётчики не идут', () => {
        const totals = summarizeHistory(reader, [
            orkRow({
                ork_event_action: 'ea_ork_plan',
                ork_event_type: 'et_ork_edu',
            }),
            orkRow({
                ork_event_action: 'ea_ork_pound',
                ork_event_type: 'et_ork_edu',
            }),
        ]);
        expect(totals).toMatchObject({ done: 0, edus: 0, lastCallDate: '' });
    });

    it('последняя дата — самая поздняя, а не последняя по порядку', () => {
        const totals = summarizeHistory(reader, [
            done('et_ork_info', { ork_event_date: '12.06.2026 10:00:00' }),
            done('et_ork_info', { ork_event_date: '02.07.2026 09:00:00' }),
            done('et_ork_info', { ork_event_date: '30.06.2026 18:00:00' }),
        ]);
        expect(totals.lastCallDate).toBe('02.07.2026 09:00:00');
        expect(totals.lastEduDate).toBe('');
    });

    it('сотрудники — без повторов', () => {
        const totals = summarizeHistory(reader, [
            done('et_ork_presentation', { responsible: '10' }),
            done('et_ork_presentation', { responsible: '11' }),
            done('et_ork_presentation', { responsible: '10' }),
            done('et_ork_edu_first', { responsible: '12' }),
        ]);
        expect(totals.presentationBy).toEqual(['10', '11']);
        expect(totals.firstEduBy).toEqual(['12']);
        expect(totals.firstEdus).toBe(1);
    });

    it('строк нет — нули и пустые даты', () => {
        expect(summarizeHistory(reader, [])).toMatchObject({
            done: 0,
            lastCallDate: '',
            eduBy: [],
        });
    });
});
