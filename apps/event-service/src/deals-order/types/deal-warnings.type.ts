import { IBXDeal } from '@/modules/bitrix';

/** Компания, у которой открыто несколько сервисных сделок. */
export interface DuplicateWarning {
    companyId: string;
    /** Месяцы `ГГГГ-ММ`, на которые начинаются сразу несколько договоров. */
    duplicateStartMonths: string[];
    duplicateEndMonths: string[];
    deals: IBXDeal[];
}

/** Что не так с открытыми сделками. */
export interface DealProblems {
    emptyFrom: IBXDeal[];
    emptyTo: IBXDeal[];
    duplicateWarnings: DuplicateWarning[];
}

/** То же по сделкам одного ответственного. */
export interface EmployeeReport extends DealProblems {
    userId: string;
}
