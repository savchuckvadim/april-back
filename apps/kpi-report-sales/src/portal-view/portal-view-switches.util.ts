import type { ReportViewOptions } from '../report';
import type { PortalViewSaveRequestDto } from './dto/portal-view-request.dto';
import {
    breakdownsChanges,
    breakdownsSwitches,
    withCodeTitles,
} from './portal-view-breakdowns.util';
import { isGiven } from './portal-view-labels.util';
import type { PortalViewState } from './portal-view.types';

/**
 * Переданный в запросе состав колонок («К исполнению», звонки по решению
 * отдельно, просрочки по задачам, подколонки); null и отсутствие — не
 * задано (берётся из настроек).
 */
export const viewSwitchesOf = (
    request: Pick<
        PortalViewSaveRequestDto,
        | 'dueEnabled'
        | 'decisionCallsEnabled'
        | 'tasksOverdueEnabled'
        | 'tagColumns'
        | 'clientTypeSplit'
        | 'clientTypeCommerceMerge'
        | 'takenToWorkEnabled'
        | 'takenToWorkCommerceTypes'
        | 'sentToDecisionEnabled'
    >,
): ReportViewOptions => ({
    ...(isGiven(request.dueEnabled) ? { dueEnabled: request.dueEnabled } : {}),
    ...(isGiven(request.decisionCallsEnabled)
        ? { decisionCallsEnabled: request.decisionCallsEnabled }
        : {}),
    ...breakdownsSwitches(breakdownsChanges(request)),
});

/** Состав колонок сохранённого вида — для каталога показателей ответа. */
export const viewSwitchesOfState = (
    view: PortalViewState,
): ReportViewOptions => ({
    dueEnabled: view.dueEnabled,
    decisionCallsEnabled: view.decisionCallsEnabled,
    tasksOverdueEnabled: view.tasksOverdueEnabled,
    tagColumns: withCodeTitles(view.tagColumns),
    clientTypeSplit: view.clientTypeSplit,
    clientTypeCommerceMerge: view.clientTypeCommerceMerge === true,
    takenToWorkEnabled: view.takenToWorkEnabled,
    takenToWorkCommerceTypes: view.takenToWorkCommerceTypes,
    sentToDecisionEnabled: view.sentToDecisionEnabled,
});
