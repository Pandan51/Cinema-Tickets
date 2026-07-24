import { Resolver, Query, Args, ID } from '@nestjs/graphql';
import { EventModel } from './models/event.model';
import { CatalogService } from './catalog.service';

@Resolver(() => EventModel)
export class CatalogResolver {
  constructor(private readonly catalogService: CatalogService) {}

  @Query(() => [EventModel])
  events(): Promise<EventModel[]> {
    return this.catalogService.findEvents();
  }

  @Query(() => EventModel, { nullable: true })
  event(
    @Args('id', { type: () => ID }) id: string,
  ): Promise<EventModel | null> {
    return this.catalogService.findEventById(id);
  }
}
