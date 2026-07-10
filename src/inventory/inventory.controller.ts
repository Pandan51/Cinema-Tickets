import {Controller, Param, ParseUUIDPipe, Patch, Post} from '@nestjs/common';
import { InventoryService } from './inventory.service';

// Controller jen deleguje na service — žádná doménová logika tady (viz CLAUDE.md).
@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  //TODO: Change later to hold
  @Post('event-seats/:id/redisHold')
  redisHold(eventSeatId: string): Promise<void> {
    return this.inventory.redisHold(eventSeatId);
  }

  // POST /inventory/event-seats/:id/hold  → optimistic locking (version guard)
  // ParseUUIDPipe → nevalidní id vrátí čistou 400, ne až chybu z DB.
  @Post('event-seats/:id/hold')
  hold(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.hold(id);
  }

  // POST /inventory/event-seats/:id/hold-pessimistic  → SELECT ... FOR UPDATE
  // Stejný kontrakt, jiná strategie — kvůli porovnání v zátěžovém testu.
  @Post('event-seats/:id/hold-pessimistic')
  holdPessimistic(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.holdPessimistic(id);
  }

  @Patch('event-seats/:id/release')
  release(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.release(id);
  }

  @Patch('event-seats/:id/book')
  book(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.book(id);
  }
}
