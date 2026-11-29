import {
    buildOwnerReportFacts,
    type OwnerReportFacts,
} from '@lib/sales-ai-analytics';
import type { OwnerReportSources } from './owner-report-sources.loader';

/**
 * Факты периода (`current`) или прошлого периода (`previous`) из источников.
 * Телефония, CRM и связь качества относятся только к текущему периоду.
 */
export function ownerReportFactsOf(
    sources: OwnerReportSources,
    which: 'current' | 'previous',
): OwnerReportFacts {
    const period =
        which === 'current' ? sources.period : sources.previousPeriod;
    const rows = which === 'current' ? sources.rows : sources.previousRows;
    return buildOwnerReportFacts(rows, period, {
        managerIds: sources.managerIds,
        minDurationByType: sources.minDurationByType,
        telephony: which === 'current' ? sources.telephony : null,
        crm: which === 'current' ? sources.crm : null,
        qualityLink: which === 'current' ? sources.qualityLink : null,
    });
}
