import { crmCardUrl } from '@lib/bitrix/consts/timeline.consts';
import { CallingEventDto } from '../dto/calling-event.dto';
import { CallEventProgress, CallEventStep } from '../types/call-event.type';
import { CallingResultStatus } from '../types/calling-event.enum';
import { eventCompanyId } from './call-event.context';

const STATUS_NAMES: Readonly<Record<CallingResultStatus, string>> = {
    [CallingResultStatus.result]: 'результативный',
    [CallingResultStatus.noresult]: 'нерезультативный',
    [CallingResultStatus.expired]: 'просрочен',
    [CallingResultStatus.new]: 'новый',
    [CallingResultStatus.cancel]: 'отменён',
};

const userUrl = (domain: string, id: number): string =>
    `https://${domain}/company/personal/user/${id}/`;

/** Кто и по какой компании отчитался. */
const eventLines = (dto: CallingEventDto): string[] => {
    const { domain, bx, departament, report } = dto;
    const companyId = eventCompanyId(dto);
    return [
        `домен: ${domain}`,
        `менеджер: ${userUrl(domain, departament.currentUser.ID)}`,
        ...(companyId
            ? [`компания: ${crmCardUrl(domain, 'company', companyId)}`]
            : []),
        ...(bx.dealId
            ? [`сделка: ${crmCardUrl(domain, 'deal', bx.dealId)}`]
            : []),
        ...(report.resultStatus
            ? [`статус: ${STATUS_NAMES[report.resultStatus]}`]
            : []),
    ];
};

/** Что осталось несделанным и что с этим делать. */
const advice = ({ started, done }: CallEventProgress): string => {
    if (!started.includes(CallEventStep.report)) {
        return 'Отчёт не записан. Менеджеру нужно отчитаться ещё раз.';
    }
    if (!done.report) {
        return (
            'Дошёл ли отчёт до Битрикса — неизвестно. Проверьте «ОРК Историю» ' +
            'компании: если записи нет, менеджеру нужно отчитаться ещё раз.'
        );
    }
    const monthReport =
        '«Отчёт за месяц» пересчитается со следующим отчётом по компании.';
    return done.clientFields
        ? `Отчёт записан. ${monthReport}`
        : 'Отчёт записан, но в полях компании и сделки этого события нет: ' +
              `история, счётчики и даты звонков. ${monthReport}`;
};

/** Сводка обработанного события для Telegram. */
export const eventDoneText = (
    dto: CallingEventDto,
    lines: readonly string[],
): string =>
    ['📋 Событие обработано', ...eventLines(dto), '', ...lines].join('\n');

/** Событие не обработано до конца, повторов больше не будет. */
export const eventFailedText = (
    dto: CallingEventDto,
    progress: CallEventProgress,
    reason: string,
): string => {
    const lines = Object.values(CallEventStep).flatMap(
        step => progress.done[step] ?? [],
    );
    return [
        '🚨 Событие не обработано до конца',
        ...eventLines(dto),
        '',
        advice(progress),
        `Причина: ${reason}`,
        ...(lines.length ? ['', 'Уже записано:', ...lines] : []),
    ].join('\n');
};
