/** CRM-привязки задачи -> идентификаторы сущностей. */
export const extractCrmIds = (
    ufCrmTask: string[] | undefined,
): {
    companyId: number | null;
    dealId: number | null;
    contactId: number | null;
} => {
    let companyId: number | null = null;
    let dealId: number | null = null;
    let contactId: number | null = null;
    for (const link of ufCrmTask ?? []) {
        const value = String(link);
        if (value.startsWith('CO_'))
            companyId ??= Number(value.slice(3)) || null;
        else if (value.startsWith('D_'))
            dealId ??= Number(value.slice(2)) || null;
        else if (value.startsWith('C_'))
            contactId ??= Number(value.slice(2)) || null;
    }
    return { companyId, dealId, contactId };
};

/** Поле «Компания» — строго CO_-привязки (см. calling-flow.companyLinks). */
export const companyOnlyLinks = (
    ufCrmTask: string[] | undefined,
    companyId: number | null,
): string[] => {
    const links = (ufCrmTask ?? []).filter(link =>
        String(link).startsWith('CO_'),
    );
    if (links.length) return links;
    return companyId ? [`CO_${companyId}`] : [];
};
