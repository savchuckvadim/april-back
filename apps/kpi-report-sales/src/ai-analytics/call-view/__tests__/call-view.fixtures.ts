import {
    CALL_VIEW_DEFAULTS,
    type CallViewSettings,
} from '@lib/portal-lib/store/app-settings';
import type { CallPageContent } from '../../call-page/dto/call-page.dto';
import type { CallPageDto } from '../../call-page/dto/call-page.dto';
import type { PortalViewReader } from '../../../portal-view/portal-view.reader';
import { applyCallViewToPage } from '../call-page-view.strip';
import type { CallPageViewSource, CallView } from '../call-view.types';

/** Вид разбора «как было»: настройки по умолчанию, рекомендации отданы. */
export const DEFAULT_CALL_VIEW: CallView = {
    ...CALL_VIEW_DEFAULTS,
    recommendationsShown: true,
};

/** Вид разбора с точечной подменой. */
export const callViewOf = (fields: Partial<CallView> = {}): CallView => ({
    ...DEFAULT_CALL_VIEW,
    ...fields,
});

/** Сигнал «Ошибки менеджера» не из оценки раздела (или его нет). */
export const SIGNAL_NOT_FROM_SECTIONS: CallPageViewSource = {
    signalFromSections: false,
};

/** Сигнал «Ошибки менеджера» выведен из оценки раздела «Презентация». */
export const SIGNAL_FROM_SECTIONS: CallPageViewSource = {
    signalFromSections: true,
};

/** applyCallViewToPage с источником сигнала по умолчанию — для краткости тестов. */
export const applyView = (
    page: CallPageContent,
    view: CallView,
    source: CallPageViewSource = SIGNAL_NOT_FROM_SECTIONS,
): CallPageDto => applyCallViewToPage(page, view, source);

/** Читатель «Вида отчёта» в объёме вида разбора: отдаёт заданные настройки. */
export function callViewReaderOf(
    settings: CallViewSettings = CALL_VIEW_DEFAULTS,
): PortalViewReader {
    return {
        callView: jest.fn(() => Promise.resolve({ ...settings })),
    } as unknown as PortalViewReader;
}
