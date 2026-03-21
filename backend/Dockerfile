FROM python:3.11-slim

WORKDIR /app

# Install deps first — this layer is cached unless requirements.txt changes
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy source after deps so a code change doesn't bust the pip cache
COPY . .

# CMD is intentionally omitted — docker-compose overrides it per service
