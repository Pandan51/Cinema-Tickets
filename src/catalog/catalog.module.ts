import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Hall } from './entities/hall.entity';
import { Seat } from './entities/seat.entity';
import { Event } from './entities/event.entity';
import { EventSeat } from './entities/event-seat.entity';

// forFeature registruje repozitáře těchto entit pro DI v tomto modulu.
// Díky autoLoadEntities (v app.module) se entity zároveň přidají do schématu.
@Module({
  imports: [TypeOrmModule.forFeature([Hall, Seat, Event, EventSeat])],
})
export class CatalogModule {}
