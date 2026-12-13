import { Module } from '@nestjs/common';
import { CounterNumberService } from './services/counter-number.service';
import { CounterRepository } from './repository/counter.repository';
import { CounterPrismaRepository } from './repository/counter.prisma.repository';

/**
 * Счётчик номеров документов без ручек (ai/rules/app-api-surface.md):
 * для модулей, которым нужен только `CounterNumberService` (сервер сам
 * выдаёт номер счёта при перенумерации). Ручки — в `DocumentCounterModule`.
 * PrismaModule глобальный (@lib/core).
 */
@Module({
    providers: [
        CounterNumberService,
        {
            provide: CounterRepository,
            useClass: CounterPrismaRepository,
        },
    ],
    exports: [CounterNumberService],
})
export class DocumentCounterServiceModule {}
