/**
 * Чем кончилось возражение клиента после ответа менеджера: подписи для людей
 * (проверка разбора на звонке). Коды те же, что у поля `outcome` возражения
 * в разборе звонка.
 */
export const CALL_REPORT_OBJECTION_OUTCOMES = [
    'continued',
    'converted',
    'disengaged',
] as const;
export type CallReportObjectionOutcome =
    (typeof CALL_REPORT_OBJECTION_OUTCOMES)[number];

export const CALL_REPORT_OBJECTION_OUTCOME_TITLES: Readonly<
    Record<CallReportObjectionOutcome, string>
> = {
    continued: 'разговор продолжился',
    converted: 'клиент согласился',
    disengaged: 'клиент ушёл из разговора',
};
