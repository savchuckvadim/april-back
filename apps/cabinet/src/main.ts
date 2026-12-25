import { bootstrapApp } from '@/core';
import { AppModule } from './app.module';

bootstrapApp(AppModule, {
    name: 'cabinet',
    defaultPort: 3011,
}).catch(console.error);
