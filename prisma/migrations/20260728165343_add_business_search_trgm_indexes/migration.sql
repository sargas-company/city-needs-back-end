-- CreateIndex
CREATE INDEX "business_services_name_trgm_idx" ON "business_services" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "categories_title_trgm_idx" ON "categories" USING GIN ("title" gin_trgm_ops);
