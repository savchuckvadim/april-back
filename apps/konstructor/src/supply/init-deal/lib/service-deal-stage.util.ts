/**
 * Сколько дней осталось до конца договора. null — даты нет или она нечитаема
 * (в RPA поле необязательно заполнено корректно).
 */
export const daysUntilContractEnd = (
    contractEnd: string | null | undefined,
    now: Date = new Date(),
): number | null => {
    if (!contractEnd) {
        return null;
    }

    const end = new Date(contractEnd);
    if (Number.isNaN(end.getTime())) {
        return null;
    }

    return Math.ceil((end.getTime() - now.getTime()) / (1000 * 3600 * 24));
};
