FROM node:24-alpine

WORKDIR /app

# Install openssl and dependencies needed for Prisma
RUN apk add --no-cache openssl libc6-compat

# Copy package and prisma configuration
COPY package*.json ./
COPY prisma ./prisma/
COPY tsconfig*.json nest-cli.json ./

# Install dependencies and generate Prisma client
RUN npm install --engine-strict=false --ignore-scripts && npx prisma generate

# Copy source code and other required assets
COPY . .

# Build NestJS application
RUN npm run build

EXPOSE 3002

CMD ["sh", "-c", "npx prisma migrate deploy && node dist/src/main.js"]
