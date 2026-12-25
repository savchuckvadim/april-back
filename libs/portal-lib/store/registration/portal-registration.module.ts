import { Module } from '@nestjs/common';
import { PrismaModule } from '@lib/core/prisma/prisma.module';
import { PortalRegistrationRepository } from './portal-registration.repository';
import { PortalRegistrationService } from './portal-registration.service';

/**
 * Лёгкий сервисный модуль заведения портала — без контроллеров и без
 * остального хранилища портала.
 */
@Module({
    imports: [PrismaModule],
    providers: [PortalRegistrationRepository, PortalRegistrationService],
    exports: [PortalRegistrationService],
})
export class PortalRegistrationModule {}
