import { BadGatewayException } from '@nestjs/common';

/**
 * Битрикс отверг создание сделки: ошибка в полях или правах. Повторять тот же
 * запрос незачем, фоновое задание на ней останавливается сразу.
 */
export class DealCreateRejectedException extends BadGatewayException {}
