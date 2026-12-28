import {
    EnumOrkEventAction,
    EnumOrkEventCommunication,
    EnumOrkEventInitiative,
    EnumOrkEventType,
    EnumOrkFieldCode,
} from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import {
    crmDateToPortalMs,
    OrkHistoryRow,
    OrkHistoryRowReader,
} from '../../ork-history';

/** Итоги по строкам «ОРК История»: что состоялось, когда и кто проводил. */
export interface HistoryTotals {
    done: number;
    incoming: number;
    outgoing: number;
    calls: number;
    faces: number;
    presentations: number;
    edus: number;
    firstEdus: number;
    /** Запланировано отработать сервисных сигналов. */
    signals: number;
    /** Отработано сервисных сигналов. */
    doneSignals: number;
    /** Даты в том виде, как их отдал Битрикс; не было — пусто. */
    lastCallDate: string;
    lastEduDate: string;
    /** Сотрудники без повторов. */
    presentationBy: string[];
    eduBy: string[];
    firstEduBy: string[];
}

const latest = (dates: readonly string[]): string =>
    dates.reduce(
        (last, date) =>
            (crmDateToPortalMs(date) ?? 0) > (crmDateToPortalMs(last) ?? 0)
                ? date
                : last,
        '',
    );

/** Считает итоги по строкам: по всем — для компании, по своим — для контакта. */
export const summarizeHistory = (
    reader: OrkHistoryRowReader,
    rows: readonly OrkHistoryRow[],
): HistoryTotals => {
    const withAction = (action: EnumOrkEventAction): OrkHistoryRow[] =>
        rows.filter(row =>
            reader.is(row, EnumOrkFieldCode.ork_event_action, action),
        );
    const done = withAction(EnumOrkEventAction.ea_ork_done);
    const ofType = (
        source: readonly OrkHistoryRow[],
        type: EnumOrkEventType,
    ): OrkHistoryRow[] =>
        source.filter(row =>
            reader.is(row, EnumOrkFieldCode.ork_event_type, type),
        );
    const countDone = (field: EnumOrkFieldCode, item: string): number =>
        done.filter(row => reader.is(row, field, item)).length;
    const values = (
        source: readonly OrkHistoryRow[],
        field: EnumOrkFieldCode,
    ): string[] => [
        ...new Set(
            source.flatMap(row => {
                const value = reader.value(row, field);
                return value ? [value] : [];
            }),
        ),
    ];

    const presentations = ofType(done, EnumOrkEventType.et_ork_presentation);
    const edus = ofType(done, EnumOrkEventType.et_ork_edu);
    const firstEdus = ofType(done, EnumOrkEventType.et_ork_edu_first);
    return {
        done: done.length,
        incoming: countDone(
            EnumOrkFieldCode.ork_event_initiative,
            EnumOrkEventInitiative.ei_ork_incoming,
        ),
        outgoing: countDone(
            EnumOrkFieldCode.ork_event_initiative,
            EnumOrkEventInitiative.ei_ork_outgoing,
        ),
        calls: countDone(
            EnumOrkFieldCode.event_communication,
            EnumOrkEventCommunication.ec_ork_call,
        ),
        faces: countDone(
            EnumOrkFieldCode.event_communication,
            EnumOrkEventCommunication.ec_ork_face,
        ),
        presentations: presentations.length,
        edus: edus.length,
        firstEdus: firstEdus.length,
        signals: ofType(
            withAction(EnumOrkEventAction.ea_ork_plan),
            EnumOrkEventType.et_ork_signal,
        ).length,
        doneSignals: ofType(done, EnumOrkEventType.et_ork_signal).length,
        lastCallDate: latest(values(done, EnumOrkFieldCode.ork_event_date)),
        lastEduDate: latest(values(edus, EnumOrkFieldCode.ork_event_date)),
        presentationBy: values(presentations, EnumOrkFieldCode.responsible),
        eduBy: values(edus, EnumOrkFieldCode.responsible),
        firstEduBy: values(firstEdus, EnumOrkFieldCode.responsible),
    };
};
