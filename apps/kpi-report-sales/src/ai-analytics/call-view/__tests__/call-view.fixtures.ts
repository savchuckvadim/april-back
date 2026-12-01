import {
    CALL_VIEW_DEFAULTS,
    type CallViewSettings,
} from '@lib/portal-lib/store/app-settings';
import type { PortalViewReader } from '../../../portal-view/portal-view.reader';
import type { CallView } from '../call-view.types';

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

/** Читатель «Вида отчёта» в объёме вида разбора: отдаёт заданные настройки. */
export function callViewReaderOf(
    settings: CallViewSettings = CALL_VIEW_DEFAULTS,
): PortalViewReader {
    return {
        callView: jest.fn(() => Promise.resolve({ ...settings })),
    } as unknown as PortalViewReader;
}
