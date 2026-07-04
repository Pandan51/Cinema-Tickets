import { Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { InventoryService } from './inventory.service';

// Controller jen deleguje na service — žádná doménová logika tady (viz CLAUDE.md).
@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  // POST /inventory/event-seats/:id/hold
  // ParseUUIDPipe → nevalidní id vrátí čistou 400, ne až chybu z DB.
  @Post('event-seats/:id/hold')
  hold(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.hold(id);
  }
}
