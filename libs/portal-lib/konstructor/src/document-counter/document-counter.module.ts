import { Module } from '@nestjs/common';
import { AuthModule, PortalSessionModule } from '@lib/auth';
import { CounterAdminController } from './controllers/counter-admin.controller';
import { CounterNumberController } from './controllers/counter-number.controller';
import { CounterAdminService } from './services/counter-admin.service';
import { CounterNumberService } from './services/counter-number.service';
import { CounterRepository } from './repository/counter.repository';
import { CounterPrismaRepository } from './repository/counter.prisma.repository';

// PrismaModule глобальный (@lib/core), отдельно импортировать не нужно.
@Module({
    // проверка входа: @SuperUserOnly у ведения счётчиков, сессия портала у next
    imports: [AuthModule.forIssuer(), PortalSessionModule],
    controllers: [CounterAdminController, CounterNumberController],
    providers: [
        CounterAdminService,
        CounterNumberService,
        {
            provide: CounterRepository,
            useClass: CounterPrismaRepository,
        },
    ],
    exports: [CounterNumberService, CounterAdminService],
})
export class DocumentCounterModule {}
