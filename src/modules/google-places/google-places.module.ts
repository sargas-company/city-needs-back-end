import { Module } from '@nestjs/common';

import { GooglePlacesService } from './google-places.service';
import { UrlReachabilityService } from './url-reachability.service';

@Module({
  providers: [GooglePlacesService, UrlReachabilityService],
  exports: [GooglePlacesService, UrlReachabilityService],
})
export class GooglePlacesModule {}
