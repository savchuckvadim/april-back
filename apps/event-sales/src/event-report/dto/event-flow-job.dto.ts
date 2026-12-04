import { EventFlowJobPayload } from '@lib/event-report-flow';
import { EventSalesFlowDto } from './event-sale-flow/event-sales-flow.dto';

/** Данные job'а отправки отчёта: сам flow-DTO + адрес доставки результата. */
export type EventFlowJobData = EventFlowJobPayload<EventSalesFlowDto>;
