import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EventSeat } from '../catalog/entities/event-seat.entity';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';

// Inventory = zdroj pravdy o stavu sedadel (available/held/booked).
// Potřebuje repozitář EventSeat → forFeature.
@Module({
  imports: [TypeOrmModule.forFeature([EventSeat])],
  controllers: [InventoryController],
  providers: [InventoryService],
})
export class InventoryModule {}
