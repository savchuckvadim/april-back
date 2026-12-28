import { IBXDeal } from '@/modules/bitrix';
import { DealProblems, EmployeeReport } from '../types/deal-warnings.type';

const ownerOf = (deal: IBXDeal): string => String(deal.ASSIGNED_BY_ID ?? '');

/** Ошибки по ответственным: у каждого только его сделки. */
export const buildEmployeeReports = ({
    emptyFrom,
    emptyTo,
    duplicateWarnings,
}: DealProblems): EmployeeReport[] => {
    const deals = [
        ...emptyFrom,
        ...emptyTo,
        ...duplicateWarnings.flatMap(warning => warning.deals),
    ];
    const userIds = [...new Set(deals.map(ownerOf))].filter(Boolean);
    return userIds.map(userId => {
        const isOwn = (deal: IBXDeal): boolean => ownerOf(deal) === userId;
        return {
            userId,
            emptyFrom: emptyFrom.filter(isOwn),
            emptyTo: emptyTo.filter(isOwn),
            duplicateWarnings: duplicateWarnings.filter(warning =>
                warning.deals.some(isOwn),
            ),
        };
    });
};
