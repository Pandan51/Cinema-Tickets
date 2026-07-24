import { Resolver, Query, Args, ID, Parent } from '@nestjs/graphql';
import { EventModel } from './models/event.model';
import { CatalogService } from './catalog.service';
import { ResolveField } from '@nestjs/graphql';
import { HallModel } from './models/hall.model';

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

  @ResolveField('hall', () => HallModel)
  hall(@Parent() event: EventModel): Promise<HallModel> {
    return this.catalogService.findHallById(event.hallId);
  }
}
