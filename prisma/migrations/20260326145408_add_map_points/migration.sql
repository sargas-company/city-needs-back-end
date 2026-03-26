-- CreateEnum
CREATE TYPE "MapPointType" AS ENUM ('BUS_STOP');

-- CreateTable
CREATE TABLE "map_points" (
    "id" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "type" "MapPointType" NOT NULL,
    "name" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "metadata" JSONB,
    "syncId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "map_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transit_routes" (
    "id" TEXT NOT NULL,
    "externalId" INTEGER NOT NULL,
    "shortName" TEXT NOT NULL,
    "longName" TEXT,
    "color" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "transit_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transit_stop_routes" (
    "id" TEXT NOT NULL,
    "stopId" TEXT NOT NULL,
    "routeId" TEXT NOT NULL,

    CONSTRAINT "transit_stop_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transit_stop_times" (
    "id" TEXT NOT NULL,
    "stopId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "routeId" TEXT,
    "serviceId" TEXT,
    "arrivalTime" TEXT NOT NULL,
    "stopSequence" INTEGER NOT NULL,

    CONSTRAINT "transit_stop_times_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transit_calendar" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "startDate" INTEGER NOT NULL,
    "endDate" INTEGER NOT NULL,
    "monday" BOOLEAN NOT NULL,
    "tuesday" BOOLEAN NOT NULL,
    "wednesday" BOOLEAN NOT NULL,
    "thursday" BOOLEAN NOT NULL,
    "friday" BOOLEAN NOT NULL,
    "saturday" BOOLEAN NOT NULL,
    "sunday" BOOLEAN NOT NULL,

    CONSTRAINT "transit_calendar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transit_route_shapes" (
    "id" TEXT NOT NULL,
    "routeId" TEXT NOT NULL,
    "shapeId" INTEGER NOT NULL,
    "polyline" TEXT NOT NULL,

    CONSTRAINT "transit_route_shapes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "map_points_lat_lng_idx" ON "map_points"("lat", "lng");

-- CreateIndex
CREATE INDEX "map_points_isActive_lat_lng_idx" ON "map_points"("isActive", "lat", "lng");

-- CreateIndex
CREATE INDEX "map_points_type_idx" ON "map_points"("type");

-- CreateIndex
CREATE INDEX "map_points_isActive_type_idx" ON "map_points"("isActive", "type");

-- CreateIndex
CREATE UNIQUE INDEX "map_points_externalId_type_key" ON "map_points"("externalId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "transit_routes_externalId_key" ON "transit_routes"("externalId");

-- CreateIndex
CREATE INDEX "transit_stop_routes_routeId_idx" ON "transit_stop_routes"("routeId");

-- CreateIndex
CREATE UNIQUE INDEX "transit_stop_routes_stopId_routeId_key" ON "transit_stop_routes"("stopId", "routeId");

-- CreateIndex
CREATE INDEX "transit_stop_times_stopId_idx" ON "transit_stop_times"("stopId");

-- CreateIndex
CREATE INDEX "transit_stop_times_tripId_idx" ON "transit_stop_times"("tripId");

-- CreateIndex
CREATE INDEX "transit_stop_times_routeId_idx" ON "transit_stop_times"("routeId");

-- CreateIndex
CREATE INDEX "transit_stop_times_stopId_arrivalTime_idx" ON "transit_stop_times"("stopId", "arrivalTime");

-- CreateIndex
CREATE UNIQUE INDEX "transit_stop_times_stopId_tripId_arrivalTime_key" ON "transit_stop_times"("stopId", "tripId", "arrivalTime");

-- CreateIndex
CREATE UNIQUE INDEX "transit_calendar_serviceId_key" ON "transit_calendar"("serviceId");

-- CreateIndex
CREATE INDEX "transit_route_shapes_routeId_idx" ON "transit_route_shapes"("routeId");

-- AddForeignKey
ALTER TABLE "transit_stop_routes" ADD CONSTRAINT "transit_stop_routes_stopId_fkey" FOREIGN KEY ("stopId") REFERENCES "map_points"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transit_stop_routes" ADD CONSTRAINT "transit_stop_routes_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "transit_routes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transit_stop_times" ADD CONSTRAINT "transit_stop_times_stopId_fkey" FOREIGN KEY ("stopId") REFERENCES "map_points"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transit_stop_times" ADD CONSTRAINT "transit_stop_times_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "transit_routes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transit_route_shapes" ADD CONSTRAINT "transit_route_shapes_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "transit_routes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
