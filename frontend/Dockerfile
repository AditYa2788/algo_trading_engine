FROM oven/bun:1

WORKDIR /app

# Install deps first — this layer is cached unless package.json / bun.lock changes
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Copy source after deps
COPY . .

EXPOSE 5173

CMD ["bun", "run", "dev"]
