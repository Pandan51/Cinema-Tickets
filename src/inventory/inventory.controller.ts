import {
  BadRequestException,
  Controller,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Headers,
} from '@nestjs/common';
import { InventoryService } from './inventory.service';

// Controller jen deleguje na service — žádná doménová logika tady (viz CLAUDE.md).
@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  // Creates a hold in redis to reserve a seat for 10 min
  @Post('event-seats/:id/hold')
  hold(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-holder-id') holderId: string,
  ): Promise<{ held: boolean; holderId: string }> {
    if (!holderId) {
      throw new BadRequestException('Missing x-holder-id header');
    }
    return this.inventory.hold(id, holderId);
  }

  // POST /inventory/event-seats/:id/hold-optimistic  → optimistic locking (version guard)
  // ParseUUIDPipe → nevalidní id vrátí čistou 400, ne až chybu z DB.
  @Post('event-seats/:id/hold-optimistic')
  holdOptimistic(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.holdOptimistic(id);
  }

  // POST /inventory/event-seats/:id/hold-pessimistic  → SELECT ... FOR UPDATE
  // Stejný kontrakt, jiná strategie — kvůli porovnání v zátěžovém testu.
  @Post('event-seats/:id/hold-pessimistic')
  holdPessimistic(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.holdPessimistic(id);
  }

  @Patch('event-seats/:id/release')
  release(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-holder-id') holderId: string,
  ) {
    if (!holderId) {
      throw new BadRequestException('Missing x-holder-id header');
    }
    return this.inventory.release(id, holderId);
  }

  @Patch('event-seats/:id/book')
  book(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-holder-id') holderId: string,
  ) {
    if (!holderId) {
      throw new BadRequestException('Missing x-holder-id header');
    }
    return this.inventory.book(id, holderId);
  }
}
