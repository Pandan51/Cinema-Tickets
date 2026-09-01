import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Hall } from './entities/hall.entity';
import { Seat } from './entities/seat.entity';
import { Event } from './entities/event.entity';
import { EventSeat } from './entities/event-seat.entity';
import { CatalogService } from './catalog.service';
import { CatalogResolver } from './catalog.resolver';

// forFeature registruje repozitáře těchto entit pro DI v tomto modulu.
// Díky autoLoadEntities (v app.module) se entity zároveň přidají do schématu.
@Module({
  imports: [TypeOrmModule.forFeature([Hall, Seat, Event, EventSeat])],
  providers: [CatalogService, CatalogResolver],
  // Export → GraphQLModule (app.module) si CatalogService injektne do své
  // context factory, kde z něj per request staví DataLoadery.
  exports: [CatalogService],
})
export class CatalogModule {}
